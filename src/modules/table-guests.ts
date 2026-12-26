/**
 * A host's guests at the host's tables.
 *
 * A company books an iftar on one or more tables, then invites people to it.
 * Each guest gets the same question as event invitations (Attending / Not
 * attending, then a +1), and a pass that says which of the host's tables they
 * sit at, with the way to it on the floor map. A +1 sits with their guest.
 *
 * - The booking's `hosting` says how invitations work; `extraTables` holds the
 *   tables next to the main one. There is one bill, the host's.
 * - Everyone who has not said no holds a place, up to the size of the booking.
 * - Staff do it from the booking, and the booker from their own booking page
 *   when staff let them, after a WhatsApp sign in.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import { db, schema, type Conn } from '../db/index.js';
import type { Hosting } from '../db/schema.js';
import { config } from '../config.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { qrToken } from '../lib/codes.js';
import { MANAGERS, parse, venueAccess } from '../lib/http.js';
import { limit } from '../lib/rate.js';
import { emailParts, send } from '../integrations/notify.js';
import * as M from './guest-messages.js';
import { seatOf, tablesOf } from './booking-tables.js';
import { ensureVenueGuest, upsertGuest } from './guests-service.js';
import { maskPhone, samePhone, viewerPhone } from './pass-access.js';
import { bookingTimes, passTokens, walletChanged } from './passes.js';
import { checkTable, loadRes, venueOf } from './reservations.js';
import { plusPhone, rsvpWhatsapp, type answerInput } from './rsvp.js';
import { chatOpen } from './rsvp-words.js';
import { chatReady } from './wa-replies.js';

type Venue = typeof schema.venues.$inferSelect;
type Reservation = typeof schema.reservations.$inferSelect;
type Person = typeof schema.reservationGuests.$inferSelect;
type Channel = 'whatsapp' | 'email';

export const seatRef = (id: string) => `seat:${id}`;
const OPEN = ['confirmed', 'arrived'];

/* ================= the booking, its tables and who sits where ================= */

async function hostName(c: Conn, r: Reservation) {
  const [g] = await c.select({ first: schema.guests.firstName, last: schema.guests.lastName }).from(schema.guests).where(eq(schema.guests.id, r.guestId));
  return `${g?.first ?? ''} ${g?.last ?? ''}`.trim();
}

/** How invitations work on this booking. Before anyone set it: ask first, one +1, staff only. */
const hostingOf = (r: Reservation, name: string): Hosting =>
  r.hosting ?? { title: r.sitting ? `${r.sitting} with ${name}` : `${name}'s table`, note: '', ask: true, plusMax: 1, host: false };

export const startOf = (r: Pick<Reservation, 'date' | 'slotLabel'>) => bookingTimes(r.date, r.slotLabel).start;
const whenOf = (r: Reservation, tz: string) => startOf(r).toLocaleString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** Why a guest can't answer any more, if so. */
export function closedWhy(r: Reservation): 'cancelled' | 'over' | 'closed' | null {
  if (!OPEN.includes(r.status)) return r.status === 'completed' ? 'over' : 'cancelled';
  const t = startOf(r).getTime();
  return t + 6 * 3600_000 < Date.now() ? 'over' : t < Date.now() ? 'closed' : null;
}

type Plan = Awaited<ReturnType<typeof planOf>>;
/** The host's tables with who is on them. Someone who said no gave their chair back. */
export async function planOf(c: Conn, r: Reservation) {
  const ids = tablesOf(r);
  const items = ids.length ? await c.select().from(schema.floorItems).where(inArray(schema.floorItems.id, ids)) : [];
  const people = await c.select().from(schema.reservationGuests).where(eq(schema.reservationGuests.reservationId, r.id)).orderBy(desc(schema.reservationGuests.isBooker), asc(schema.reservationGuests.createdAt), asc(schema.reservationGuests.name));
  return { r, tables: ids.map((id) => items.find((i) => i.id === id)).filter((i) => i !== undefined), people };
}
const here = (p: Person) => p.rsvp !== 'no';
const usedAt = (S: Plan, tableId: string) => S.people.filter((p) => here(p) && seatOf(p, S.r) === tableId).length;
const chairs = (S: Plan, tableId: string) => Math.max(0, (S.tables.find((t) => t.id === tableId)?.seats ?? 0) - usedAt(S, tableId));
/** Places left on the booking: people booked for, and chairs when it has tables. */
function placesLeft(S: Plan) {
  const booked = S.r.partySize - S.people.filter(here).length;
  return Math.max(0, S.tables.length ? Math.min(booked, S.tables.reduce((n, t) => n + chairs(S, t.id), 0)) : booked);
}
/** The first of the host's tables with room for `need`, `first` before the others. */
const tableFor = (S: Plan, need: number, first?: string | null) =>
  [...S.tables].sort((a, b) => Number(b.id === first) - Number(a.id === first)).find((t) => chairs(S, t.id) >= need)?.id ?? null;

