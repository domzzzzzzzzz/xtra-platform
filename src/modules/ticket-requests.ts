/**
 * Approval events ("Request to buy"). The guest picks tickets and sends a
 * request with their details and answers to the organiser's questions. Nothing
 * is held or charged. Staff approve or decline from the event page. An approved
 * guest gets a link (WhatsApp and email) that holds their tickets and opens
 * payment; the tickets go to the number that was approved.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { MANAGERS, parse, venueAccess } from '../lib/http.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { normalizePhone, shortCode } from '../lib/codes.js';
import { notifyGuest } from '../integrations/notify.js';
import { maskPhone } from './pass-access.js';
import { attendee, answersInput, checkoutInput, cleanAnswers, holdInput, linesFor, placeOf } from './ticketing-service.js';
import { ensureVenueGuest, upsertGuest } from './guests-service.js';
import { ticketRequestApproved, ticketRequestDeclined, ticketRequestReceived } from './guest-messages.js';
import { waOn } from './waitlist.js';

type Req = typeof schema.ticketRequests.$inferSelect;
type Ev = typeof schema.events.$inferSelect;
type Venue = typeof schema.venues.$inferSelect;

const whenOf = (e: Ev, v: Venue) => e.startsAt.toLocaleString('en-GB', { timeZone: v.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** "2 × VIP, Table A3" for staff and messages. */
async function describe(items: Req['items']) {
  const zoneIds = [...new Set(items.map((i) => i.zoneId))];
  const seatIds = items.flatMap((i) => ('seatId' in i ? [i.seatId] : []));
  const zones = zoneIds.length ? await db.select().from(schema.eventZones).where(inArray(schema.eventZones.id, zoneIds)) : [];
  const seats = seatIds.length ? await db.select().from(schema.eventSeats).where(inArray(schema.eventSeats.id, seatIds)) : [];
  return items.map((i) => {
    const z = zones.find((x) => x.id === i.zoneId);
    if ('qty' in i) return `${i.qty} × ${z?.name ?? 'Ticket'}`;
    const s = seats.find((x) => x.id === i.seatId);
    return placeOf(z?.kind ?? 'seated', z?.name ?? '', s?.label);
  }).join(', ');
}

const whatOf = (r: Req, lines: string) => `${r.tickets} ticket${r.tickets === 1 ? '' : 's'} (${lines})`;

async function load(code: string) {
  const [row] = await db.select({ r: schema.ticketRequests, e: schema.events, v: schema.venues }).from(schema.ticketRequests)
    .innerJoin(schema.events, eq(schema.events.id, schema.ticketRequests.eventId)).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .where(eq(schema.ticketRequests.code, code.trim().toUpperCase()));
  if (!row) throw notFound('Request not found');
  return row;
}

async function tell(r: Req, e: Ev, v: Venue, kind: 'received' | 'approved' | 'declined') {
  const x = { event: e.title, when: whenOf(e, v), what: whatOf(r, await describe(r.items)), eventId: e.id, code: r.code };
  const g = { firstName: r.firstName };
  const msg = kind === 'received' ? ticketRequestReceived(v, g, x) : kind === 'approved' ? ticketRequestApproved(v, g, x) : ticketRequestDeclined(v, g, { ...x, reason: r.reason });
  const wa = kind === 'approved' ? 'xtra_ticket_approved' : kind === 'declined' ? 'xtra_ticket_declined' : null;
  // New templates go by WhatsApp once Meta approved them (WHATSAPP_NEW_TEMPLATES); until then email only.
  await notifyGuest({ channel: wa && waOn(wa) ? 'both' : 'email', phone: r.phone, email: r.email, venueId: r.venueId, guestId: r.guestId ?? undefined, ...msg });
}

/** What the guest's page shows. The phone is masked: the link may be forwarded. */
async function publicRequest(r: Req) {
  return {
    code: r.code, status: r.status, eventId: r.eventId, tickets: r.tickets, items: r.items, what: await describe(r.items),
    firstName: r.firstName, phone: maskPhone(r.phone), reason: r.status === 'declined' ? r.reason : null, createdAt: r.createdAt,
  };
}

const requestBody = z.object({
  items: holdInput.shape.items,
  buyer: checkoutInput.shape.buyer,
  attendees: z.array(attendee).max(100).default([]),
  answers: answersInput,
});

