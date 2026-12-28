import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db, schema, type Conn } from '../db/index.js';
import { parse, venueAccess, MANAGERS } from '../lib/http.js';
import { badRequest, conflict, eventOff, notFound } from '../lib/errors.js';
import { ENTRY } from '../lib/nfc.js';
import { normalizePhone, promoCode, qrToken, shortCode, slugify } from '../lib/codes.js';
import { maskPhone, samePhone } from './pass-access.js';
import { config } from '../config.js';
import { startPayment } from './payments.js';
import { imageRef } from './media.js';
import { passTokens, walletChanged } from './passes.js';
import {
  addonPicks, addonsOf, availability, applyPromo, byCount, changeAddons, changeHold, changeHoldInput, checkoutLoose, doorSale, doorSaleInput, expireHolds, questionInput, feeRatesFor, hold, holdInput, onTicketsPaid, orderAddons, orderByCode, placeOf, prepareCheckout,
} from './ticketing-service.js';
import { upsertGuest, ensureVenueGuest } from './guests-service.js';
import { notifyWaitlist } from './waitlist.js';
import { eventChanged } from './guest-messages.js';
import { notifyGuest } from '../integrations/notify.js';
import { designInput } from './ticket-design.js';
import { chatReady } from './wa-replies.js';
import { alreadyDone, markDone } from './tabs.js';
import { checkIn } from './reservations.js';
import { answerInvite, answerInput, nextSeat, plusLimit, rsvpInput, rsvpWhatsapp, sendInvitation } from './rsvp.js';

/** One line of outgoing invitation messages: jobs run one after another, so a long list never floods WhatsApp or the mail server. */
let sendLine: Promise<unknown> = Promise.resolve();
function sendInOrder(jobs: (() => Promise<unknown>)[]) {
  const run = sendLine.then(async () => { for (const j of jobs) await j().catch((err) => console.error('invite send failed', err)); });
  sendLine = run.catch(() => {});
  return run;
}

type P = { venueId: string };
type PE = P & { eventId: string };

const eventBody = z.object({
  title: z.string().min(2).max(120),
  slug: z.string().optional(),
  posterUrl: imageRef.nullable().optional(),
  description: z.string().max(5000).default(''),
  lineup: z.string().max(200).default(''),
  color: z.string().max(20).nullable().optional(),
  seatMap: z.boolean().default(true),
  rules: z.array(z.string().max(200)).max(30).default([]),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().nullable().optional(),
  bookingFeeBps: z.number().int().min(0).max(5000).nullable().optional(),
  maxPerOrder: z.number().int().min(1).max(100).default(10),
  inviteOnly: z.boolean().default(false),
  /** Guests may send a ticket to someone else once, through XTRA. */
  allowTransfer: z.boolean().default(true),
  /** Checkout offers "Send each ticket to its guest". */
  sendEach: z.boolean().default(true),
  /** link (locked, opens after login), qr (QR picture in the chat) or both. */
  qrDelivery: z.enum(['link', 'qr', 'both']).default('link'),
  /** How guests get in: scan the QR, tap NFC only, or both. */
  entry: z.enum(ENTRY).default('qr'),
  /** Guests send a request with their details first; staff approve before they can pay. */
  approval: z.boolean().default(false),
  /** The organiser's own questions for buyers (age, Instagram, anything). */
  questions: z.array(questionInput).max(15).default([]).refine((q) => new Set(q.map((x) => x.id)).size === q.length, 'Each question needs its own id')
    .refine((q) => q.every((x) => x.type !== 'choice' || (x.options?.length ?? 0) >= 2), 'A choice question needs at least 2 options'),
  /** Ask invited guests to reply first, and whether they bring someone. */
  rsvp: rsvpInput.nullable().optional(),
  /** The venue's picture with the QR on it. */
  ticketDesign: designInput.nullable().optional(),
  /** Door staff can sell tickets on the night. */
  doorSales: z.boolean().default(false),
  /** One message to a guest who reached payment and did not finish. */
  finishReminder: z.boolean().default(false),
  /** Remind everyone with a ticket this many hours before. Null = no reminder. */
  remindHours: z.number().int().min(1).max(72).nullable().default(null),
});

const zoneBody = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(60),
  kind: z.enum(schema.zoneKind.enumValues),
  price: z.number().int().min(0).default(0),
  /** Prices that come before the regular one. Left out = unchanged. */
  phases: z.array(z.object({
    name: z.string().trim().min(1).max(40), price: z.number().int().min(0),
    until: z.string().datetime().nullable().default(null), qty: z.number().int().min(1).max(100_000).nullable().default(null),
  }).refine((p) => p.until || p.qty, 'Say when this price ends: a date, a number of tickets, or both')).max(6).optional(),
  capacity: z.number().int().min(0).default(0),
  seatsPerTable: z.number().int().min(1).max(50).default(1),
  shape: z.string().max(20).nullish(),
  x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive(),
  color: z.string().nullish(),
  sort: z.number().int().default(0),
  soldOut: z.boolean().optional(),
  meta: z.record(z.unknown()).nullish(),
  seats: z.array(z.object({
    id: z.string().uuid().optional(), label: z.string().min(1).max(20), x: z.number().default(0), y: z.number().default(0),
    seats: z.number().int().min(1).max(50).default(1), shape: z.string().max(20).nullish(), rotation: z.number().default(0), enabled: z.boolean().default(true),
  })).max(2000).default([]),
});

async function loadEvent(venueId: string, eventId: string) {
  const [e] = await db.select().from(schema.events).where(and(eq(schema.events.id, eventId), eq(schema.events.venueId, venueId)));
  if (!e) throw notFound('Event not found');
  return e;
}

async function eventMap(eventId: string) {
  const av = await availability(db, eventId);
  return { zones: av.zones.sort((a, b) => a.sort - b.sort), seats: av.seats };
}

/** Each sold ticket's section and seat label, to spot which passes a map edit changed. */
async function ticketPlaces(eventId: string) {
  const rows = await db.select({ q: schema.tickets.qrToken, zone: schema.eventZones.name, seat: schema.eventSeats.label }).from(schema.tickets)
    .innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId))
    .leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
    .where(eq(schema.tickets.eventId, eventId));
  return new Map(rows.map((r) => [r.q, `${r.zone}|${r.seat ?? ''}`]));
}