/** How many people this guest may bring in all, as far as places go. */
export const plusLimit = (S: Plan, me: Person, h: Hosting) => {
  const mine = S.people.filter((p) => p.plusOf === me.id && here(p)).length;
  return Math.max(mine, Math.min(h.plusMax, mine + placesLeft(S)));
};

/** Locks the booking, so two people can never take the last chair. */
async function locked<T>(id: string, fn: (tx: Conn, S: Plan, h: Hosting) => Promise<T>) {
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(schema.reservations).where(eq(schema.reservations.id, id)).for('update');
    if (!r) throw notFound('Booking not found');
    return fn(tx, await planOf(tx, r), hostingOf(r, await hostName(tx, r)));
  });
}

const move = async (tx: Conn, S: Plan, p: Person, tableId: string | null) => {
  p.tableId = tableId;
  await tx.update(schema.reservationGuests).set({ tableId }).where(eq(schema.reservationGuests.id, p.id));
};

/**
 * The booking changed tables. Guests of a table that was swapped go to the new
 * one; the rest get a chair where there is room, each +1 next to their guest.
 */
export async function tablesMoved(was: Reservation, now: Reservation) {
  const before = tablesOf(was), after = tablesOf(now);
  const gone = before.filter((t) => !after.includes(t)), fresh = after.filter((t) => !before.includes(t));
  if (!gone.length && !fresh.length) return;
  await locked(now.id, async (tx, S) => {
    const invited = S.people.filter((p) => p.rsvp);
    for (const [i, t] of gone.entries()) {
      const at = invited.filter((p) => p.tableId === t), to = fresh[i];
      for (const p of at) p.tableId = null;
      for (const p of at) await move(tx, S, p, to && here(p) && chairs(S, to) > 0 ? to : null);
    }
    for (const p of invited.filter((x) => !x.plusOf && here(x))) {
      const party = [p, ...invited.filter((x) => x.plusOf === p.id)], lost = party.filter((x) => !x.tableId);
      if (!lost.length) continue;
      const seated = party.find((x) => x.tableId)?.tableId;
      const together = seated && chairs(S, seated) >= lost.length ? seated : tableFor(S, party.length);
      if (together) { for (const x of party) if (x.tableId !== together) await move(tx, S, x, together); }
      else for (const x of lost) { const t = tableFor(S, 1, seated); if (t) await move(tx, S, x, t); }
    }
  });
  walletChanged(passTokens.reservation(now.id));
}

/* ================= messages ================= */

const tableName = async (id: string | null) => id ? (await db.select({ l: schema.floorItems.label }).from(schema.floorItems).where(eq(schema.floorItems.id, id)))[0]?.l ?? null : null;

