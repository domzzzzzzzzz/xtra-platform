import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db, schema, type Conn } from '../db/index.js';
import { parse, venueAccess, MANAGERS } from '../lib/http.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { byNight, nightMinutes, nightOf, weekdayOf } from '../lib/dates.js';

/**
 * Sittings: Iftar and Suhoor at a Ramadan tent, lunch and dinner anywhere.
 * A sitting is a named time slot that runs between two dates. On those nights
 * it replaces the usual times, so one table can be booked once per sitting.
 * Set menus are sold per guest and picked with the booking.
 */
type Venue = Pick<typeof schema.venues.$inferSelect, 'id' | 'timezone' | 'settings'>;
type Slot = typeof schema.timeSlots.$inferSelect;
type SetMenu = typeof schema.setMenus.$inferSelect;
type Reservation = typeof schema.reservations.$inferSelect;
type Tab = typeof schema.tabs.$inferSelect;

/** Nights guests could always book before the venue chose a number. */
const BOOK_AHEAD = 7;
const MAX_AHEAD = 180;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

const runsOn = (s: Slot, date: string) => s.active && (s.weekday === null || s.weekday === weekdayOf(date))
  && (!s.fromDate || s.fromDate <= date) && (!s.toDate || s.toDate >= date);
/** Guests can book a dated sitting any time before it ends; an open-ended one follows the usual limit. */
const opensNight = (s: Slot, date: string, lastUsual: string) => runsOn(s, date) && (s.toDate !== null || date <= lastUsual);

const slotsOf = (venueId: string, conn: Conn = db) => conn.select().from(schema.timeSlots).where(and(eq(schema.timeSlots.venueId, venueId), eq(schema.timeSlots.active, true)));
const lastUsualNight = (v: Venue) => addDays(nightOf(new Date(), v.timezone), (v.settings.bookAhead ?? BOOK_AHEAD) - 1);

/** When a time ends, in minutes of its night. 11:30 PM to 12:00 AM ends after it starts. */
const endOf = (s: Slot) => { const from = nightMinutes(s.startsAt), to = nightMinutes(s.endsAt); return to > from ? to : to + 24 * 60; };

/**
 * The times of one night: its sittings when it has any, else the usual slots.
 * Guests cannot pick one that is over tonight. Staff may, and may book past the guests' limit.
 */
export async function openSlots(v: Venue, date: string, byStaff = false, conn: Conn = db) {
  const all = (await slotsOf(v.id, conn)).sort(byNight), last = lastUsualNight(v);
  const sittings = all.filter((s) => s.name && runsOn(s, date));
  const usual = all.filter((s) => !s.name && runsOn(s, date));
  if (byStaff) return sittings.length ? sittings : usual;
  const now = new Date(), open = sittings.length ? sittings.filter((s) => opensNight(s, date, last)) : date <= last ? usual : [];
  return date === nightOf(now, v.timezone) ? open.filter((s) => endOf(s) > minutesNow(now, v.timezone)) : open;
}

/** Every night a guest can pick on the booking page. */
export async function bookableNights(v: Venue) {
  const all = await slotsOf(v.id), last = lastUsualNight(v), tonight = nightOf(new Date(), v.timezone);
  // Once tonight's last time is over, the page starts at tomorrow.
  const over = all.some((s) => runsOn(s, tonight)) && !(await openSlots(v, tonight)).length;
  const nights = Array.from({ length: MAX_AHEAD }, (_, i) => addDays(tonight, i))
    .filter((d) => (d <= last || all.some((s) => s.name && opensNight(s, d, last))) && !(over && d === tonight));
  return { nights, bookAhead: nights.length ? Math.round((Date.parse(nights.at(-1)!) - Date.parse(tonight)) / 864e5) + 1 : 0 };
}

const minutesNow = (at: Date, tz: string) => nightMinutes(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at));

/** The sitting the floor is on: from an hour before it starts. With no time given, the first one. */
export function sittingNow(sittings: Slot[], at: Date | null, tz: string): Slot | null {
  if (!sittings.length) return null;
  const m = at ? minutesNow(at, tz) : -1;
  return [...sittings].reverse().find((s) => nightMinutes(s.startsAt) - 60 <= m) ?? sittings[0];
}

/** The sitting a walk-in came in for. */
export async function sittingAt(v: Venue, at: Date, conn: Conn = db) {
  return sittingNow((await openSlots(v, nightOf(at, v.timezone), true, conn)).filter((s) => s.name), at, v.timezone);
}

export const menusOf = (venueId: string) => db.select().from(schema.setMenus)
  .where(and(eq(schema.setMenus.venueId, venueId), eq(schema.setMenus.active, true))).orderBy(asc(schema.setMenus.sort), asc(schema.setMenus.name));
export const menusFor = (menus: SetMenu[], slotId: string) => menus.filter((m) => !m.slotIds.length || m.slotIds.includes(slotId));