/** Tell every ticket holder of an event that it moved. One message per person. Returns how many were told. */
async function tellHolders(e: typeof schema.events.$inferSelect, was: Date) {
  const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, e.venueId));
  const rows = await db.select({ t: schema.tickets, buyerPhone: schema.ticketOrders.buyerPhone, buyerEmail: schema.ticketOrders.buyerEmail, guestId: schema.ticketOrders.guestId })
    .from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
    .where(and(eq(schema.tickets.eventId, e.id), eq(schema.ticketOrders.status, 'paid')));
  const fmt = (d: Date) => d.toLocaleString('en-GB', { timeZone: v.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const when = fmt(e.startsAt), wasTxt = fmt(was);
  const seen = new Set<string>();
  let told = 0;
  for (const r of rows) {
    // Email only for now (owner's call). The holder's own email, else the buyer's (who passed the ticket on).
    const email = (r.t.email ?? r.buyerEmail)?.toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const msg = eventChanged(v, { firstName: r.t.firstName || 'there' }, { event: e.title, when, was: wasTxt, link: r.t.linkToken, art: { id: e.id, poster: e.posterUrl } });
    await notifyGuest({ channel: 'email', email, venueId: v.id, guestId: r.guestId ?? undefined, ...msg }).catch(() => {});
    told++;
  }
  return told;
}

/** Locks the event for a change to its places. Nobody is invited to an event that was cancelled. */
async function lockOpen(tx: Conn, eventId: string) {
  const [e] = await tx.select({ status: schema.events.status }).from(schema.events).where(eq(schema.events.id, eventId)).for('update');
  if (e?.status === 'cancelled') throw conflict('This event was cancelled', 'event_cancelled');
}

export default async function ticketing(app: FastifyInstance) {
  /* ================= staff ================= */

  /* Every event with its map, what is sold and what it made. */
  app.get<{ Params: P }>('/venues/:venueId/events', async (req) => {
    await venueAccess(req, req.params.venueId, ['owner', 'manager', 'door']);
    const list = await db.select().from(schema.events).where(eq(schema.events.venueId, req.params.venueId)).orderBy(asc(schema.events.startsAt));
    const [waRsvp, inChat] = await Promise.all([rsvpWhatsapp(), chatReady()]);
    return Promise.all(list.map(async (e) => {
      const map = await eventMap(e.id);
      const sold = await db.select({ zoneId: schema.tickets.zoneId, seatId: schema.tickets.seatId, n: sql<number>`count(*)::int`, inN: sql<number>`count(${schema.tickets.checkedInAt})::int`,
        inv: sql<number>`count(*) filter (where ${schema.ticketOrders.kind} = 'invite')::int` })
        .from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
        .where(and(eq(schema.tickets.eventId, e.id), eq(schema.ticketOrders.status, 'paid'))).groupBy(schema.tickets.zoneId, schema.tickets.seatId);
      const paid = await db.select({ net: sql<number>`coalesce(sum(${schema.ticketOrders.subtotal} - ${schema.ticketOrders.discount}),0)::int`, n: sql<number>`count(*)::int` })
        .from(schema.ticketOrders).where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.status, 'paid'), eq(schema.ticketOrders.kind, 'sale')));
      return {
        ...e, ...map, addons: await addonsOf(db, e.id), rsvpWhatsapp: waRsvp, rsvpInChat: inChat,
        soldByZone: Object.fromEntries(map.zones.map((z) => [z.id, sold.filter((s) => s.zoneId === z.id).reduce((a, s) => a + s.n, 0)])),
        soldSeats: [...new Set(sold.filter((s) => s.seatId).map((s) => s.seatId))],
        checkedIn: sold.reduce((a, s) => a + s.inN, 0),
        invited: sold.reduce((a, s) => a + s.inv, 0),
        revenue: paid[0].net, orders: paid[0].n,
        pendingRequests: e.approval ? (await db.select({ n: sql<number>`count(*)::int` }).from(schema.ticketRequests)
          .where(and(eq(schema.ticketRequests.eventId, e.id), eq(schema.ticketRequests.status, 'pending'))))[0].n : 0,
      };
    }));
  });

  app.post<{ Params: P }>('/venues/:venueId/events', async (req, reply) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(eventBody, req.body);
    const slug = slugify(b.slug ?? `${b.title}-${b.startsAt.toISOString().slice(0, 10)}`);
    const [taken] = await db.select({ id: schema.events.id }).from(schema.events).where(and(eq(schema.events.venueId, req.params.venueId), eq(schema.events.slug, slug)));
    if (taken) throw conflict('An event with this link already exists', 'slug_taken');
    const [e] = await db.insert(schema.events).values({ ...b, slug, venueId: req.params.venueId }).returning();
    reply.code(201);
    return e;
  });

  app.get<{ Params: PE }>('/venues/:venueId/events/:eventId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    return { ...e, ...(await eventMap(e.id)), addons: await addonsOf(db, e.id) };
  });

  app.patch<{ Params: PE }>('/venues/:venueId/events/:eventId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const before = await loadEvent(req.params.venueId, req.params.eventId);
    const { notifyHolders, ...b } = parse(eventBody.partial().omit({ slug: true }).extend({
      status: z.enum(schema.eventStatus.enumValues).optional(),
      /** Date or time changed: email everyone holding a ticket. */
      notifyHolders: z.boolean().optional(),
    }), req.body);
    if (b.status === 'cancelled') throw badRequest('Use Cancel this event, so guests are told and refunded', 'use_cancel');
    if (b.status && before.status === 'cancelled') throw conflict('This event was cancelled and its guests were told. Make a new event instead.', 'event_cancelled');
    if (b.status === 'published') {
      const zones = await db.select().from(schema.eventZones).where(eq(schema.eventZones.eventId, req.params.eventId));
      if (!zones.some((z) => z.kind !== 'decor')) throw badRequest('Add at least one ticket type before publishing', 'no_tickets');
    }
    const startsAt = b.startsAt ?? before.startsAt, endsAt = b.endsAt === undefined ? before.endsAt : b.endsAt;
    if (endsAt && endsAt <= startsAt) throw badRequest('The end time must be after the start', 'bad_times');
    const [e] = await db.update(schema.events).set(b).where(eq(schema.events.id, req.params.eventId)).returning();
    // New name, time, poster or colour: update the tickets already in wallets.
    if (['title', 'startsAt', 'endsAt', 'posterUrl', 'color', 'status', 'entry'].some((k) => k in b)) walletChanged(passTokens.event(e.id));
    const moved = b.startsAt !== undefined && b.startsAt.getTime() !== before.startsAt.getTime();
    const told = moved && notifyHolders ? await tellHolders(e, before.startsAt) : 0;
    return { ...e, told };
  });

  /** Save the event's own seat map and ticket types (whole map at once). */
  app.put<{ Params: PE }>('/venues/:venueId/events/:eventId/map', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const { zones } = parse(z.object({ zones: z.array(zoneBody).max(200) }), req.body);
    const before = await ticketPlaces(e.id);
    await db.transaction(async (tx) => {
      const sold = await tx.select({ zoneId: schema.ticketOrderLines.zoneId, seatId: schema.ticketOrderLines.seatId }).from(schema.ticketOrderLines)
        .innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.ticketOrderLines.orderId))
        .where(and(eq(schema.ticketOrders.eventId, e.id), inArray(schema.ticketOrders.status, ['held', 'paid'])));
      const soldZones = new Set(sold.map((s) => s.zoneId));
      const soldSeats = new Set(sold.filter((s) => s.seatId).map((s) => s.seatId!));
      const existing = await tx.select().from(schema.eventZones).where(eq(schema.eventZones.eventId, e.id));
      const keep = new Set(zones.filter((z) => z.id).map((z) => z.id!));
      for (const ex of existing) {
        if (keep.has(ex.id)) continue;
        if (soldZones.has(ex.id)) throw conflict(`${ex.name} has sales and cannot be removed`, 'zone_has_sales');
        await tx.delete(schema.eventZones).where(eq(schema.eventZones.id, ex.id));
      }
      for (const zb of zones) {
        const { seats, id: zid, ...values } = zb;
        let zoneId = zid;
        if (zoneId) {
          if (!existing.some((x) => x.id === zoneId)) throw badRequest('Unknown zone');
          await tx.update(schema.eventZones).set(values).where(eq(schema.eventZones.id, zoneId));
        } else {
          [{ id: zoneId }] = await tx.insert(schema.eventZones).values({ ...values, eventId: e.id }).returning({ id: schema.eventZones.id });
        }
        const exSeats = await tx.select().from(schema.eventSeats).where(eq(schema.eventSeats.zoneId, zoneId!));
        // A seat sent without its id but with a label the zone already has is that same seat
        // (the editor rebuilt the rows before it knew the ids). Keeps sold seats safe.
        const byLabel = new Map(exSeats.map((s) => [s.label, s.id]));
        const claimed = new Set(seats.filter((s) => s.id).map((s) => s.id!));
        for (const s of seats) if (!s.id && byLabel.has(s.label) && !claimed.has(byLabel.get(s.label)!)) { s.id = byLabel.get(s.label); claimed.add(s.id!); }
        const keepSeats = new Set(seats.filter((s) => s.id).map((s) => s.id!));
        for (const s of exSeats) {
          if (keepSeats.has(s.id)) continue;
          if (soldSeats.has(s.id)) throw conflict(`${placeOf(zb.kind, zb.name, s.label)} is sold and cannot be removed`, 'seat_has_sales');
          await tx.delete(schema.eventSeats).where(eq(schema.eventSeats.id, s.id));
        }
        for (const s of seats) {
          const sv = { label: s.label, x: s.x, y: s.y, enabled: s.enabled, seats: s.seats, shape: s.shape ?? null, rotation: s.rotation };
          if (s.id) await tx.update(schema.eventSeats).set(sv).where(and(eq(schema.eventSeats.id, s.id), eq(schema.eventSeats.zoneId, zoneId!)));
          else await tx.insert(schema.eventSeats).values({ eventId: e.id, zoneId: zoneId!, ...sv });
        }
      }
    });
    // A renamed section or relabelled seat: update the tickets already in wallets.
    const after = await ticketPlaces(e.id);
    walletChanged([...after].filter(([q, place]) => before.get(q) !== place).map(([q]) => q));
    await notifyWaitlist(e.id).catch(() => 0);
    return eventMap(e.id);
  });

  app.get<{ Params: PE }>('/venues/:venueId/events/:eventId/sales', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const orders = await db.select().from(schema.ticketOrders).where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.status, 'paid'), eq(schema.ticketOrders.kind, 'sale')));
    const byZone = await db.select({
      zoneId: schema.tickets.zoneId, name: schema.eventZones.name,
      sold: sql<number>`(count(*) filter (where ${schema.ticketOrders.kind} = 'sale'))::int`,
      invited: sql<number>`(count(*) filter (where ${schema.ticketOrders.kind} = 'invite'))::int`,
      checkedIn: sql<number>`count(${schema.tickets.checkedInAt})::int`,
    }).from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
      .innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId))
      .where(and(eq(schema.tickets.eventId, e.id), eq(schema.ticketOrders.status, 'paid')))
      .groupBy(schema.tickets.zoneId, schema.eventZones.name);
    const sum = (k: 'subtotal' | 'discount' | 'fee' | 'feeVat' | 'total' | 'addonsTotal') => orders.reduce((s, o) => s + o[k], 0);
    const door = orders.filter((o) => o.payMethod), atDoor = door.reduce((s, o) => s + o.total, 0);
    return {
      orders: orders.length,
      tickets: byZone.reduce((s, z) => s + z.sold, 0),
      invited: byZone.reduce((s, z) => s + z.invited, 0),
      checkedIn: byZone.reduce((s, z) => s + z.checkedIn, 0),
      gross: sum('subtotal'), discounts: sum('discount'), fees: sum('fee'), feeVat: sum('feeVat'), collected: sum('total'),
      addons: sum('addonsTotal'),
      /** Paid at the door: the venue has this money already. */
      door: atDoor, doorOrders: door.length,
      /** What the venue receives from online sales: ticket price after discounts. Fees + VAT on fees go to XTRA. */
      venuePayout: sum('subtotal') - sum('discount') - atDoor,
      byZone,
    };
  });

  app.get<{ Params: PE }>('/venues/:venueId/events/:eventId/tickets', async (req) => {
    await venueAccess(req, req.params.venueId, ['owner', 'manager', 'door']);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    return db.select({
      id: schema.tickets.id, firstName: schema.tickets.firstName, lastName: schema.tickets.lastName, phone: schema.tickets.phone,
      zone: schema.eventZones.name, checkedInAt: schema.tickets.checkedInAt, orderCode: schema.ticketOrders.code, invite: sql<boolean>`${schema.ticketOrders.kind} = 'invite'`, transfers: schema.tickets.transfers,
    }).from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
      .innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId))
      .where(and(eq(schema.tickets.eventId, e.id), eq(schema.ticketOrders.status, 'paid'))).orderBy(asc(schema.tickets.firstName));
  });

  /* ---------- add-ons: the whole list at once */
  app.put<{ Params: PE }>('/venues/:venueId/events/:eventId/addons', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const { addons } = parse(z.object({ addons: z.array(z.object({
      id: z.string().uuid().optional(), name: z.string().trim().min(1).max(60), description: z.string().trim().max(160).default(''), price: z.number().int().min(0),
      stock: z.number().int().min(0).max(1_000_000).nullable().default(null), maxPerOrder: z.number().int().min(1).max(100).default(10), active: z.boolean().default(true),
    })).max(30) }), req.body);
    await db.transaction(async (tx) => {
      await tx.select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.id, e.id)).for('update');
      const existing = await tx.select({ id: schema.eventAddons.id }).from(schema.eventAddons).where(eq(schema.eventAddons.eventId, e.id));
      const keep = new Set(addons.map((a) => a.id));
      if (addons.some((a) => a.id && !existing.some((x) => x.id === a.id))) throw badRequest('Unknown add-on');
      // Orders keep the name and price they paid for.
      for (const x of existing) if (!keep.has(x.id)) await tx.delete(schema.eventAddons).where(eq(schema.eventAddons.id, x.id));
      for (const [sort, { id, ...a }] of addons.entries()) {
        if (id) await tx.update(schema.eventAddons).set({ ...a, sort }).where(eq(schema.eventAddons.id, id));
        else await tx.insert(schema.eventAddons).values({ ...a, sort, eventId: e.id });
      }
    });
    return addonsOf(db, e.id);
  });

  /* ---------- sold at the door */
  app.post<{ Params: PE }>('/venues/:venueId/events/:eventId/door-sales', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId, ['owner', 'manager', 'door']);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const b = parse(doorSaleInput.extend({ letIn: z.boolean().default(false) }), req.body);
    if (await alreadyDone(req, e.venueId)) throw conflict('This sale is already saved. See the last sales below.', 'already_done');
    const o = await doorSale(e.id, user.sub, b);
    await markDone(req, e.venueId);
    const tix = await db.select({ id: schema.tickets.id, qr: schema.tickets.qrToken, first: schema.tickets.firstName, last: schema.tickets.lastName, zone: schema.eventZones.name, kind: schema.eventZones.kind, seat: schema.eventSeats.label })
      .from(schema.tickets).innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId)).leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
      .where(eq(schema.tickets.orderId, o.id));
    const inside: string[] = [];
    if (b.letIn) for (const t of tix) if ((await checkIn(e.venueId, t.qr, { idOk: true, byName: true })).ok) inside.push(t.id);
    reply.code(201);
    return { id: o.id, code: o.code, total: o.total, method: o.payMethod, sentTo: { phone: o.buyerPhone, email: o.buyerEmail }, addons: await orderAddons(db, o.id),
      tickets: tix.map((t) => ({ id: t.id, name: `${t.first} ${t.last}`.trim(), place: placeOf(t.kind, t.zone, t.seat), qr: t.qr, in: inside.includes(t.id) })) };
  });

  /* What was taken at the door, by payment method, and the last sales. */
  app.get<{ Params: PE }>('/venues/:venueId/events/:eventId/door-sales', async (req) => {
    await venueAccess(req, req.params.venueId, ['owner', 'manager', 'door']);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const rows = await db.select({ o: schema.ticketOrders, by: schema.users.name, n: sql<number>`(select count(*)::int from ${schema.tickets} t where t.order_id = ${schema.ticketOrders.id})`,
      name: sql<string>`coalesce((select trim(t.first_name || ' ' || t.last_name) from ${schema.tickets} t where t.order_id = ${schema.ticketOrders.id} order by length(t.last_name) limit 1), '')` })
      .from(schema.ticketOrders).leftJoin(schema.users, eq(schema.users.id, schema.ticketOrders.soldBy))
      .where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.status, 'paid'), sql`${schema.ticketOrders.payMethod} is not null`)).orderBy(desc(schema.ticketOrders.paidAt));
    const by = (m: string) => rows.filter((r) => r.o.payMethod === m).reduce((s, r) => s + r.o.total, 0);
    return { orders: rows.length, tickets: rows.reduce((s, r) => s + r.n, 0), total: rows.reduce((s, r) => s + r.o.total, 0), cash: by('cash'), card: by('card'), instapay: by('instapay'),
      last: rows.slice(0, 20).map((r) => ({ id: r.o.id, code: r.o.code, name: r.name, tickets: r.n, total: r.o.total, method: r.o.payMethod, by: r.by, at: r.o.paidAt })) };
  });

  /* ---------- sold out by hand */
  app.patch<{ Params: PE & { zoneId: string } }>('/venues/:venueId/events/:eventId/zones/:zoneId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const b = parse(z.object({ soldOut: z.boolean() }), req.body);
    const [zone] = await db.update(schema.eventZones).set({ soldOut: b.soldOut })
      .where(and(eq(schema.eventZones.id, parse(z.string().uuid(), req.params.zoneId)), eq(schema.eventZones.eventId, e.id), sql`${schema.eventZones.kind} <> 'decor'`)).returning();
    if (!zone) throw notFound('Ticket type not found');
    if (!zone.soldOut) await notifyWaitlist(e.id).catch(() => 0);
    return { id: zone.id, soldOut: zone.soldOut };
  });

  /* ---------- invitations: free tickets sent by staff */
  /** A picture or a video that goes with the invitation (WhatsApp header, top of the email). */
  const inviteMedia = z.object({
    kind: z.enum(['image', 'video']),
    url: z.string().max(500).refine((s) => /^https:\/\//.test(s) || /^\/media\/[0-9a-f-]{36}$/.test(s), 'Not a picture or video link'),
  });
  const inviteBody = z.object({
    zoneId: z.string().uuid(),
    /** For a table or seated zone: which table/seat. */
    seatId: z.string().uuid().optional(),
    qty: z.number().int().min(1).max(20).default(1),
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().max(60).default(''),
    phone: z.string().min(8).max(20).optional(),
    email: z.string().email().optional(),
    channels: z.array(z.enum(['whatsapp', 'email'])).min(1).default(['whatsapp', 'email']),
    note: z.string().trim().max(1000).optional(),
    media: inviteMedia.optional(),
    /** Events that ask for a reply: how many people this guest may bring. */
    plusMax: z.number().int().min(0).max(20).optional(),
  });

  app.get<{ Params: PE }>('/venues/:venueId/events/:eventId/invites', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const rows = await db.select({ o: schema.ticketOrders, by: schema.users.name }).from(schema.ticketOrders)
      .leftJoin(schema.users, eq(schema.users.id, schema.ticketOrders.invitedBy))
      .where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.kind, 'invite'), inArray(schema.ticketOrders.status, ['paid', 'cancelled'])))
      .orderBy(desc(schema.ticketOrders.createdAt));
    const ids = rows.map((r) => r.o.id);
    const tix = ids.length ? await db.select({ orderId: schema.tickets.orderId, first: schema.tickets.firstName, last: schema.tickets.lastName, zone: schema.eventZones.name, kind: schema.eventZones.kind, seat: schema.eventSeats.label, inAt: schema.tickets.checkedInAt, contact: sql<boolean>`(${schema.tickets.phone} is not null or ${schema.tickets.email} is not null)`,
      id: schema.tickets.id, plusOne: schema.tickets.plusOne, phone: schema.tickets.phone, seats: schema.eventSeats.seats })
      .from(schema.tickets).innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId)).leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
      .where(inArray(schema.tickets.orderId, ids)) : [];
    // Where each invitation got to: the newest WhatsApp and email for its order.
    const msgs = ids.length ? await db.select({ ref: schema.messages.ref, channel: schema.messages.channel, status: schema.messages.status, error: schema.messages.error, at: schema.messages.createdAt })
      .from(schema.messages).where(inArray(schema.messages.ref, ids.map((x) => `order:${x}`))).orderBy(desc(schema.messages.createdAt)) : [];
    const deliveryOf = (oid: string) => {
      const out: Record<string, { status: string; error: string | null; at: Date }> = {};
      for (const m of msgs) if (m.ref === `order:${oid}` && !out[m.channel]) out[m.channel] = { status: m.status, error: m.error, at: m.at };
      return out;
    };
    return rows.map(({ o, by }) => {
      // The invited guest first (the ticket with their phone or email), then their +1s.
      const mine = tix.filter((t) => t.orderId === o.id).sort((a, b) => Number(a.plusOne) - Number(b.plusOne) || Number(b.contact) - Number(a.contact));
      return {
        id: o.id, code: o.code, status: o.status === 'paid' ? 'active' : 'cancelled', name: mine[0] ? `${mine[0].first} ${mine[0].last}`.trim() : '',
        phone: o.buyerPhone, email: o.buyerEmail, note: o.note, media: o.inviteMedia ? { kind: o.inviteMediaKind, url: o.inviteMedia } : null, tickets: mine.length, checkedIn: mine.filter((t) => t.inAt).length,
        type: mine[0] ? placeOf(mine[0].kind, mine[0].zone, mine[0].seat) : '', invitedBy: by, createdAt: o.createdAt, delivery: deliveryOf(o.id),
        rsvp: o.rsvp, rsvpAt: o.rsvpAt, plusMax: o.rsvp ? plusLimit(o, e, mine[0]) : 0,
        plus: mine.filter((t) => t.plusOne).map((t) => ({ id: t.id, name: `${t.first} ${t.last}`.trim(), phone: t.phone, checkedIn: Boolean(t.inAt) })),
      };
    });
  });

  type Ev = typeof schema.events.$inferSelect;
  type InviteIn = z.infer<typeof inviteBody>;
  /** One invitation inside a locked transaction: checks the place, writes the free order and its tickets. */
  async function inviteOne(tx: Conn, e: Ev, by: string, b: InviteIn) {
    const av = await availability(tx, e.id);
    const zone = av.zones.find((x) => x.id === b.zoneId);
    if (!zone || zone.kind === 'decor') throw badRequest('Unknown ticket type');
    let seat: (typeof av.seats)[number] | undefined;
    let count = b.qty;
    if (byCount(zone)) {
      if (b.qty > zone.realLeft) throw conflict(zone.realLeft ? `Only ${zone.realLeft} left in ${zone.name}` : `${zone.name} has no places left`, 'sold_out');
    } else {
      seat = av.seats.find((x) => x.id === b.seatId && x.zoneId === zone.id);
      if (!seat) throw badRequest(zone.kind === 'table' ? `Pick a table in ${zone.name}` : `Pick a seat in ${zone.name}`, 'seat_needed');
      if (seat.sold || !seat.enabled) throw conflict(`${placeOf(zone.kind, zone.name, seat.label)} is already taken`, 'seat_taken');
      count = zone.kind === 'table' ? Math.max(1, seat.seats) : 1;
    }
    // Asking for a reply: one place for the guest now, their +1s are added when they answer.
    const ask = Boolean(e.rsvp?.on);
    const plusMax = !ask ? null : b.plusMax ?? (b.qty > 1 ? b.qty - 1 : null);
    if (ask) count = 1;
    const guest = b.phone ? await upsertGuest(tx, { firstName: b.firstName, lastName: b.lastName, phone: b.phone, email: b.email }) : null;
    if (guest) await ensureVenueGuest(tx, e.venueId, guest.id);
    const now = new Date();
    const [o] = await tx.insert(schema.ticketOrders).values({
      code: shortCode(), venueId: e.venueId, eventId: e.id, guestId: guest?.id ?? null, status: 'paid', paidAt: now, holdExpiresAt: now,
      kind: 'invite', invitedBy: by, note: b.note || null, inviteMedia: b.media?.url ?? null, inviteMediaKind: b.media?.kind ?? null, buyerEmail: b.email ?? null, buyerPhone: guest?.phone ?? null,
      ...(ask ? { rsvp: 'pending' as const, inviteToken: qrToken(), plusMax } : {}),
    }).returning();
    await tx.insert(schema.ticketOrderLines).values({ orderId: o.id, zoneId: zone.id, seatId: seat?.id ?? null, qty: seat ? 1 : count, unitPrice: 0 });
    await tx.insert(schema.tickets).values(Array.from({ length: count }, (_, i) => ({
      orderId: o.id, eventId: e.id, zoneId: zone.id, seatId: seat?.id ?? null,
      // Extra places show at the door as "Guest of Sara".
      firstName: i === 0 ? b.firstName : 'Guest', lastName: i === 0 ? b.lastName : `of ${b.firstName}`,
      email: i === 0 ? b.email ?? null : null, phone: i === 0 ? guest?.phone ?? null : null, qrToken: qrToken(),
    })));
    return { order: o, count, place: placeOf(zone.kind, zone.name, seat?.label) };
  }
  const checkChannels = (b: { channels: string[]; phone?: string; email?: string }) => {
    if (b.channels.includes('whatsapp') && !b.phone) throw badRequest('Add a WhatsApp number, or send by email only', 'phone_needed');
    if (b.channels.includes('email') && !b.email) throw badRequest('Add an email, or send by WhatsApp only', 'email_needed');
  };
  /** Until Meta approves the message with the two buttons, invitations that ask for a reply go by email. */
  const checkRsvp = async (e: Ev, people: { email?: string }[], channels: string[]) => {
    if (!e.rsvp?.on || !channels.includes('whatsapp') || await rsvpWhatsapp()) return;
    const n = people.filter((p) => !p.email || !channels.includes('email')).length;
    if (n) throw badRequest(`WhatsApp has not approved the message with the Attending buttons yet. Send by email for now, or switch the reply off.${people.length > 1 ? ` ${n} of these guests would get nothing.` : ''}`, 'whatsapp_waiting');
  };

  app.post<{ Params: PE }>('/venues/:venueId/events/:eventId/invites', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const b = parse(inviteBody, req.body);
    checkChannels(b);
    await checkRsvp(e, [b], b.channels);
    if (e.startsAt.getTime() + 6 * 3600_000 < Date.now()) throw badRequest('This event is over', 'sales_closed');
    const { order, count, place } = await db.transaction(async (tx) => {
      await lockOpen(tx, e.id);
      await expireHolds(tx, e.id);
      return inviteOne(tx, e, user.sub, b);
    });
    await sendInvitation(order, { channels: b.channels });
    reply.code(201);
    return { id: order.id, code: order.code, tickets: count, place };
  });

  /**
   * Invite a whole guest list into one zone. Free-seating and standing zones just count;
   * assigned-seat zones give each person the next free seat (row by row, seat by seat).
   * All or nothing: if the zone is too small, nobody is invited.
   */
  app.post<{ Params: PE }>('/venues/:venueId/events/:eventId/invites/bulk', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const b = parse(z.object({
      zoneId: z.string().uuid(),
      people: z.array(z.object({ firstName: z.string().trim().min(1).max(60), lastName: z.string().trim().max(60).default(''), phone: z.string().min(8).max(20).optional(), email: z.string().email().optional() })).min(1).max(1000),
      channels: z.array(z.enum(['whatsapp', 'email'])).min(1).default(['whatsapp', 'email']),
      note: z.string().trim().max(1000).optional(),
      media: inviteMedia.optional(),
      /** Leave out people who already have an invitation to this event (same number or email). */
      skipInvited: z.boolean().default(false),
    }), req.body);
    // Each person goes by the channels they have.
    if (b.people.some((p) => !p.phone && !p.email)) throw badRequest('Every person needs a WhatsApp number or an email', 'contact_needed');
    await checkRsvp(e, b.people, b.channels);
    if (e.startsAt.getTime() + 6 * 3600_000 < Date.now()) throw badRequest('This event is over', 'sales_closed');
    let skipped = 0;
    const made = await db.transaction(async (tx) => {
      await lockOpen(tx, e.id);
      await expireHolds(tx, e.id);
      const av = await availability(tx, e.id);
      const zone = av.zones.find((x) => x.id === b.zoneId);
      if (!zone || zone.kind === 'decor') throw badRequest('Unknown ticket type');
      if (b.skipInvited) {
        const had = await tx.select({ phone: schema.ticketOrders.buyerPhone, email: schema.ticketOrders.buyerEmail }).from(schema.ticketOrders)
          .where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.kind, 'invite'),
            // Someone who said no was invited too: importing the same sheet again must not ask them twice.
            or(eq(schema.ticketOrders.status, 'paid'), eq(schema.ticketOrders.rsvp, 'no'))));
        const phones = new Set(had.map((h) => h.phone && normalizePhone(h.phone)).filter(Boolean)), mails = new Set(had.map((h) => h.email?.toLowerCase()).filter(Boolean));
        const keep = b.people.filter((p) => !(p.phone && phones.has(normalizePhone(p.phone))) && !(p.email && mails.has(p.email.toLowerCase())));
        skipped = b.people.length - keep.length;
        b.people = keep;
        if (!keep.length) return [];
      }
      let free: string[] = [];
      if (!byCount(zone)) {
        free = nextSeat(av.seats.filter((s) => s.zoneId === zone.id && !s.taken && s.enabled)).map((s) => s.id);
        if (free.length < b.people.length) throw conflict(`${zone.name} has ${free.length} free ${zone.kind === 'table' ? 'tables' : 'seats'} for ${b.people.length} people`, 'sold_out');
      } else if (zone.realLeft < b.people.length) throw conflict(`${zone.name} has ${zone.realLeft} places for ${b.people.length} people`, 'sold_out');
      const out = [];
      for (const [i, p] of b.people.entries()) {
        const channels = b.channels.filter((c) => (c === 'whatsapp' ? p.phone : p.email));
        const r = await inviteOne(tx, e, user.sub, { ...p, zoneId: zone.id, seatId: free[i], qty: 1, channels: channels.length ? channels : [p.phone ? 'whatsapp' : 'email'], note: b.note, media: b.media });
        out.push({ ...r, channels: channels.length ? channels : [p.phone ? 'whatsapp' : 'email'] as ('whatsapp' | 'email')[] });
      }
      return out;
    });
    // A long list takes minutes to send, so it goes out after the answer. The Invites screen shows each one arrive.
    const job = sendInOrder(made.map((m) => () => sendInvitation(m.order, { channels: m.channels })));
    if (made.length <= 20) await job;
    reply.code(201);
    return { invited: made.length, skipped, places: made.map((m) => m.place), sending: made.length > 20 };
  });

  /* Send the invitation again (same QR codes). */
  app.post<{ Params: PE & { orderId: string } }>('/venues/:venueId/events/:eventId/invites/:orderId/resend', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const [o] = await db.select().from(schema.ticketOrders).where(and(eq(schema.ticketOrders.id, parse(z.string().uuid(), req.params.orderId)), eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.kind, 'invite')));
    if (!o || o.status !== 'paid') throw notFound('Invitation not found');
    const b = parse(z.object({ channels: z.array(z.enum(['whatsapp', 'email'])).min(1).optional() }), req.body ?? {});
    // Same channels as the first time, unless staff pick others.
    const used = await db.selectDistinct({ c: schema.messages.channel }).from(schema.messages).where(eq(schema.messages.ref, `order:${o.id}`));
    const channels = b.channels ?? (used.length ? used.map((u) => u.c) : undefined);
    if (o.rsvp === 'pending') await checkRsvp(e, [{ email: o.buyerEmail ?? undefined }], channels ?? ['whatsapp', 'email']);
    await sendInvitation(o, { channels });
    return { sent: true };
  });

  /* Ask again everyone who has not replied yet, on the channels they were invited on. */
  app.post<{ Params: PE }>('/venues/:venueId/events/:eventId/invites/remind', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const orders = await db.select().from(schema.ticketOrders).where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.kind, 'invite'), eq(schema.ticketOrders.status, 'paid'), eq(schema.ticketOrders.rsvp, 'pending')));
    if (!orders.length) return { sent: 0 };
    const used = await db.selectDistinct({ ref: schema.messages.ref, c: schema.messages.channel }).from(schema.messages).where(inArray(schema.messages.ref, orders.map((o) => `order:${o.id}`)));
    const jobs: (() => Promise<unknown>)[] = [], byWa = await rsvpWhatsapp();
    for (const o of orders) {
      const channels = used.filter((u) => u.ref === `order:${o.id}`).map((u) => u.c).filter((c) => c === 'email' ? o.buyerEmail : o.buyerPhone && byWa);
      if (channels.length) jobs.push(() => sendInvitation(o, { channels, again: true }));
    }
    const job = sendInOrder(jobs);
    if (jobs.length <= 20) await job;
    return { sent: jobs.length };
  });

  /* Staff answer for a guest who called or wrote: attending (with their +1s) or not. */
  app.post<{ Params: PE & { orderId: string } }>('/venues/:venueId/events/:eventId/invites/:orderId/reply', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const [o] = await db.select().from(schema.ticketOrders).where(and(eq(schema.ticketOrders.id, parse(z.string().uuid(), req.params.orderId)), eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.kind, 'invite')));
    if (!o?.rsvp) throw notFound('Invitation not found');
    const b = parse(answerInput, req.body);
    const done = await answerInvite(o.id, { ...b, plus: b.plus ?? (b.answer === 'yes' ? null : undefined) }, { staff: true });
    return { rsvp: done.rsvp };
  });

  /* Send again every invitation whose last WhatsApp or email failed, on that channel only. */
  app.post<{ Params: PE }>('/venues/:venueId/events/:eventId/invites/resend-failed', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const orders = await db.select().from(schema.ticketOrders).where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.kind, 'invite'), eq(schema.ticketOrders.status, 'paid')));
    if (!orders.length) return { resent: 0 };
    const msgs = await db.select({ ref: schema.messages.ref, channel: schema.messages.channel, status: schema.messages.status }).from(schema.messages)
      .where(inArray(schema.messages.ref, orders.map((o) => `order:${o.id}`))).orderBy(desc(schema.messages.createdAt));
    const jobs: (() => Promise<unknown>)[] = [];
    for (const o of orders) {
      const last = new Map<string, string>();
      for (const m of msgs) if (m.ref === `order:${o.id}` && !last.has(m.channel)) last.set(m.channel, m.status);
      const failed = [...last].filter(([, st]) => st === 'failed').map(([c]) => c as 'whatsapp' | 'email');
      if (failed.length) jobs.push(() => sendInvitation(o, { channels: failed }));
    }
    const job = sendInOrder(jobs);
    if (jobs.length <= 20) await job;
    return { resent: jobs.length };
  });

  /* Cancel an invitation: its QR codes stop working at the door. */
  app.delete<{ Params: PE & { orderId: string } }>('/venues/:venueId/events/:eventId/invites/:orderId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const e = await loadEvent(req.params.venueId, req.params.eventId);
    const [o] = await db.update(schema.ticketOrders).set({ status: 'cancelled' })
      .where(and(eq(schema.ticketOrders.id, parse(z.string().uuid(), req.params.orderId)), eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.kind, 'invite'), eq(schema.ticketOrders.status, 'paid'))).returning();
    if (!o) throw notFound('Invitation not found');
    walletChanged(passTokens.order(o.id));
    await notifyWaitlist(e.id).catch(() => 0);
    return { cancelled: true };
  });

  /* ---------- promo codes */
  const promoBody = z.object({
    eventId: z.string().uuid().nullable().default(null),
    percentOff: z.number().int().min(1).max(100),
    maxUses: z.number().int().min(1).nullable().default(null),
    lockedPhone: z.string().min(8).nullable().default(null),
    label: z.string().max(80).nullable().default(null),
    expiresAt: z.coerce.date().nullable().default(null),
  });

  app.get<{ Params: P; Querystring: { eventId?: string } }>('/venues/:venueId/promos', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const conds = [eq(schema.promoCodes.venueId, req.params.venueId)];
    if (req.query.eventId) conds.push(eq(schema.promoCodes.eventId, req.query.eventId));
    return db.select().from(schema.promoCodes).where(and(...conds)).orderBy(desc(schema.promoCodes.createdAt));
  });

  app.post<{ Params: P }>('/venues/:venueId/promos', async (req, reply) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(promoBody.extend({ code: z.string().regex(/^[A-Za-z0-9_-]{3,30}$/) }), req.body);
    if (b.eventId) await loadEvent(req.params.venueId, b.eventId);
    const code = b.code.toUpperCase();
    const [dup] = await db.select({ id: schema.promoCodes.id }).from(schema.promoCodes).where(and(eq(schema.promoCodes.venueId, req.params.venueId), eq(schema.promoCodes.code, code)));
    if (dup) throw conflict('This code already exists', 'code_taken');
    const [p] = await db.insert(schema.promoCodes).values({
      ...b, code, venueId: req.params.venueId, lockedPhone: b.lockedPhone ? normalizePhone(b.lockedPhone) : null,
    }).returning();
    reply.code(201);
    return p;
  });

  /**
   * Generate many unique single-use codes at once. Pass phones to lock each
   * code to one guest (one code per phone).
   */
  app.post<{ Params: P }>('/venues/:venueId/promos/batch', async (req, reply) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(promoBody.omit({ maxUses: true }).extend({
      count: z.number().int().min(1).max(5000).optional(),
      phones: z.array(z.string().min(8)).max(5000).optional(),
      prefix: z.string().regex(/^[A-Za-z0-9-]{0,10}$/).default(''),
      /** How many times each code works. */
      usesPerCode: z.number().int().min(1).max(100).default(1),
    }), req.body);
    if (b.eventId) await loadEvent(req.params.venueId, b.eventId);
    const phones = b.phones?.map(normalizePhone);
    const lockAll = b.lockedPhone ? normalizePhone(b.lockedPhone) : null;
    const count = phones?.length ?? b.count;
    if (!count) throw badRequest('Give a number of codes or a list of phone numbers');
    const batchId = crypto.randomUUID();
    const prefix = b.prefix.toUpperCase();
    const rows = Array.from({ length: count }, (_, i) => ({
      venueId: req.params.venueId, eventId: b.eventId, code: `${prefix}${promoCode()}`, percentOff: b.percentOff, maxUses: b.usesPerCode,
      lockedPhone: phones?.[i] ?? lockAll, batchId, label: b.label, expiresAt: b.expiresAt,
    }));
    const created = await db.insert(schema.promoCodes).values(rows).onConflictDoNothing().returning();
    reply.code(201);
    return { batchId, created: created.length, codes: created.map((c) => ({ code: c.code, lockedPhone: c.lockedPhone })) };
  });

  /* Pause / restart a whole batch of unique codes. */
  app.patch<{ Params: P & { batchId: string } }>('/venues/:venueId/promos/batch/:batchId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(z.object({ active: z.boolean() }), req.body);
    const rows = await db.update(schema.promoCodes).set({ active: b.active })
      .where(and(eq(schema.promoCodes.venueId, req.params.venueId), eq(schema.promoCodes.batchId, req.params.batchId))).returning();
    return { updated: rows.length };
  });

  /* Delete codes nobody used; used codes are paused instead so sales keep their history. */
  app.delete<{ Params: P & { batchId: string } }>('/venues/:venueId/promos/batch/:batchId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const where = and(eq(schema.promoCodes.venueId, req.params.venueId), eq(schema.promoCodes.batchId, req.params.batchId));
    const paused = await db.update(schema.promoCodes).set({ active: false, batchId: null, label: null }).where(and(where, sql`${schema.promoCodes.usedCount} > 0`)).returning();
    const gone = await db.delete(schema.promoCodes).where(where).returning();
    return { deleted: gone.length, paused: paused.length };
  });

  app.delete<{ Params: P & { promoId: string } }>('/venues/:venueId/promos/:promoId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const where = and(eq(schema.promoCodes.id, req.params.promoId), eq(schema.promoCodes.venueId, req.params.venueId));
    const [p] = await db.select().from(schema.promoCodes).where(where);
    if (!p) throw notFound('Code not found');
    if (p.usedCount > 0) {
      await db.update(schema.promoCodes).set({ active: false }).where(where);
      return { deleted: false, paused: true };
    }
    await db.delete(schema.promoCodes).where(where);
    return { deleted: true };
  });

  app.patch<{ Params: P & { promoId: string } }>('/venues/:venueId/promos/:promoId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(z.object({ active: z.boolean(), percentOff: z.number().int().min(1).max(100), maxUses: z.number().int().min(1).nullable(), expiresAt: z.coerce.date().nullable(), label: z.string().nullable() }).partial(), req.body);
    const [p] = await db.update(schema.promoCodes).set(b).where(and(eq(schema.promoCodes.id, req.params.promoId), eq(schema.promoCodes.venueId, req.params.venueId))).returning();
    if (!p) throw notFound('Code not found');
    return p;
  });

  /* ================= public (guest) ================= */

  app.get<{ Params: { slug: string } }>('/public/venues/:slug/events', async (req) => {
    const [v] = await db.select().from(schema.venues).where(and(eq(schema.venues.slug, req.params.slug), eq(schema.venues.active, true)));
    if (!v || !v.features.includes('ticketing')) throw notFound('Venue not found');
    return db.select({ id: schema.events.id, slug: schema.events.slug, title: schema.events.title, posterUrl: schema.events.posterUrl, startsAt: schema.events.startsAt })
      .from(schema.events).where(and(eq(schema.events.venueId, v.id), eq(schema.events.status, 'published'), sql`${schema.events.startsAt} > now() - interval '6 hours'`))
      .orderBy(asc(schema.events.startsAt));
  });

  app.get<{ Params: { eventId: string } }>('/public/events/:eventId', async (req) => {
    const id = parse(z.string().uuid(), req.params.eventId);
    const [row] = await db.select({ e: schema.events, v: schema.venues }).from(schema.events)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId)).where(and(eq(schema.events.id, id), inArray(schema.events.status, ['published', 'cancelled'])));
    if (!row || !row.v.features.includes('ticketing')) throw notFound('Event not found');
    if (row.e.status === 'cancelled') throw eventOff(row.e.title, row.v.name);
    const { e, v } = row;
    const map = await eventMap(e.id);
    const rates = await feeRatesFor(e.id);
    const priced = map.zones.filter((z) => z.kind !== 'decor');
    return {
      event: { id: e.id, title: e.title, posterUrl: e.posterUrl, description: e.description, lineup: e.lineup, color: e.color, seatMap: e.seatMap, rules: e.rules, startsAt: e.startsAt, endsAt: e.endsAt, maxPerOrder: e.maxPerOrder, inviteOnly: e.inviteOnly, sendEach: e.sendEach, entry: e.entry, approval: e.approval, questions: e.questions },
      venue: { name: v.name, slug: v.slug, logoUrl: v.logoUrl, address: v.address, mapUrl: v.mapUrl, lat: v.mapLat, lng: v.mapLng, photoUrl: v.photoUrl, instagram: v.instagram, tiktok: v.tiktok, where: v.settings.where ?? v.address ?? '', color: v.settings.color ?? null, timezone: v.timezone, pixels: v.settings.pixels ?? {} },
      priceFrom: priced.length ? Math.min(...priced.map((z) => z.nowPrice)) : 0,
      addons: (await addonsOf(db, e.id)).filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, description: a.description, price: a.price, left: a.left, max: Math.min(a.maxPerOrder, a.left ?? a.maxPerOrder) })),
      fees: rates,
      holdMinutes: config.holdMinutes,
      zones: map.zones.map(({ capacity: _c, realLeft: _r, soldOut: _s, markedSoldOut, phases: _p, bought: _b, price, nowPrice, ...z }) => ({ ...z, price: nowPrice, soldOut: z.left === 0, closed: markedSoldOut })),
      seats: map.seats.map((s) => ({ id: s.id, zoneId: s.zoneId, label: s.label, x: s.x, y: s.y, seats: s.seats, shape: s.shape, rotation: s.rotation, taken: s.taken, held: s.held })),
    };
  });

  app.post<{ Params: { eventId: string } }>('/public/events/:eventId/hold', async (req, reply) => {
    const id = parse(z.string().uuid(), req.params.eventId);
    const [ev] = await db.select({ f: schema.venues.features }).from(schema.events).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId)).where(eq(schema.events.id, id));
    if (!ev || !ev.f.includes('ticketing')) throw notFound('Event not found');
    const order = await hold(id, parse(holdInput, req.body));
    reply.code(201);
    return publicOrder(order);
  });

  app.get<{ Params: { code: string } }>('/public/orders/:code', async (req) => publicOrder(await orderByCode(req.params.code)));

  /* Add or drop seats on a hold that is already running (the clock keeps going). */
  app.put<{ Params: { code: string } }>('/public/orders/:code/items', async (req) => publicOrder(await changeHold(req.params.code, parse(changeHoldInput, req.body))));

  /* Parking, drinks and other extras on a held order (the whole list each time). */
  app.put<{ Params: { code: string } }>('/public/orders/:code/addons', async (req) =>
    publicOrder(await changeAddons(req.params.code, parse(z.object({ items: addonPicks }), req.body).items)));

  /* Let go of held seats (the guest left or went back to change their picks). */
  app.post<{ Params: { code: string } }>('/public/orders/:code/release', async (req) => {
    const o = await orderByCode(req.params.code);
    const [done] = await db.update(schema.ticketOrders).set({ status: 'expired' })
      .where(and(eq(schema.ticketOrders.id, o.id), eq(schema.ticketOrders.status, 'held'))).returning();
    if (done?.promoCodeId) await db.update(schema.promoCodes).set({ usedCount: sql`greatest(${schema.promoCodes.usedCount} - 1, 0)` }).where(eq(schema.promoCodes.id, done.promoCodeId));
    return { released: Boolean(done) };
  });

  app.post<{ Params: { code: string } }>('/public/orders/:code/promo', async (req) => {
    const b = parse(z.object({ code: z.string().max(40).nullable(), phone: z.string().optional() }), req.body);
    return publicOrder(await applyPromo(req.params.code, b.code, b.phone));
  });

  app.post<{ Params: { code: string } }>('/public/orders/:code/checkout', async (req) => {
    const input = parse(checkoutLoose, req.body);
    const { order, guest } = await prepareCheckout(req.params.code, input);
    if (order.total === 0) {
      await onTicketsPaid(order.id);
      return { status: 'paid', order: await publicOrder(await orderByCode(order.code)) };
    }
    const [event] = await db.select({ title: schema.events.title }).from(schema.events).where(eq(schema.events.id, order.eventId));
    const pay = await startPayment({
      venueId: order.venueId, purpose: 'tickets', refId: order.id, amount: order.total, description: `Tickets: ${event.title}`,
      customer: { firstName: guest.firstName, lastName: guest.lastName, email: order.buyerEmail, phone: guest.phone },
      redirectUrl: `${config.publicAppUrl}/o/${order.code}`,
      covers: { addons: (await orderAddons(db, order.id)).map(({ addonId, name, unitPrice, qty }) => ({ addonId, name, unitPrice, qty })) },
    });
    return { status: 'pending', checkoutUrl: pay.checkoutUrl, order: await publicOrder(order) };
  });
}