/** The question while there is no answer, the pass otherwise. */
export async function sendSeat(p: Person, r: Reservation, v: Venue, o: { again?: boolean } = {}) {
  const h = hostingOf(r, await hostName(db, r)), when = whenOf(r, v.timezone), base = { venueId: v.id, guestId: p.guestId ?? undefined, ref: seatRef(p.id) };
  if (p.rsvp === 'pending') {
    const m = M.rsvpInvite(v, { chat: await chatReady(), firstName: p.name.split(' ')[0], event: h.title, when, token: p.inviteToken!, note: h.note, again: o.again, askPlus: h.plusMax > 0 });
    if (p.phone && await rsvpWhatsapp()) await send({ ...base, kind: m.kind, channel: 'whatsapp', to: p.phone, body: m.body, whatsappTemplate: m.wa });
    if (p.email) await send({ ...base, kind: m.kind, channel: 'email', to: p.email, subject: m.subject, ...emailParts(v, m.mail.doc) });
    return;
  }
  if (p.rsvp !== 'yes') return;
  const table = await tableName(p.tableId), m = M.bookingPass(v, { name: p.name, link: p.linkToken }, r, { table, title: h.title });
  if (p.phone && chatOpen(p.rsvpChat)) {
    // They answered in the chat, so it is open and we can write in our own words.
    await send({ ...base, kind: m.kind, channel: 'whatsapp', to: p.phone, chat: null,
      body: `You're all set, ${p.name.split(' ')[0]}. Your place at *${h.title}* is confirmed.\n\n${table ? `Your table: *${table}*\n` : ''}${when}\n${v.name}\n\nYour pass for the door${table ? ', with the way to your table' : ''}: ${config.publicAppUrl}/p/${p.linkToken}` });
  } else if (p.phone) await send({ ...base, kind: m.kind, channel: 'whatsapp', to: p.phone, body: m.body, whatsappTemplate: m.wa });
  if (p.email) await send({ ...base, kind: m.kind, channel: 'email', to: p.email, subject: m.subject, ...emailParts(v, m.mail.doc) });
}

const byId = async (ids: string[]) => ids.length ? db.select().from(schema.reservationGuests).where(inArray(schema.reservationGuests.id, ids)) : [];
async function sendAll(ids: string[], r: Reservation, o: { again?: boolean } = {}) {
  const v = await venueOf(r.venueId);
  for (const p of await byId(ids)) await sendSeat(p, r, v, o).catch((e) => console.error('[table guests]', p.id, (e as Error).message));
}
/** A long list goes out in the background, so the screen never waits for it. */
const sendMany = async (ids: string[], r: Reservation, o: { again?: boolean } = {}) => { const job = sendAll(ids, r, o); if (ids.length <= 20) await job; };

/** The host's booking was cancelled: everyone who was coming, or still thinking about it, hears it. */
export async function tellInvitedOff(v: Venue, r: Reservation) {
  const people = await db.select().from(schema.reservationGuests).where(and(eq(schema.reservationGuests.reservationId, r.id), isNotNull(schema.reservationGuests.rsvp)));
  const job = (async () => {
    // The host's deposit is between the host and the venue.
    for (const p of people.filter(here)) {
      const m = M.bookingCancelled(v, { firstName: p.name.split(' ')[0] }, { ...r, depositAmount: 0, depositPaidAt: null }), base = { venueId: v.id, guestId: p.guestId ?? undefined, ref: seatRef(p.id), kind: m.kind };
      if (p.phone) await send({ ...base, channel: 'whatsapp', to: p.phone, body: m.body, whatsappTemplate: m.wa });
      if (p.email) await send({ ...base, channel: 'email', to: p.email, subject: m.subject, ...emailParts(v, m.mail.doc) });
    }
  })().catch((e) => console.error('[table guests]', (e as Error).message));
  if (people.length <= 20) await job;
}

/* ================= the guest's answer ================= */

type Answer = { answer: 'yes' | 'no'; plus?: z.infer<typeof answerInput>['plus'] | null; /** They may add another, so the pass waits. */ hold?: boolean };