export default async function ticketRequests(app: FastifyInstance) {
  /* ================= guest ================= */

  app.post<{ Params: { eventId: string } }>('/public/events/:eventId/requests', async (req, reply) => {
    const eventId = parse(z.string().uuid(), req.params.eventId);
    const b = parse(requestBody, req.body);
    const [row] = await db.select({ e: schema.events, v: schema.venues }).from(schema.events)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId)).where(eq(schema.events.id, eventId));
    if (!row || row.e.status !== 'published' || !row.v.features.includes('ticketing')) throw notFound('Event not found');
    if (!row.e.approval) throw badRequest('This event does not need approval. You can buy now.', 'no_approval');
    const answers = cleanAnswers(row.e.questions, b.answers);
    // Checks the picks are real and still free right now (nothing is held while staff decide).
    const { ticketCount } = await db.transaction((tx) => linesFor(tx, eventId, b.items));
    const phone = normalizePhone(b.buyer.phone);
    const insta = row.e.questions.find((q) => q.type === 'instagram' && answers[q.id]);
    const guest = await db.transaction(async (tx) => {
      const g = await upsertGuest(tx, { ...b.buyer, phone, ...(insta ? { instagram: answers[insta.id] } : {}) });
      await ensureVenueGuest(tx, row.v.id, g.id);
      return g;
    });
    const [open] = await db.select().from(schema.ticketRequests)
      .where(and(eq(schema.ticketRequests.eventId, eventId), eq(schema.ticketRequests.phone, phone), inArray(schema.ticketRequests.status, ['pending', 'approved'])));
    if (open?.status === 'approved') return publicRequest(open);
    const attendees = row.e.sendEach ? b.attendees : [];
    const values = {
      firstName: b.buyer.firstName.trim(), lastName: b.buyer.lastName.trim(), email: b.buyer.email, birthDate: b.buyer.birthDate ?? null, gender: b.buyer.gender ?? null,
      optIn: b.buyer.whatsappOptIn || b.buyer.emailOptIn, items: b.items, tickets: ticketCount, attendees, answers, guestId: guest.id,
    };
    const [r] = open
      ? await db.update(schema.ticketRequests).set(values).where(eq(schema.ticketRequests.id, open.id)).returning()
      : await db.insert(schema.ticketRequests).values({ ...values, code: shortCode() + shortCode().slice(0, 4), venueId: row.v.id, eventId, phone }).returning();
    if (!open) await tell(r, row.e, row.v, 'received');
    reply.code(open ? 200 : 201);
    return publicRequest(r);
  });

  app.get<{ Params: { code: string } }>('/public/requests/:code', async (req) => publicRequest((await load(req.params.code)).r));

  /* ================= staff ================= */

  type PE = { venueId: string; eventId: string };

  app.get<{ Params: PE }>('/venues/:venueId/events/:eventId/requests', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const rows = await db.select({ r: schema.ticketRequests, by: schema.users.name }).from(schema.ticketRequests)
      .leftJoin(schema.users, eq(schema.users.id, schema.ticketRequests.decidedBy))
      .where(and(eq(schema.ticketRequests.venueId, req.params.venueId), eq(schema.ticketRequests.eventId, req.params.eventId), sql`${schema.ticketRequests.status} <> 'cancelled'`))
      .orderBy(desc(schema.ticketRequests.createdAt));
    // How often this guest came before: helps decide.
    const guestIds = rows.map((x) => x.r.guestId).filter((x): x is string => Boolean(x));
    const visits = guestIds.length ? await db.select({ id: schema.venueGuests.guestId, n: schema.venueGuests.visits }).from(schema.venueGuests)
      .where(and(eq(schema.venueGuests.venueId, req.params.venueId), inArray(schema.venueGuests.guestId, guestIds))) : [];
    return Promise.all(rows.map(async ({ r, by }) => ({
      id: r.id, code: r.code, status: r.status, name: `${r.firstName} ${r.lastName}`.trim(), phone: r.phone, email: r.email, birthDate: r.birthDate, gender: r.gender,
      tickets: r.tickets, what: await describe(r.items), answers: r.answers, friends: r.attendees.map((a) => `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim()).filter(Boolean),
      reason: r.reason, decidedBy: by, decidedAt: r.decidedAt, createdAt: r.createdAt, visits: visits.find((v) => v.id === r.guestId)?.n ?? 0,
    })));
  });

  const decide = (to: 'approved' | 'declined') => async (req: any) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(z.object({ reason: z.string().trim().max(300).optional() }), req.body ?? {});
    const id = parse(z.string().uuid(), req.params.id);
    const [cur] = await db.select().from(schema.ticketRequests)
      .where(and(eq(schema.ticketRequests.id, id), eq(schema.ticketRequests.venueId, req.params.venueId), eq(schema.ticketRequests.eventId, req.params.eventId)));
    if (!cur) throw notFound('Request not found');
    if (cur.status === 'paid') throw conflict('This guest already paid', 'request_paid');
    if (cur.status === to) return { ok: true, status: to };
    const [ev] = await db.select({ status: schema.events.status }).from(schema.events).where(eq(schema.events.id, cur.eventId));
    if (ev?.status === 'cancelled') throw conflict('This event was cancelled', 'event_cancelled');
    // Changing your mind is fine until they pay (approve after a decline, or decline after an approval).
    const [r] = await db.update(schema.ticketRequests).set({ status: to, reason: to === 'declined' ? b.reason || null : null, decidedBy: (req.user as { sub: string }).sub, decidedAt: new Date() })
      .where(and(eq(schema.ticketRequests.id, id), sql`${schema.ticketRequests.status} <> 'paid'`)).returning();
    if (!r) throw conflict('This guest already paid', 'request_paid');
    const [row] = await db.select({ e: schema.events, v: schema.venues }).from(schema.events)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId)).where(eq(schema.events.id, r.eventId));
    await tell(r, row.e, row.v, to);
    return { ok: true, status: to };
  };
  app.post('/venues/:venueId/events/:eventId/requests/:id/approve', decide('approved'));
  app.post('/venues/:venueId/events/:eventId/requests/:id/decline', decide('declined'));
}