async function publicOrder(o: typeof schema.ticketOrders.$inferSelect) {
  const rows = await db.select({ zoneId: schema.ticketOrderLines.zoneId, seatId: schema.ticketOrderLines.seatId, zone: schema.eventZones.name, kind: schema.eventZones.kind, seat: schema.eventSeats.label, seats: schema.eventSeats.seats, qty: schema.ticketOrderLines.qty, unitPrice: schema.ticketOrderLines.unitPrice })
    .from(schema.ticketOrderLines).innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.ticketOrderLines.zoneId))
    .leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.ticketOrderLines.seatId)).where(eq(schema.ticketOrderLines.orderId, o.id))
    .orderBy(asc(schema.eventZones.sort), asc(schema.eventSeats.label));
  /** `tickets` is how many people the line admits: a table admits one per seat. */
  const lines = rows.map(({ seats, ...l }) => ({ ...l, place: l.kind === 'table' ? placeOf('table', '', l.seat) : placeOf(l.kind, l.zone, l.seat), tickets: l.kind === 'table' && l.seat ? Math.max(1, seats ?? 1) : l.qty }));
  const [ev] = await db.select({ status: schema.events.status, title: schema.events.title }).from(schema.events).where(eq(schema.events.id, o.eventId));
  let promo: string | null = null;
  if (o.promoCodeId) [{ code: promo }] = await db.select({ code: schema.promoCodes.code }).from(schema.promoCodes).where(eq(schema.promoCodes.id, o.promoCodeId));
  const tickets = o.status === 'paid' && ev.status !== 'cancelled'
    ? (await db.select({ firstName: schema.tickets.firstName, lastName: schema.tickets.lastName, link: schema.tickets.linkToken, phone: schema.tickets.phone, transfers: schema.tickets.transfers, zone: schema.eventZones.name, kind: schema.eventZones.kind, seat: schema.eventSeats.label })
      .from(schema.tickets).innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId)).leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
      .where(eq(schema.tickets.orderId, o.id)).orderBy(asc(schema.eventZones.sort), asc(schema.eventSeats.label), asc(schema.tickets.lastName)))
      // Links open after a WhatsApp sign in on the ticket's number. A ticket on another
      // guest's number (named at checkout, or sent on) is theirs: no link here.
      .map((t) => {
        const theirs = t.transfers > 0 || Boolean(t.phone && !samePhone(t.phone, o.buyerPhone));
        return { name: `${t.firstName} ${t.lastName}`.trim(), label: t.kind === 'table' ? placeOf('table', '', t.seat) : placeOf(t.kind, t.zone, t.seat),
          url: theirs ? null : `${config.publicAppUrl}/t/${t.link}`, transferred: t.transfers > 0, sentTo: theirs && t.phone ? maskPhone(t.phone) : null };
      })
    : [];
  return {
    code: o.code, status: o.status, eventId: o.eventId, holdExpiresAt: o.holdExpiresAt, paidAt: o.paidAt, refunded: o.status === 'refunded' ? o.refundedAmount : 0, event: ev.title, eventCancelled: ev.status === 'cancelled',
    secondsLeft: o.status === 'held' ? Math.max(0, Math.floor((o.holdExpiresAt.getTime() - Date.now()) / 1000)) : 0,
    lines, promo, addons: (await orderAddons(db, o.id)).map((a) => ({ addonId: a.addonId, name: a.name, unitPrice: a.unitPrice, qty: a.qty })),
    totals: { tickets: o.subtotal - o.addonsTotal, addons: o.addonsTotal, discount: o.discount, fee: o.fee, feeVat: o.feeVat, total: o.total, feePercent: o.feeBps / 100, vatPercent: o.feeVatBps / 100 },
    tickets,
  };
}