/** Saves an answer and sends what it calls for. `plus: null` finishes without touching the +1s. */
export async function answerSeat(id: string, a: Answer, o: { staff?: boolean } = {}) {
  const [ref] = await byId([id]);
  if (!ref) throw notFound('Invitation not found');
  const gone: string[] = [], tell: string[] = [];
  const out = await locked(ref.reservationId, async (tx, S, h) => {
    const me = S.people.find((p) => p.id === id);
    if (!me?.rsvp || me.plusOf) throw notFound('Invitation not found');
    const shut = closedWhy(S.r);
    if (shut === 'cancelled') throw conflict('This invitation was cancelled', 'cancelled');
    if (shut === 'over' || (shut && !o.staff)) throw conflict(shut === 'over' ? 'This is over' : 'Replies are closed. Please contact the venue.', shut);
    const now = new Date(), full = (m: string) => conflict(m, 'sold_out');
    const plus = S.people.filter((p) => p.plusOf === me.id);
    const drop = async (p: Person) => { gone.push(p.qrToken); S.people.splice(S.people.indexOf(p), 1); await tx.delete(schema.reservationGuests).where(eq(schema.reservationGuests.id, p.id)); };
    const save = async (set: Partial<Person>) => { Object.assign(me, set); await tx.update(schema.reservationGuests).set(set).where(eq(schema.reservationGuests.id, me.id)); };

    if (a.answer === 'no') {
      if ([me, ...plus].some((p) => p.checkedInAt)) throw conflict('Already checked in at the door', 'checked_in');
      if (me.rsvp === 'no') return S.r;
      for (const p of plus) await drop(p);
      gone.push(me.qrToken);
      await save({ rsvp: 'no', rsvpAt: now, rsvpDoneAt: null });
      return S.r;
    }

    if (me.rsvp === 'no') {
      // Back from a no: their chair was given up, so take one again.
      const table = tableFor(S, 1, me.tableId);
      if (placesLeft(S) < 1) throw full('Sorry, your place was given to someone else. Please contact your host.');
      await save({ tableId: table });
    }
    const wasDone = me.rsvpDoneAt;
    await save({ rsvp: 'yes', rsvpAt: me.rsvp === 'yes' ? me.rsvpAt : now });
    const max = o.staff ? 20 : plusLimit(S, me, h);

    if (a.plus) {
      if (a.plus.length > max) throw badRequest(max ? `You can bring up to ${max}` : 'This invitation is for one person', 'plus_limit');
      const keep = new Set(a.plus.map((p) => p.id).filter(Boolean));
      if ([...keep].some((k) => !plus.some((p) => p.id === k))) throw badRequest('Refresh the page and try again', 'plus_unknown');
      const off = plus.filter((p) => !keep.has(p.id));
      if (off.some((p) => p.checkedInAt)) throw conflict('Your +1 is already inside', 'checked_in');
      const add = a.plus.filter((p) => !p.id).map((p) => ({ phone: plusPhone(p.phone, me.phone), name: p.name?.replace(/\s+/g, ' ') ?? '' }));
      if (new Set(add.map((p) => p.phone)).size !== add.length) throw badRequest('Each person needs their own number', 'phone_twice');
      for (const p of off) await drop(p);
      for (const p of add) if (S.people.some((x) => samePhone(x.phone, p.phone))) throw conflict('This number is already invited', 'phone_taken');
      if (add.length > placesLeft(S)) throw full('Sorry, there are no more places at these tables. You can still come on your own.');
      if (add.length && S.tables.length) {
        // Everyone together: at their own table, or all of them at another of the host's tables.
        const party = [me, ...S.people.filter((p) => p.plusOf === me.id)];
        if (!me.tableId || chairs(S, me.tableId) < add.length) {
          const to = party.some((p) => p.checkedInAt) ? null : tableFor(S, party.length + add.length);
          if (to) { for (const p of party) { if (wasDone) tell.push(p.id); await move(tx, S, p, to); } }
        }
      }
      for (const p of add) {
        const tableId = tableFor(S, 1, me.tableId);
        const g = await upsertGuest(tx, { phone: p.phone, firstName: p.name.split(' ')[0] || 'Guest', lastName: p.name.split(' ').slice(1).join(' ') });
        await ensureVenueGuest(tx, S.r.venueId, g.id);
        const [row] = await tx.insert(schema.reservationGuests).values({ reservationId: S.r.id, guestId: g.id, name: p.name || `Guest of ${me.name.split(' ')[0]}`, phone: p.phone, qrToken: qrToken(), rsvp: 'yes', rsvpAt: now, tableId, plusOf: me.id }).returning();
        S.people.push(row);
        if (wasDone) tell.push(row.id);
      }
    }
    // The passes wait for the +1 answer, unless there is nothing to ask.
    if (!wasDone && ((a.plus !== undefined && !a.hold) || max === 0)) {
      await save({ rsvpDoneAt: now });
      tell.push(me.id, ...S.people.filter((p) => p.plusOf === me.id).map((p) => p.id));
    }
    return S.r;
  });
  if (gone.length) walletChanged(gone);
  if (tell.length) await sendAll([...new Set(tell)], out);
  return (await byId([id]))[0];
}