/** Checks the set menus a guest picked and copies their names and prices onto the booking. */
export async function cleanMenus(venueId: string, slot: Slot, picks: { id: string; qty: number }[], partySize: number): Promise<schema.BookedMenu[]> {
  const mine = picks.filter((p) => p.qty > 0);
  if (!slot.name) {
    if (mine.length) throw badRequest('Set menus are not offered at that time', 'menu_unavailable');
    return [];
  }
  const offered = menusFor(await menusOf(venueId), slot.id);
  const out: schema.BookedMenu[] = [];
  for (const p of mine) {
    const m = offered.find((x) => x.id === p.id);
    if (!m) throw badRequest('That menu is not available. Please pick another.', 'menu_unavailable');
    const same = out.find((x) => x.id === m.id);
    if (same) same.qty += p.qty; else out.push({ id: m.id, name: m.name, price: m.price, qty: p.qty });
  }
  const n = out.reduce((s, m) => s + m.qty, 0);
  if (n > partySize) throw badRequest(`You picked ${n} menus for ${partySize} ${partySize === 1 ? 'guest' : 'guests'}`, 'menu_count');
  if (slot.menuRequired && offered.length && n < partySize) throw badRequest('Pick a menu for every guest', 'menu_required');
  return out;
}

export async function depositOf(slotId: string | null) {
  if (!slotId) return null;
  const [s] = await db.select({ d: schema.timeSlots.depositPerPerson }).from(schema.timeSlots).where(eq(schema.timeSlots.id, slotId));
  return s?.d ?? null;
}

/**
 * The booked set menus go on the table's first bill, not sent yet: the waiter
 * sends them to the kitchen when the table is ready.
 */
export async function withMenus(tab: Tab, r: Reservation) {
  if (!r.menus.length) return tab;
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.tabs)
    .where(and(eq(schema.tabs.reservationId, r.id), sql`${schema.tabs.id} <> ${tab.id}`, sql`${schema.tabs.status} <> 'void'`));
  if (!n) {
    await db.insert(schema.tabItems).values(r.menus.map((m) => ({
      tabId: tab.id, name: m.name, unitPrice: m.price, qty: m.qty, station: 'kitchen' as const, addedBy: tab.openedBy,
    })));
  }
  return tab;
}

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const money = z.number().int().min(0).max(100_000_000);
const sittingBody = z.object({
  name: z.string().trim().min(2).max(30), startsAt: hm, endsAt: hm,
  fromDate: ymd.nullable(), toDate: ymd.nullable(),
  /** Guests this sitting takes in one night. 0 = no limit. */
  capacity: z.number().int().min(0).max(100_000),
  minPerPerson: money.nullable(), depositPerPerson: money.nullable(),
  menuRequired: z.boolean(), active: z.boolean(),
});
const menuBody = z.object({
  name: z.string().trim().min(2).max(60), description: z.string().trim().max(600), price: money,
  slotIds: z.array(z.string().uuid()).max(20), active: z.boolean(), sort: z.number().int().min(0).max(1000),
});

/** Two sittings on the same night can't overlap: the table would be promised twice. */
async function checkTimes(venueId: string, s: Pick<Slot, 'name' | 'startsAt' | 'endsAt' | 'fromDate' | 'toDate' | 'active'>, id?: string) {
  if (s.fromDate && s.toDate && s.toDate < s.fromDate) throw badRequest('The last night is before the first one', 'dates');
  if (nightMinutes(s.endsAt) <= nightMinutes(s.startsAt)) throw badRequest('It has to end after it starts. A night ends at 6 AM.', 'times');
  if (!s.active) return;
  const others = (await slotsOf(venueId)).filter((o) => o.name && o.id !== id);
  const hit = others.find((o) => (!s.toDate || !o.fromDate || o.fromDate <= s.toDate) && (!s.fromDate || !o.toDate || o.toDate >= s.fromDate)
    && nightMinutes(o.startsAt) < nightMinutes(s.endsAt) && nightMinutes(s.startsAt) < nightMinutes(o.endsAt));
  if (hit) throw conflict(`These times overlap ${hit.name} (${hit.startsAt} to ${hit.endsAt})`, 'sitting_overlap');
}

