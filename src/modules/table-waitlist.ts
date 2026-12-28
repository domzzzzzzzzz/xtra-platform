/**
 * Table waitlist (a venue switch, off by default).
 *
 * When the venue is full, guests join the list: online from the booking page
 * for a booked-out night, or at the door as walk-ins tonight. When a table
 * frees (a booking is cancelled, declined or a no-show, or a bill is paid),
 * the first guest in line whose party fits gets one WhatsApp (and email):
 * walk-ins "your table is ready", online guests "a table opened up, book it".
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { FLOOR, parse, venueAccess } from '../lib/http.js';
import { badRequest, notFound } from '../lib/errors.js';
import { normalizePhone } from '../lib/codes.js';
import { nightOf } from '../lib/dates.js';
import { notifyGuest } from '../integrations/notify.js';
import { tableOpen, tableReady } from './guest-messages.js';
import { waOn } from './waitlist.js';

type Venue = typeof schema.venues.$inferSelect;
type Entry = typeof schema.tableWaitlist.$inferSelect;
type P = { venueId: string };

export const tableWaitlistOn = (v: Pick<Venue, 'settings' | 'features'>) => v.features.includes('reservations') && v.settings.tableWaitlist?.on === true;

async function tell(v: Venue, e: Entry) {
  const g = { firstName: e.name.split(' ')[0] || 'there' };
  const msg = e.source === 'door' ? tableReady(v, g, e) : tableOpen(v, g, e);
  const wa = waOn(msg.wa!.name);
  await notifyGuest({ channel: wa ? 'both' : 'email', phone: e.phone, email: e.email, venueId: v.id, guestId: e.guestId ?? undefined, ...msg });
  const [u] = await db.update(schema.tableWaitlist).set({ status: 'notified', notifiedAt: new Date() }).where(eq(schema.tableWaitlist.id, e.id)).returning();
  return { entry: u, whatsapp: wa };
}

/**
 * A table freed up. Tell the first guest waiting for that night whose party
 * fits (`seats` 0 = any size). One guest per freed table. Returns who was told.
 */
export async function tableFreed(venueId: string, x: { date?: string; slotId?: string | null; seats?: number }) {
  const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, venueId));
  if (!v || !tableWaitlistOn(v)) return null;
  const date = x.date ?? nightOf(new Date(), v.timezone);
  if (date < nightOf(new Date(), v.timezone)) return null;
  const [e] = await db.select().from(schema.tableWaitlist).where(and(
    eq(schema.tableWaitlist.venueId, venueId), eq(schema.tableWaitlist.date, date), eq(schema.tableWaitlist.status, 'waiting'),
    ...(x.slotId ? [or(isNull(schema.tableWaitlist.slotId), eq(schema.tableWaitlist.slotId, x.slotId))!] : []),
    ...(x.seats ? [lte(schema.tableWaitlist.partySize, x.seats)] : []),
  )).orderBy(asc(schema.tableWaitlist.createdAt)).limit(1);
  if (!e) return null;
  return (await tell(v, e)).entry;
}

/** Fire and forget: staff actions never wait on the waitlist. */
export const freedLater = (venueId: string, x: Parameters<typeof tableFreed>[1]) => { tableFreed(venueId, x).catch((err) => console.error('[table-waitlist]', err.message)); };

/** The guest booked after all: they leave the list. */
export async function markTableWaitlistBooked(venueId: string, date: string, phone: string) {
  await db.update(schema.tableWaitlist).set({ status: 'booked' }).where(and(
    eq(schema.tableWaitlist.venueId, venueId), eq(schema.tableWaitlist.date, date), eq(schema.tableWaitlist.phone, normalizePhone(phone)),
    inArray(schema.tableWaitlist.status, ['waiting', 'notified']),
  ));
}

const position = async (e: Entry) => (await db.select({ id: schema.tableWaitlist.id, at: schema.tableWaitlist.createdAt }).from(schema.tableWaitlist)
  .where(and(eq(schema.tableWaitlist.venueId, e.venueId), eq(schema.tableWaitlist.date, e.date), eq(schema.tableWaitlist.status, 'waiting'))))
  .filter((x) => x.at <= e.createdAt).length;

const person = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().min(8).max(20),
  email: z.string().email().optional(),
  partySize: z.number().int().min(1).max(50),
  note: z.string().trim().max(200).default(''),
});