/** Guests who tapped Attending and left before the +1 question still get their pass. */
export async function finishSeats(olderThanMs = 10 * 60_000) {
  const G = schema.reservationGuests;
  const waiting = await db.select({ id: G.id }).from(G).innerJoin(schema.reservations, eq(schema.reservations.id, G.reservationId))
    .where(and(eq(G.rsvp, 'yes'), isNull(G.rsvpDoneAt), isNull(G.plusOf), lt(G.rsvpAt, new Date(Date.now() - olderThanMs)), inArray(schema.reservations.status, ['confirmed', 'arrived']))).limit(50);
  for (const w of waiting) await answerSeat(w.id, { answer: 'yes', plus: null }, { staff: true }).catch((err) => { if (!(err instanceof AppError)) console.error('[table guests] finish', w.id, err); });
  return waiting.length;
}

/* ================= the guest's reply page (/i/...), same shape as event invitations ================= */

export async function seatInvite(token: string) {
  const G = schema.reservationGuests;
  const [x] = await db.select({ p: G, r: schema.reservations, v: schema.venues }).from(G)
    .innerJoin(schema.reservations, eq(schema.reservations.id, G.reservationId)).innerJoin(schema.venues, eq(schema.venues.id, schema.reservations.venueId)).where(eq(G.inviteToken, token));
  return x && x.v.active ? { ...x, title: hostingOf(x.r, await hostName(db, x.r)).title } : null;
}

export async function seatView(token: string) {
  const x = await seatInvite(token);
  if (!x) throw notFound('This invitation does not exist');
  const { p, r, v } = x, S = await planOf(db, r), h = hostingOf(r, await hostName(db, r)), shut = closedWhy(r);
  const state = shut === 'cancelled' || shut === 'over' ? shut : p.rsvp === 'no' ? 'no' : p.rsvp === 'yes' ? (p.rsvpDoneAt ? 'done' : 'plus') : shut ? 'closed' : 'ask';
  const table = S.tables.find((t) => t.id === p.tableId)?.label;
  return {
    kind: 'table', state, open: !shut, name: p.name.split(' ')[0],
    event: { title: h.title, posterUrl: v.photoUrl, startsAt: startOf(r), lineup: '', color: null },
    venue: { name: v.name, logoUrl: v.logoUrl, address: v.address, mapUrl: v.mapUrl, color: v.settings.color ?? null, timezone: v.timezone },
    place: table && p.rsvp !== 'no' ? `Table ${table}` : '', note: h.note, media: null,
    texts: {}, askName: false, plusMax: plusLimit(S, p, h), closesAt: null,
    plus: S.people.filter((q) => q.plusOf === p.id).map((q) => ({ id: q.id, name: q.name, phone: q.phone ? maskPhone(q.phone) : '', in: Boolean(q.checkedInAt), table: S.tables.find((t) => t.id === q.tableId)?.label ?? null })),
    sentTo: { phone: p.phone ? maskPhone(p.phone) : null, email: Boolean(p.email) },
    ticketUrl: state === 'done' ? `/p/${p.linkToken}` : null, entry: 'qr',
  };
}

/* ================= staff and host: the list ================= */

const setInput = z.object({
  title: z.string().trim().min(2).max(80), note: z.string().trim().max(300), ask: z.boolean(), plusMax: z.number().int().min(0).max(5), host: z.boolean(),
}).partial();
const oneGuest = z.object({ name: z.string().trim().min(1).max(80), phone: z.string().max(24).optional(), email: z.string().trim().toLowerCase().email().optional().or(z.literal('').transform(() => undefined)) });
const addInput = z.object({ people: z.array(oneGuest).min(1).max(500), tableId: z.string().uuid().optional() });
const patchInput = z.object({ tableId: z.string().uuid().optional(), answer: z.enum(['yes', 'no']).optional() }).refine((x) => x.tableId || x.answer, 'Nothing to change');