export default async function sittings(app: FastifyInstance) {
  type P = { venueId: string };
  type PI = P & { id: string };

  const load = async (venueId: string, id: string) => {
    const [s] = await db.select().from(schema.timeSlots).where(and(eq(schema.timeSlots.id, parse(z.string().uuid(), id)), eq(schema.timeSlots.venueId, venueId), sql`${schema.timeSlots.name} <> ''`));
    if (!s) throw notFound('Sitting not found');
    return s;
  };

  app.get<{ Params: P }>('/venues/:venueId/sittings', async (req) => {
    await venueAccess(req, req.params.venueId);
    return (await db.select().from(schema.timeSlots).where(and(eq(schema.timeSlots.venueId, req.params.venueId), sql`${schema.timeSlots.name} <> ''`))).sort(byNight);
  });

  app.post<{ Params: P }>('/venues/:venueId/sittings', async (req, reply) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(sittingBody.extend({
      fromDate: ymd.nullable().default(null), toDate: ymd.nullable().default(null), capacity: sittingBody.shape.capacity.default(0),
      minPerPerson: money.nullable().default(null), depositPerPerson: money.nullable().default(null), menuRequired: z.boolean().default(false), active: z.boolean().default(true),
    }), req.body);
    await checkTimes(req.params.venueId, b);
    const [s] = await db.insert(schema.timeSlots).values({ ...b, venueId: req.params.venueId }).returning();
    reply.code(201);
    return s;
  });

  /* Bookings already made keep the time, minimum and prices they were booked with. */
  app.patch<{ Params: PI }>('/venues/:venueId/sittings/:id', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(sittingBody.partial(), req.body), old = await load(req.params.venueId, req.params.id);
    await checkTimes(req.params.venueId, { ...old, ...b }, old.id);
    if (!Object.keys(b).length) return old;
    const [s] = await db.update(schema.timeSlots).set(b).where(eq(schema.timeSlots.id, old.id)).returning();
    return s;
  });

  app.delete<{ Params: PI }>('/venues/:venueId/sittings/:id', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const s = await load(req.params.venueId, req.params.id);
    const [v] = await db.select({ tz: schema.venues.timezone }).from(schema.venues).where(eq(schema.venues.id, req.params.venueId));
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.reservations).where(and(
      eq(schema.reservations.slotId, s.id), gte(schema.reservations.date, nightOf(new Date(), v.tz)),
      inArray(schema.reservations.status, ['in_review', 'accepted', 'confirmed', 'arrived'])));
    if (n) throw conflict(`${s.name} has ${n} upcoming ${n === 1 ? 'booking' : 'bookings'}. Switch it off to stop new ones.`, 'has_bookings');
    await db.transaction(async (tx) => {
      // A menu offered only here has nowhere left to show, so it is switched off instead of appearing everywhere.
      for (const m of await tx.select().from(schema.setMenus).where(eq(schema.setMenus.venueId, req.params.venueId))) {
        if (!m.slotIds.includes(s.id)) continue;
        const left = m.slotIds.filter((x) => x !== s.id);
        await tx.update(schema.setMenus).set({ slotIds: left, ...(left.length ? {} : { active: false }) }).where(eq(schema.setMenus.id, m.id));
      }
      await tx.delete(schema.timeSlots).where(eq(schema.timeSlots.id, s.id));
    });
    return { ok: true };
  });

  const checkSlots = async (venueId: string, ids?: string[]) => {
    if (!ids?.length) return;
    const own = await db.select({ id: schema.timeSlots.id }).from(schema.timeSlots)
      .where(and(eq(schema.timeSlots.venueId, venueId), inArray(schema.timeSlots.id, ids), sql`${schema.timeSlots.name} <> ''`));
    if (own.length !== new Set(ids).size) throw badRequest('Unknown sitting', 'unknown_sitting');
  };

  app.get<{ Params: P }>('/venues/:venueId/set-menus', async (req) => {
    await venueAccess(req, req.params.venueId);
    return db.select().from(schema.setMenus).where(eq(schema.setMenus.venueId, req.params.venueId)).orderBy(asc(schema.setMenus.sort), asc(schema.setMenus.name));
  });

  app.post<{ Params: P }>('/venues/:venueId/set-menus', async (req, reply) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(menuBody.extend({
      description: menuBody.shape.description.default(''), slotIds: menuBody.shape.slotIds.default([]), active: z.boolean().default(true), sort: menuBody.shape.sort.default(0),
    }), req.body);
    await checkSlots(req.params.venueId, b.slotIds);
    const [m] = await db.insert(schema.setMenus).values({ ...b, venueId: req.params.venueId }).returning();
    reply.code(201);
    return m;
  });

  app.patch<{ Params: PI }>('/venues/:venueId/set-menus/:id', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(menuBody.partial().refine((x) => Object.keys(x).length > 0, 'Nothing to change'), req.body);
    await checkSlots(req.params.venueId, b.slotIds);
    const [m] = await db.update(schema.setMenus).set(b)
      .where(and(eq(schema.setMenus.id, parse(z.string().uuid(), req.params.id)), eq(schema.setMenus.venueId, req.params.venueId))).returning();
    if (!m) throw notFound('Menu not found');
    return m;
  });

  /* Bookings copied the name and price, so deleting is safe. */
  app.delete<{ Params: PI }>('/venues/:venueId/set-menus/:id', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const [m] = await db.delete(schema.setMenus)
      .where(and(eq(schema.setMenus.id, parse(z.string().uuid(), req.params.id)), eq(schema.setMenus.venueId, req.params.venueId))).returning();
    if (!m) throw notFound('Menu not found');
    return { ok: true };
  });
}
