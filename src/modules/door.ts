/**
 * Door: how many people are inside right now, for every door device at once.
 *
 * Inside = passes scanned tonight (booking guests, tickets, guest list names
 * and their friends) + walk-ins the door counted in − people who went out.
 * The door also records guests it turned away, with why.
 */
import { doorReader } from '../lib/nfc.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { DOOR, parse, venueAccess } from '../lib/http.js';
import { badRequest, notFound } from '../lib/errors.js';
import { nightOf } from '../lib/dates.js';

type P = { venueId: string };

export const doorRule = (s: typeof schema.venues.$inferSelect['settings']) =>
  ({ idCheck: s.door?.idCheck ?? false, minAge: s.door?.minAge ?? 21, capacity: s.door?.capacity ?? 0 });

/** Tonight's live numbers at the door. */
export async function doorCount(venueId: string, at = new Date()) {
  const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, venueId));
  if (!v) throw notFound('Venue not found');
  const night = nightOf(at, v.timezone);

  // Bookings: one per scanned pass. A booking with fewer passes than people (names not asked) counts the whole party once someone is in.
  // Hosted bookings count scans only: people arrive one by one and some never answer.
  const res = await db.select({
    party: schema.reservations.partySize, hosting: schema.reservations.hosting, status: schema.reservations.status,
    passes: sql<number>`count(${schema.reservationGuests.id})::int`,
    inN: sql<number>`count(${schema.reservationGuests.checkedInAt})::int`,
  }).from(schema.reservations).leftJoin(schema.reservationGuests, and(eq(schema.reservationGuests.reservationId, schema.reservations.id), sql`coalesce(${schema.reservationGuests.rsvp}, 'yes') = 'yes'`))
    .where(and(eq(schema.reservations.venueId, venueId), eq(schema.reservations.date, night), inArray(schema.reservations.status, ['accepted', 'confirmed', 'arrived', 'completed'])))
    .groupBy(schema.reservations.id);
  const bookingsIn = res.reduce((s, r) => s + (r.inN === 0 ? 0 : r.inN + (!r.hosting && r.inN >= r.passes ? Math.max(0, r.party - r.passes) : 0)), 0);
  const bookingsExpected = res.reduce((s, r) => s + r.party, 0);

  const [gl] = await db.select({
    inN: sql<number>`coalesce(sum(case when ${schema.guestList.checkedInAt} is not null then 1 + ${schema.guestList.plus} else 0 end),0)::int`,
    all: sql<number>`coalesce(sum(1 + ${schema.guestList.plus}),0)::int`,
  }).from(schema.guestList).where(and(eq(schema.guestList.venueId, venueId), eq(schema.guestList.night, night)));

  const evs = (await db.select({ id: schema.events.id, startsAt: schema.events.startsAt }).from(schema.events)
    .where(and(eq(schema.events.venueId, venueId), inArray(schema.events.status, ['published', 'ended']))))
    .filter((e) => nightOf(e.startsAt, v.timezone) === night).map((e) => e.id);
  const [tk] = evs.length ? await db.select({
    inN: sql<number>`count(${schema.tickets.checkedInAt})::int`, all: sql<number>`count(*)::int`,
  }).from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
    .where(and(inArray(schema.tickets.eventId, evs), eq(schema.ticketOrders.status, 'paid'))) : [{ inN: 0, all: 0 }];

  const log = await db.select().from(schema.doorLog).where(and(eq(schema.doorLog.venueId, venueId), eq(schema.doorLog.night, night))).orderBy(desc(schema.doorLog.createdAt));
  const sum = (k: string) => log.filter((l) => l.kind === k).reduce((s, l) => s + l.qty, 0);
  const walkins = sum('in'), out = sum('out'), turnedAway = sum('turned_away');
  const scanned = bookingsIn + gl.inN + tk.inN;
  const rule = doorRule(v.settings);
  const inside = Math.max(0, scanned + walkins - out);
  return {
    night, inside, capacity: rule.capacity, full: rule.capacity > 0 && inside >= rule.capacity,
    came: scanned + walkins, out, turnedAway,
    byType: { bookings: bookingsIn, guestList: gl.inN, tickets: tk.inN, walkins },
    expected: bookingsExpected + gl.all + tk.all,
    door: rule,
    recent: log.slice(0, 12).map((l) => ({ id: l.id, kind: l.kind, qty: l.qty, name: l.name, reason: l.reason, at: l.createdAt })),
  };
}

export default async function door(app: FastifyInstance) {
  app.get<{ Params: P }>('/venues/:venueId/door', async (req) => {
    await venueAccess(req, req.params.venueId, DOOR);
    return doorCount(req.params.venueId);
  });

  /* The XTRA Door app asks for this after sign in. It keeps the key in memory only. */
  app.get<{ Params: P }>('/venues/:venueId/door/reader', async (req, reply) => {
    await venueAccess(req, req.params.venueId, DOOR);
    reply.header('Cache-Control', 'no-store');
    return { google: doorReader() };
  });

  /* Count by hand: a walk-in (or someone back in), someone going out, a guest turned away. */
  app.post<{ Params: P }>('/venues/:venueId/door/log', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId, DOOR);
    const b = parse(z.object({
      kind: z.enum(['in', 'out', 'turned_away']),
      qty: z.number().int().min(1).max(50).default(1),
      name: z.string().trim().max(80).optional(),
      reason: z.string().trim().max(120).optional(),
    }), req.body);
    const [v] = await db.select({ tz: schema.venues.timezone }).from(schema.venues).where(eq(schema.venues.id, req.params.venueId));
    if (b.kind === 'out') {
      const now = await doorCount(req.params.venueId);
      if (b.qty > now.inside) throw badRequest('Nobody is counted inside', 'nobody_inside');
    }
    await db.insert(schema.doorLog).values({ venueId: req.params.venueId, night: nightOf(new Date(), v.tz), kind: b.kind, qty: b.qty, name: b.name ?? null, reason: b.reason ?? null, by: user.sub });
    reply.code(201);
    return doorCount(req.params.venueId);
  });

  /* Undo a tap made by mistake (tonight only). */
  app.delete<{ Params: P & { id: string } }>('/venues/:venueId/door/log/:id', async (req) => {
    await venueAccess(req, req.params.venueId, DOOR);
    const [v] = await db.select({ tz: schema.venues.timezone }).from(schema.venues).where(eq(schema.venues.id, req.params.venueId));
    const [d] = await db.delete(schema.doorLog).where(and(
      eq(schema.doorLog.id, parse(z.string().uuid(), req.params.id)), eq(schema.doorLog.venueId, req.params.venueId), eq(schema.doorLog.night, nightOf(new Date(), v.tz)),
    )).returning();
    if (!d) throw notFound('Nothing to undo');
    return doorCount(req.params.venueId);
  });
}