async function listOf(r: Reservation, byHost: boolean) {
  const S = await planOf(db, r), h = hostingOf(r, await hostName(db, r)), invited = S.people.filter((p) => p.rsvp);
  const msgs = invited.length ? await db.select({ ref: schema.messages.ref, channel: schema.messages.channel, status: schema.messages.status, error: schema.messages.error }).from(schema.messages)
    .where(and(inArray(schema.messages.ref, invited.map((p) => seatRef(p.id))), eq(schema.messages.direction, 'out'))).orderBy(desc(schema.messages.createdAt)) : [];
  const sent = (id: string) => { const out: Record<string, string> = {}; for (const m of msgs) if (m.ref === seatRef(id) && !out[m.channel]) out[m.channel] = m.status; return out; };
  return {
    id: r.id, code: r.code, date: r.date, time: r.slotLabel, sitting: r.sitting, open: !closedWhy(r), why: closedWhy(r), status: r.status,
    hosting: byHost ? { ...h, host: undefined } : h, started: Boolean(r.hosting),
    places: { booked: r.partySize, left: placesLeft(S), chairs: S.tables.reduce((n, t) => n + t.seats, 0) },
    tables: S.tables.map((t) => ({ id: t.id, name: t.label, seats: t.seats, used: usedAt(S, t.id), main: t.id === r.tableId })),
    // Named with the booking: at the main table, with their passes already.
    party: S.people.filter((p) => !p.rsvp).map((p) => ({ id: p.id, name: p.name, isBooker: p.isBooker, in: Boolean(p.checkedInAt) })),
    guests: invited.map((p) => ({
      id: p.id, name: p.name, phone: p.phone && byHost && p.plusOf ? maskPhone(p.phone) : p.phone, email: p.email, rsvp: p.rsvp, done: Boolean(p.rsvpDoneAt), plusOf: p.plusOf,
      tableId: p.tableId, in: Boolean(p.checkedInAt), sent: sent(p.id),
    })),
  };
}

const must = (r: Reservation) => {
  const why = closedWhy(r);
  if (why === 'cancelled') throw conflict(['in_review', 'accepted'].includes(r.status) ? 'Confirm the booking first, then invite its guests' : 'This booking is closed', 'not_confirmed');
  if (why === 'over') throw conflict('This is over', 'over');
};

async function invite(r: Reservation, b: z.infer<typeof addInput>) {
  must(r);
  const added: string[] = [], skipped: { row: number; name: string; why: string }[] = [];
  await locked(r.id, async (tx, S, h) => {
    if (b.tableId && !S.tables.some((t) => t.id === b.tableId)) throw badRequest('Pick one of this booking\'s tables', 'table_unknown');
    if (!S.r.hosting) await tx.update(schema.reservations).set({ hosting: h }).where(eq(schema.reservations.id, r.id));
    for (const [row, x] of b.people.entries()) {
      const skip = (why: string) => skipped.push({ row, name: x.name, why });
      let phone: string | null = null;
      try { phone = x.phone?.trim() ? plusPhone(x.phone, null) : null; } catch { skip('Check the number'); continue; }
      if (!phone && !x.email) { skip('No WhatsApp number or email'); continue; }
      if (S.people.some((p) => (phone && samePhone(p.phone, phone)) || (!phone && p.email?.toLowerCase() === x.email))) { skip('Already on the list'); continue; }
      if (placesLeft(S) < 1) { skip(S.r.partySize <= S.people.filter(here).length ? `The booking is for ${S.r.partySize}, and every place is given` : 'No chair left at these tables'); continue; }
      if (b.tableId && chairs(S, b.tableId) < 1) { skip('That table is full'); continue; }
      const name = x.name.replace(/\s+/g, ' '), [first, ...rest] = name.split(' ');
      const g = phone ? await upsertGuest(tx, { phone, firstName: first, lastName: rest.join(' '), email: x.email }) : null;
      if (g) await ensureVenueGuest(tx, r.venueId, g.id);
      const now = new Date();
      const [p] = await tx.insert(schema.reservationGuests).values({
        reservationId: r.id, guestId: g?.id ?? null, name, phone, email: x.email ?? null, qrToken: qrToken(), inviteToken: qrToken(), tableId: b.tableId ?? tableFor(S, 1),
        ...(h.ask ? { rsvp: 'pending' as const } : { rsvp: 'yes' as const, rsvpAt: now, rsvpDoneAt: now }), createdAt: new Date(now.getTime() + row),
      }).returning();
      S.people.push(p); added.push(p.id);
    }
  });
  await sendMany(added, await loadRes(r.venueId, r.id));
  return { invited: added.length, skipped };
}