export default async function tableWaitlist(app: FastifyInstance) {
  /* Guest joins from the booking page when the night is full. */
  app.post<{ Params: { slug: string } }>('/public/venues/:slug/waitlist', async (req, reply) => {
    const [v] = await db.select().from(schema.venues).where(and(eq(schema.venues.slug, req.params.slug), eq(schema.venues.active, true)));
    if (!v || !tableWaitlistOn(v)) throw notFound('This venue has no waitlist');
    const b = parse(person.extend({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), slotId: z.string().uuid().nullish() }), req.body);
    if (b.date < nightOf(new Date(), v.timezone)) throw badRequest('That night has passed', 'date_past');
    if (b.slotId) {
      const [s] = await db.select({ id: schema.timeSlots.id }).from(schema.timeSlots).where(and(eq(schema.timeSlots.id, b.slotId), eq(schema.timeSlots.venueId, v.id)));
      if (!s) throw badRequest('That time is not available', 'slot_unavailable');
    }
    const phone = normalizePhone(b.phone);
    const [guest] = await db.select({ id: schema.guests.id }).from(schema.guests).where(eq(schema.guests.phone, phone));
    const [mine] = await db.select().from(schema.tableWaitlist).where(and(
      eq(schema.tableWaitlist.venueId, v.id), eq(schema.tableWaitlist.date, b.date), eq(schema.tableWaitlist.phone, phone), eq(schema.tableWaitlist.status, 'waiting')));
    const values = { name: b.name, email: b.email ?? null, partySize: b.partySize, note: b.note, slotId: b.slotId ?? null, guestId: guest?.id ?? null };
    const [e] = mine
      ? await db.update(schema.tableWaitlist).set(values).where(eq(schema.tableWaitlist.id, mine.id)).returning()
      : await db.insert(schema.tableWaitlist).values({ ...values, venueId: v.id, date: b.date, phone, source: 'online' }).returning();
    reply.code(mine ? 200 : 201);
    return { joined: true, position: await position(e) };
  });

  /* The list for one night (tonight by default), first in line first. */
  app.get<{ Params: P; Querystring: { date?: string } }>('/venues/:venueId/waitlist', async (req) => {
    await venueAccess(req, req.params.venueId, FLOOR);
    const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, req.params.venueId));
    const date = parse(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), req.query.date ?? nightOf(new Date(), v.timezone));
    const rows = await db.select({ w: schema.tableWaitlist, slot: schema.timeSlots.startsAt }).from(schema.tableWaitlist)
      .leftJoin(schema.timeSlots, eq(schema.timeSlots.id, schema.tableWaitlist.slotId))
      .where(and(eq(schema.tableWaitlist.venueId, v.id), eq(schema.tableWaitlist.date, date), inArray(schema.tableWaitlist.status, ['waiting', 'notified', 'seated', 'booked'])))
      .orderBy(asc(schema.tableWaitlist.createdAt));
    let n = 0;
    return {
      on: tableWaitlistOn(v), date, whatsapp: ['ready', 'open'].every((n) => waOn(`xtra2_table_${n}`) || waOn(`xtra_table_${n}`)),
      entries: rows.map(({ w, slot }) => ({
        id: w.id, name: w.name, phone: w.phone, email: w.email, partySize: w.partySize, note: w.note, source: w.source, status: w.status,
        time: slot, notifiedAt: w.notifiedAt, createdAt: w.createdAt, position: w.status === 'waiting' ? ++n : null,
      })),
    };
  });

  /* A walk-in at the door: add them for tonight. */
  app.post<{ Params: P }>('/venues/:venueId/waitlist', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId, FLOOR);
    const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, req.params.venueId));
    if (!tableWaitlistOn(v)) throw badRequest('Switch on the waitlist in Settings first', 'feature_off');
    const b = parse(person, req.body);
    const phone = normalizePhone(b.phone);
    const [guest] = await db.select({ id: schema.guests.id }).from(schema.guests).where(eq(schema.guests.phone, phone));
    const [e] = await db.insert(schema.tableWaitlist).values({
      venueId: v.id, date: nightOf(new Date(), v.timezone), name: b.name, phone, email: b.email ?? null, partySize: b.partySize, note: b.note,
      source: 'door', guestId: guest?.id ?? null, addedBy: user.sub,
    }).returning();
    reply.code(201);
    return { ...e, position: await position(e) };
  });

  /* Tell this guest now (staff picked them for a free table). */
  app.post<{ Params: P & { id: string } }>('/venues/:venueId/waitlist/:id/notify', async (req) => {
    await venueAccess(req, req.params.venueId, FLOOR);
    const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, req.params.venueId));
    const [e] = await db.select().from(schema.tableWaitlist).where(and(eq(schema.tableWaitlist.id, parse(z.string().uuid(), req.params.id)), eq(schema.tableWaitlist.venueId, v.id)));
    if (!e) throw notFound('Not on the waitlist');
    return tell(v, e);
  });

  /* Seated, back in line, or off the list. */
  app.post<{ Params: P & { id: string } }>('/venues/:venueId/waitlist/:id/status', async (req) => {
    await venueAccess(req, req.params.venueId, FLOOR);
    const b = parse(z.object({ status: z.enum(['waiting', 'seated', 'removed']) }), req.body);
    const [e] = await db.update(schema.tableWaitlist).set({ status: b.status, ...(b.status === 'waiting' ? { notifiedAt: null } : {}) })
      .where(and(eq(schema.tableWaitlist.id, parse(z.string().uuid(), req.params.id)), eq(schema.tableWaitlist.venueId, req.params.venueId))).returning();
    if (!e) throw notFound('Not on the waitlist');
    return e;
  });
}