async function guestOf(r: Reservation, id: string) {
  const [p] = await db.select().from(schema.reservationGuests).where(and(eq(schema.reservationGuests.id, parse(z.string().uuid(), id)), eq(schema.reservationGuests.reservationId, r.id), isNotNull(schema.reservationGuests.rsvp)));
  if (!p) throw notFound('Guest not found');
  return p;
}

async function change(r: Reservation, id: string, b: z.infer<typeof patchInput>, byHost: boolean) {
  const p = await guestOf(r, id);
  must(r);
  if (b.tableId) {
    await locked(r.id, async (tx, S) => {
      if (!S.tables.some((t) => t.id === b.tableId)) throw badRequest('Pick one of this booking\'s tables', 'table_unknown');
      const q = S.people.find((x) => x.id === p.id)!;
      // Staff can add a chair to a full table; a host can't.
      if (byHost && q.tableId !== b.tableId && chairs(S, b.tableId!) < 1) throw conflict('That table is full', 'table_full');
      await move(tx, S, q, b.tableId!);
    });
    walletChanged([p.qrToken]);
  }
  if (b.answer) await answerSeat(p.id, { answer: b.answer, ...(b.answer === 'yes' ? { plus: null } : {}) }, { staff: true });
}

async function remove(r: Reservation, id: string) {
  const p = await guestOf(r, id), with1 = await db.select().from(schema.reservationGuests).where(eq(schema.reservationGuests.plusOf, p.id));
  if ([p, ...with1].some((x) => x.checkedInAt)) throw conflict('They are already inside', 'checked_in');
  await db.delete(schema.reservationGuests).where(eq(schema.reservationGuests.id, p.id));
  walletChanged([p, ...with1].map((x) => x.qrToken));
}

async function remind(r: Reservation) {
  must(r);
  const wait = await db.select({ id: schema.reservationGuests.id }).from(schema.reservationGuests).where(and(eq(schema.reservationGuests.reservationId, r.id), eq(schema.reservationGuests.rsvp, 'pending')));
  await sendMany(wait.map((w) => w.id), r, { again: true });
  return wait.length;
}

export default async function tableGuests(app: FastifyInstance) {
  type P = { venueId: string; id: string };
  const staff = async (req: FastifyRequest<{ Params: P }>) => { await venueAccess(req, req.params.venueId, MANAGERS); return loadRes(req.params.venueId, parse(z.string().uuid(), req.params.id)); };
  const again = async (r: Reservation, byHost = false) => listOf(await loadRes(r.venueId, r.id), byHost);
  const at = '/venues/:venueId/reservations/:id';

  app.get<{ Params: P }>(`${at}/guests`, async (req) => listOf(await staff(req), false));

  app.patch<{ Params: P }>(`${at}/hosting`, async (req) => {
    const r = await staff(req), b = parse(setInput, req.body);
    await db.update(schema.reservations).set({ hosting: { ...hostingOf(r, await hostName(db, r)), ...b } }).where(eq(schema.reservations.id, r.id));
    walletChanged(passTokens.reservation(r.id));
    return again(r);
  });

  /* All the booking's tables at once, the main one (with the bill) first. */
  app.put<{ Params: P }>(`${at}/tables`, async (req) => {
    const r = await staff(req), { tableIds } = parse(z.object({ tableIds: z.array(z.string().uuid()).min(1).max(100) }), req.body);
    if (!['in_review', 'accepted', 'confirmed', 'arrived'].includes(r.status)) throw conflict('This booking is closed', 'closed');
    const ids = [...new Set(tableIds)], had = tablesOf(r);
    for (const t of ids) if (!had.includes(t)) await checkTable(r.venueId, t, r);
    const main = r.tableId && ids.includes(r.tableId) ? r.tableId : ids[0];
    const [tab] = await db.select().from(schema.tabs).where(and(eq(schema.tabs.reservationId, r.id), eq(schema.tabs.status, 'open')));
    // Someone without a booking may be sitting there now.
    const fresh = ids.filter((t) => !had.includes(t));
    if (r.status === 'arrived' && fresh.length) {
      const busy = await db.select({ id: schema.tabs.id }).from(schema.tabs).where(and(inArray(schema.tabs.tableId, fresh), eq(schema.tabs.status, 'open')));
      if (busy.length) throw conflict('Someone is sitting at that table', 'table_taken');
    }
    if (tab && tab.tableId !== main) await db.update(schema.tabs).set({ tableId: main }).where(eq(schema.tabs.id, tab.id));
    const [u] = await db.update(schema.reservations).set({ tableId: main, extraTables: ids.filter((t) => t !== main) }).where(eq(schema.reservations.id, r.id)).returning();
    await tablesMoved(r, u);
    walletChanged(passTokens.reservation(r.id));
    return again(u);
  });

  app.post<{ Params: P }>(`${at}/guests`, async (req) => { const r = await staff(req), out = await invite(r, parse(addInput, req.body)); return { ...out, list: await again(r) }; });
  app.post<{ Params: P }>(`${at}/guests/remind`, async (req) => { const r = await staff(req), sent = await remind(r); return { sent }; });
  app.patch<{ Params: P & { guestId: string } }>(`${at}/guests/:guestId`, async (req) => { const r = await staff(req); await change(r, req.params.guestId, parse(patchInput, req.body), false); return again(r); });
  app.delete<{ Params: P & { guestId: string } }>(`${at}/guests/:guestId`, async (req) => { const r = await staff(req); await remove(r, req.params.guestId); return again(r); });
  app.post<{ Params: P & { guestId: string } }>(`${at}/guests/:guestId/send`, async (req) => {
    const r = await staff(req), p = await guestOf(r, req.params.guestId);
    must(r);
    if (p.rsvp === 'no') throw conflict('They said they are not coming', 'said_no');
    await sendSeat(p, r, await venueOf(r.venueId), { again: true });
    return again(r);
  });

  /* ---------- the host, from their booking page, signed in with the booking's number */
  type C = { code: string };
  const host = async (req: FastifyRequest<{ Params: C }>) => {
    const [x] = await db.select({ r: schema.reservations, v: schema.venues, phone: schema.guests.phone }).from(schema.reservations)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.reservations.venueId)).innerJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
      .where(eq(schema.reservations.code, req.params.code.toUpperCase()));
    if (!x || !x.v.active || !x.v.features.includes('reservations')) throw notFound('Booking not found');
    if (!x.r.hosting?.host) throw forbidden('Ask the venue to turn on invitations for this booking');
    if (!samePhone(x.phone, await viewerPhone(req))) throw new AppError(401, 'sign_in', `Log in with ${maskPhone(x.phone)} to invite your guests`);
    return x.r;
  };
  const pub = '/public/bookings/:code/guests';
  app.get<{ Params: C }>(pub, async (req) => listOf(await host(req), true));
  app.post<{ Params: C }>(pub, async (req) => {
    const r = await host(req);
    limit(`host-invite:${r.id}`, 40, 3600_000);
    const out = await invite(r, parse(addInput, req.body));
    return { ...out, list: await again(r, true) };
  });
  app.post<{ Params: C }>(`${pub}/remind`, async (req) => {
    const r = await host(req);
    limit(`host-remind:${r.id}`, 2, 24 * 3600_000, 'You already asked them twice today. Try again tomorrow.');
    return { sent: await remind(r) };
  });
  app.patch<{ Params: C & { guestId: string } }>(`${pub}/:guestId`, async (req) => {
    const r = await host(req), b = parse(patchInput, req.body);
    await change(r, req.params.guestId, { tableId: b.tableId }, true);
    return again(r, true);
  });
  app.delete<{ Params: C & { guestId: string } }>(`${pub}/:guestId`, async (req) => { const r = await host(req); await remove(r, req.params.guestId); return again(r, true); });
}
