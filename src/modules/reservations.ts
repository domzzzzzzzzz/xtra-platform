import { promoterByRef } from './promoters-service.js';
import { blockRepeatNoShows } from './reminders.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, gte, inArray, lte, ne, or, sql, isNotNull, isNull } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, venueAccess, MANAGERS, DOOR, FLOOR, egp } from '../lib/http.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { readDoor, tagUid } from '../lib/nfc.js';
import { normalizePhone, qrToken, shortCode } from '../lib/codes.js';
import { nightOf, prettyDate } from '../lib/dates.js';
import { notifyGuest } from '../integrations/notify.js';
import * as M from './guest-messages.js';
import { config } from '../config.js';
import { holdsTable, openTabAt, seatOf, tablesOf } from './booking-tables.js';
import { tablesMoved, tellInvitedOff } from './table-guests.js';
import { cleanMenus, depositOf, openSlots, sittingNow, withMenus } from './sittings.js';
import { upsertGuest, ensureVenueGuest, recordSpend } from './guests-service.js';
import { orderAddons, placeOf } from './ticketing-service.js';
import { depositDeadline, lateDeposit } from './deposits.js';
import { passTokens, walletChanged } from './passes.js';
import { freedLater, markTableWaitlistBooked } from './table-waitlist.js';

type Venue = typeof schema.venues.$inferSelect;
type Reservation = typeof schema.reservations.$inferSelect;

/** Statuses that hold a place in a slot. */
export const LIVE = ['in_review', 'accepted', 'confirmed', 'arrived'] as const;

export const person = z.object({
  name: z.string().min(2).max(80),
  phone: z.string().min(8).max(20).optional(),
  email: z.string().email().optional(),
  instagram: z.string().max(60).optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
});

export const bookingInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotId: z.string().uuid(),
  zoneId: z.string().uuid().optional(),
  /** Only when the venue lets guests pick a table on the map. */
  tableId: z.string().uuid().optional(),
  /** Party size when the venue does not ask for every guest's name. */
  partySize: z.number().int().min(1).max(50).optional(),
  booker: person.extend({ phone: z.string().min(8).max(20), whatsappOptIn: z.boolean().default(false), emailOptIn: z.boolean().default(false) }),
  /** Everyone else coming. Party size = 1 + guests. */
  guests: z.array(person).max(30).default([]),
  note: z.string().max(500).default(''),
  /** Set menus, on nights with sittings: how many guests have each. */
  menus: z.array(z.object({ id: z.string().uuid(), qty: z.number().int().min(0).max(50) })).max(30).default([]),
  /** Promoter code from the link (?ref=KARIM). */
  ref: z.string().trim().max(40).optional(),
});

/** Sends one catalogue message on the venue's channel(s). */
const tell = (venue: Venue, to: { phone?: string | null; email?: string | null; guestId?: string | null }, m: M.GuestMessage) =>
  notifyGuest({ channel: 'both', phone: to.phone, email: to.email, venueId: venue.id, guestId: to.guestId ?? undefined, ...m });

export const statusUrl = (code: string) => `${config.publicAppUrl}/b/${code}`;

const splitName = (n: string) => {
  const [first, ...rest] = n.trim().split(/\s+/);
  return { firstName: first, lastName: rest.join(' ') };
};

export async function createBooking(venue: Venue, input: z.infer<typeof bookingInput>, source = 'online', byStaff = false) {
  const [slot] = await db.select().from(schema.timeSlots).where(and(eq(schema.timeSlots.id, input.slotId), eq(schema.timeSlots.venueId, venue.id)));
  if (!slot || !slot.active) throw badRequest('That time is not available', 'slot_unavailable');
  if (input.date < nightOf(new Date(), venue.timezone)) throw badRequest('That night has passed', 'date_past');
  if (!(await openSlots(venue, input.date, byStaff)).some((s) => s.id === slot.id)) throw badRequest('That time is not available on this day', 'slot_unavailable');
  if (input.tableId && !input.zoneId) {
    const [t] = await db.select().from(schema.floorItems).where(and(eq(schema.floorItems.id, input.tableId), eq(schema.floorItems.venueId, venue.id)));
    if (t?.zoneId) input = { ...input, zoneId: t.zoneId };
  }

  let minSpend = 0;
  if (input.zoneId) {
    const [zone] = await db.select().from(schema.floorItems)
      .where(and(eq(schema.floorItems.id, input.zoneId), eq(schema.floorItems.venueId, venue.id), eq(schema.floorItems.kind, 'zone')));
    if (!zone || !zone.enabled) throw badRequest('That area is not available', 'zone_unavailable');
    minSpend = zone.minSpend;
  }
  const partySize = Math.max(1 + input.guests.length, input.partySize ?? 1);
  if (slot.name && slot.minPerPerson !== null) minSpend = slot.minPerPerson * partySize;
  const menus = await cleanMenus(venue.id, slot, input.menus, partySize);

  return db.transaction(async (tx) => {
    // Lock the slot row so two bookings cannot both take the last places.
    await tx.select({ id: schema.timeSlots.id }).from(schema.timeSlots).where(eq(schema.timeSlots.id, slot.id)).for('update');
    if (slot.maxBookings > 0) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.reservations)
        .where(and(eq(schema.reservations.slotId, slot.id), eq(schema.reservations.date, input.date), inArray(schema.reservations.status, [...LIVE])));
      if (n >= slot.maxBookings) throw conflict('This time is full. Please pick another.', 'slot_full');
    }
    if (input.tableId) {
      const [taken] = await tx.select({ id: schema.reservations.id }).from(schema.reservations).where(and(
        holdsTable(input.tableId), eq(schema.reservations.date, input.date), inArray(schema.reservations.status, [...LIVE]),
        // Iftar and suhoor share a table; anything without a sitting has it all night.
        ...(slot.name ? [or(eq(schema.reservations.sitting, ''), eq(schema.reservations.slotId, slot.id))!] : [])));
      if (taken) throw conflict('That table was just taken. Please pick another.', 'table_taken');
    }
    if (slot.capacity > 0) {
      const [{ n }] = await tx.select({ n: sql<number>`coalesce(sum(${schema.reservations.partySize}),0)::int` }).from(schema.reservations)
        .where(and(eq(schema.reservations.slotId, slot.id), eq(schema.reservations.date, input.date), inArray(schema.reservations.status, [...LIVE])));
      if (n + partySize > slot.capacity) throw conflict('This time is full. Please pick another.', 'slot_full');
    }
    const b = input.booker;
    const guest = await upsertGuest(tx, {
      phone: b.phone, ...splitName(b.name), email: b.email, instagram: b.instagram, gender: b.gender,
      whatsappOptIn: b.whatsappOptIn, emailOptIn: b.emailOptIn,
    });
    await ensureVenueGuest(tx, venue.id, guest.id);
    const [blocked] = await tx.select({ b: schema.venueGuests.blocked }).from(schema.venueGuests)
      .where(and(eq(schema.venueGuests.venueId, venue.id), eq(schema.venueGuests.guestId, guest.id)));
    if (blocked?.b) throw badRequest('We could not take this booking. Please contact the venue.', 'guest_blocked');

    const [res] = await tx.insert(schema.reservations).values({
      code: shortCode(), venueId: venue.id, guestId: guest.id, date: input.date, slotId: slot.id,
      slotLabel: `${slot.startsAt} to ${slot.endsAt}`, zoneId: input.zoneId ?? null, tableId: input.tableId ?? null, partySize, minSpend, sitting: slot.name, menus,
      guestNote: input.note, qrToken: qrToken(), source, promoterId: await promoterByRef(tx, venue.id, input.ref),
    }).returning();

    const people = [{ ...b, guestId: guest.id, isBooker: true, phone: guest.phone }, ...input.guests.map((g) => ({ ...g, guestId: null as string | null, isBooker: false }))];
    for (const p of people) {
      let guestId = p.guestId;
      // A +1 with a phone number becomes a guest profile of their own.
      if (!guestId && p.phone) {
        const g2 = await upsertGuest(tx, { phone: p.phone, ...splitName(p.name), email: p.email, instagram: p.instagram, gender: p.gender });
        await ensureVenueGuest(tx, venue.id, g2.id);
        guestId = g2.id;
      }
      await tx.insert(schema.reservationGuests).values({
        reservationId: res.id, guestId, isBooker: p.isBooker, name: p.name, phone: p.phone ? normalizePhone(p.phone) : null,
        email: p.email ?? null, instagram: p.instagram ?? null, gender: p.gender ?? null, qrToken: qrToken(),
      });
    }
    return { reservation: res, guest };
  }).then(async (r) => {
    await markTableWaitlistBooked(venue.id, r.reservation.date, r.guest.phone);
    await tell(venue, { phone: r.guest.phone, email: r.guest.email, guestId: r.guest.id }, M.bookingReceived(venue, r.guest, r.reservation));
    return r.reservation;
  });
}

export async function loadRes(venueId: string, id: string) {
  const [r] = await db.select().from(schema.reservations).where(and(eq(schema.reservations.id, id), eq(schema.reservations.venueId, venueId)));
  if (!r) throw notFound('Booking not found');
  return r;
}

async function bookerOf(r: Reservation) {
  const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, r.guestId));
  return g;
}

export async function venueOf(id: string) {
  const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, id));
  return v;
}

/**
 * The table is confirmed: the booker gets one message with the booking, their
 * pass and any deposit receipt; every other guest with a contact gets their pass.
 */
export async function sendConfirmed(r: Reservation, venue: Venue) {
  // People the host invited hear from table-guests.ts.
  const party = await db.select().from(schema.reservationGuests).where(and(eq(schema.reservationGuests.reservationId, r.id), isNull(schema.reservationGuests.rsvp)));
  const g = await bookerOf(r);
  for (const p of party) {
    if (p.isBooker) {
      await tell(venue, { phone: g.phone, email: g.email, guestId: g.id }, M.bookingConfirmed(venue, g, r, { name: p.name, link: p.linkToken }));
      continue;
    }
    if (!p.phone && !p.email) continue;
    await tell(venue, p, M.bookingPass(venue, { name: p.name, link: p.linkToken }, r));
  }
}

/** Deposit due for a booking: the sitting's per-person deposit, the area's deposit, or the venue's per-person deposit. */
export async function depositFor(venue: Venue, r: Reservation) {
  const own = r.sitting ? await depositOf(r.slotId) : null;
  if (own !== null) return own * r.partySize;
  if (r.zoneId) {
    const [zone] = await db.select({ deposit: schema.floorItems.deposit }).from(schema.floorItems).where(eq(schema.floorItems.id, r.zoneId));
    if (zone) return zone.deposit;
  }
  return venue.depositPerPerson * r.partySize;
}

export async function acceptReservation(venue: Venue, r: Reservation, o: { tableId?: string | null; depositAmount?: number; decidedBy?: string | null }) {
  if (r.status !== 'in_review') throw conflict('This booking was already handled', 'already_decided');
  if (o.tableId) await checkTable(venue.id, o.tableId, r);
  const deposit = o.depositAmount ?? (await depositFor(venue, r));
  const [u] = await db.update(schema.reservations).set({
    status: deposit > 0 ? 'accepted' : 'confirmed', depositAmount: deposit, tableId: o.tableId ?? r.tableId,
    decidedBy: o.decidedBy ?? null, decidedAt: new Date(), depositDueAt: deposit > 0 ? depositDeadline(venue, r) : null,
  }).where(and(eq(schema.reservations.id, r.id), eq(schema.reservations.status, 'in_review'))).returning();
  if (!u) throw conflict('This booking was already handled', 'already_decided');
  await sendBookingUpdate(venue, u);
  return u;
}

/** Accepted with a deposit due: the pay link. Confirmed: the booking with its passes. */
export async function sendBookingUpdate(venue: Venue, u: Reservation) {
  if (u.status === 'accepted') {
    const g = await bookerOf(u);
    await tell(venue, { ...g, guestId: g.id }, M.depositDue(venue, g, u));
  } else await sendConfirmed(u, venue);
}

export async function onDepositPaid(reservationId: string) {
  const [r] = await db.update(schema.reservations).set({ status: 'confirmed', depositPaidAt: new Date() })
    .where(and(eq(schema.reservations.id, reservationId), eq(schema.reservations.status, 'accepted'))).returning();
  if (!r) return lateDeposit(reservationId);
  await sendConfirmed(r, await venueOf(r.venueId));
}

export default async function reservations(app: FastifyInstance) {
  type P = { venueId: string };
  type PR = P & { id: string };

  app.get<{ Params: P; Querystring: { date?: string; to?: string; status?: string; refund?: string } }>('/venues/:venueId/reservations', async (req) => {
    await venueAccess(req, req.params.venueId, FLOOR);
    const venue = await venueOf(req.params.venueId);
    const date = req.query.date ?? nightOf(new Date(), venue.timezone);
    const conds = [eq(schema.reservations.venueId, venue.id),
      req.query.to ? and(gte(schema.reservations.date, date), lte(schema.reservations.date, req.query.to))! : eq(schema.reservations.date, date)];
    if (req.query.status) conds.push(eq(schema.reservations.status, req.query.status as Reservation['status']));
    // refund=due: closed bookings whose deposit still has to go back.
    if (req.query.refund === 'due') conds.push(inArray(schema.reservations.status, ['cancelled', 'declined']), isNotNull(schema.reservations.depositPaidAt), isNull(schema.reservations.depositRefundedAt));
    const rows = await db.select({ r: schema.reservations, g: schema.guests }).from(schema.reservations)
      .innerJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
      .where(and(...conds)).orderBy(asc(schema.reservations.slotLabel), asc(schema.reservations.createdAt));
    const ids = rows.map((x) => x.r.id);
    const party = ids.length ? await db.select().from(schema.reservationGuests).where(inArray(schema.reservationGuests.reservationId, ids)) : [];
    return rows.map(({ r, g }) => ({
      ...r,
      guest: { id: g.id, firstName: g.firstName, lastName: g.lastName, phone: g.phone, email: g.email, instagram: g.instagram, gender: g.gender },
      party: party.filter((p) => p.reservationId === r.id).map(({ qrToken: _q, inviteToken: _i, rsvpChat: _c, ...p }) => p),
    }));
  });

  /*
   * Phone / WhatsApp / Instagram booking added by staff. It is accepted at
   * once: deposit "link" sends a payment link, "paid" means paid already,
   * "none" confirms without a deposit.
   */
  app.post<{ Params: P }>('/venues/:venueId/reservations', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const venue = await venueOf(req.params.venueId);
    const input = parse(bookingInput.extend({
      // A company can fill the whole place; guests online are held to 50.
      partySize: z.number().int().min(1).max(1000).optional(),
      menus: z.array(z.object({ id: z.string().uuid(), qty: z.number().int().min(0).max(1000) })).max(30).default([]),
      depositMode: z.enum(['link', 'paid', 'none']).default('link'),
      source: z.string().max(40).default('Phone call'),
    }), req.body);
    const r = await createBooking(venue, input, input.source, true);
    const deposit = input.depositMode === 'none' ? 0 : await depositFor(venue, r);
    const paid = input.depositMode === 'paid' && deposit > 0;
    const [u] = await db.update(schema.reservations).set({
      status: deposit > 0 && !paid ? 'accepted' : 'confirmed', depositAmount: deposit, depositPaidAt: paid ? new Date() : null,
      decidedBy: user.sub, decidedAt: new Date(), depositDueAt: deposit > 0 && !paid ? depositDeadline(venue, r) : null,
    }).where(eq(schema.reservations.id, r.id)).returning();
    await sendBookingUpdate(venue, u);
    reply.code(201);
    return u;
  });

  /* Deposit paid in cash / InstaPay at the venue. */
  app.post<{ Params: PR }>('/venues/:venueId/reservations/:id/deposit-paid', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const r = await loadRes(req.params.venueId, req.params.id);
    if (r.status !== 'accepted') throw conflict('No deposit is due on this booking', 'nothing_due');
    await onDepositPaid(r.id);
    return loadRes(req.params.venueId, r.id);
  });

  app.post<{ Params: PR }>('/venues/:venueId/reservations/:id/resend', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const venue = await venueOf(req.params.venueId);
    let r = await loadRes(venue.id, req.params.id);
    // A new link comes with the full time to pay again.
    if (r.status === 'accepted') {
      [r] = await db.update(schema.reservations).set({ depositDueAt: depositDeadline(venue, r) })
        .where(and(eq(schema.reservations.id, r.id), eq(schema.reservations.status, 'accepted'))).returning();
      if (!r) throw conflict('This booking just changed. Open it again.', 'already_decided');
    }
    if (['accepted', 'confirmed', 'arrived'].includes(r.status)) await sendBookingUpdate(venue, r);
    else throw conflict('Nothing to resend for this booking');
    return { ok: true };
  });

  /* Seat a booking: marks it arrived (if not scanned yet) and opens its bill. */
  app.post<{ Params: PR }>('/venues/:venueId/reservations/:id/seat', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, FLOOR);
    const b = parse(z.object({ tableId: z.string().uuid().optional() }), req.body ?? {});
    let r = await loadRes(req.params.venueId, req.params.id);
    if (!['confirmed', 'arrived', 'accepted'].includes(r.status)) throw conflict('This booking cannot be seated', 'not_confirmed');
    const tableId = b.tableId ?? r.tableId;
    if (!tableId) throw badRequest('Pick a table first', 'no_table');
    if (tableId !== r.tableId) await checkTable(req.params.venueId, tableId, r);
    const was = r, extraTables = r.extraTables.filter((t) => t !== tableId);
    if (r.status !== 'arrived') {
      [r] = await db.update(schema.reservations).set({ status: 'arrived', arrivedAt: new Date(), tableId, extraTables }).where(eq(schema.reservations.id, r.id)).returning();
      await db.update(schema.reservationGuests).set({ checkedInAt: new Date() })
        .where(and(eq(schema.reservationGuests.reservationId, r.id), isNull(schema.reservationGuests.rsvp), sql`${schema.reservationGuests.checkedInAt} is null`));
      await recordSpend(db, req.params.venueId, r.guestId, 0, r.id, 'visit', true);
    } else if (tableId !== r.tableId) {
      [r] = await db.update(schema.reservations).set({ tableId, extraTables }).where(eq(schema.reservations.id, r.id)).returning();
      walletChanged(passTokens.reservation(r.id));
    }
    if (tableId !== was.tableId) await tablesMoved(was, r);
    // Without food and drinks there is no bill: the table is in use until staff free it ("complete").
    if (!(await venueOf(r.venueId)).features.includes('ordering')) {
      [r] = await db.update(schema.reservations).set({ seatedAt: r.seatedAt ?? new Date() }).where(eq(schema.reservations.id, r.id)).returning();
      return { reservation: r, tab: null };
    }
    const [open] = await db.select().from(schema.tabs).where(and(eq(schema.tabs.reservationId, r.id), eq(schema.tabs.status, 'open')));
    const tab = open ?? await withMenus((await db.insert(schema.tabs).values({
      venueId: r.venueId, reservationId: r.id, tableId, guestId: r.guestId, partySize: r.partySize, openedBy: user.sub,
      // A waiter who seats the table looks after it; a host or manager leaves it for a waiter to take.
      waiterId: perms.includes('orders') && !perms.includes('alltables') ? user.sub : null,
    }).returning())[0], r);
    return { reservation: r, tab };
  });

  /* Check in from the door list without scanning: the whole party, or one ticket. */
  app.post<{ Params: P }>('/venues/:venueId/checkin/manual', async (req) => {
    await venueAccess(req, req.params.venueId, DOOR);
    const b = parse(z.object({ reservationId: z.string().uuid().optional(), ticketId: z.string().uuid().optional(), /** One invited guest of a hosted booking. */ passId: z.string().uuid().optional() }), req.body);
    if (b.passId) {
      const [p] = await db.select({ qr: schema.reservationGuests.qrToken }).from(schema.reservationGuests).where(eq(schema.reservationGuests.id, b.passId));
      if (!p) throw notFound('Guest not found');
      return checkIn(req.params.venueId, p.qr, { idOk: true, byName: true });
    }
    if (b.ticketId) {
      const [t] = await db.select({ qr: schema.tickets.qrToken }).from(schema.tickets).where(eq(schema.tickets.id, b.ticketId));
      if (!t) throw notFound('Ticket not found');
      return checkIn(req.params.venueId, t.qr, { idOk: true, byName: true });
    }
    if (!b.reservationId) throw badRequest('Pick a booking or a ticket');
    const r = await loadRes(req.params.venueId, b.reservationId);
    const party = await db.select().from(schema.reservationGuests).where(and(eq(schema.reservationGuests.reservationId, r.id), isNull(schema.reservationGuests.rsvp)));
    let last: CheckInResult = { ok: false, reason: 'unknown' };
    for (const p of party) if (!p.checkedInAt) last = await checkIn(req.params.venueId, p.qrToken, { idOk: true });
    const booker = party.find((p) => p.isBooker);
    return last.ok && booker ? { ...last, name: booker.name } : last;
  });

  /** An extra (parking band, drinks) was handed over, or not after all. Once per order. */
  app.post<{ Params: P & { addonId: string } }>('/venues/:venueId/checkin/extras/:addonId', async (req) => {
    await venueAccess(req, req.params.venueId, DOOR);
    const b = parse(z.object({ given: z.boolean().default(true) }), req.body ?? {});
    const [x] = await db.select({ a: schema.ticketOrderAddons, status: schema.ticketOrders.status }).from(schema.ticketOrderAddons).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.ticketOrderAddons.orderId))
      .where(and(eq(schema.ticketOrderAddons.id, parse(z.string().uuid(), req.params.addonId)), eq(schema.ticketOrders.venueId, req.params.venueId)));
    if (!x || x.status !== 'paid') throw notFound('Extra not found');
    const [a] = await db.update(schema.ticketOrderAddons).set({ givenAt: b.given ? x.a.givenAt ?? new Date() : null }).where(eq(schema.ticketOrderAddons.id, x.a.id)).returning();
    // Someone else handed it over first: the door hears it, so it is not given twice.
    return { id: a.id, givenAt: a.givenAt, before: Boolean(b.given && x.a.givenAt) };
  });

  app.post<{ Params: PR }>('/venues/:venueId/reservations/:id/accept', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(z.object({ tableId: z.string().uuid().optional(), depositAmount: z.number().int().min(0).optional() }), req.body ?? {});
    const venue = await venueOf(req.params.venueId);
    const r = await loadRes(venue.id, req.params.id);
    return acceptReservation(venue, r, { tableId: b.tableId, depositAmount: b.depositAmount, decidedBy: user.sub });
  });

  app.post<{ Params: PR }>('/venues/:venueId/reservations/:id/decline', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(z.object({ reason: z.string().max(300).optional() }), req.body ?? {});
    const venue = await venueOf(req.params.venueId);
    const [u] = await db.update(schema.reservations).set({ status: 'declined', declineReason: b.reason ?? null, decidedBy: user.sub, decidedAt: new Date() })
      .where(and(eq(schema.reservations.id, req.params.id), eq(schema.reservations.venueId, venue.id), eq(schema.reservations.status, 'in_review'))).returning();
    if (!u) throw conflict('This booking was already handled', 'already_decided');
    freedLater(venue.id, { date: u.date, slotId: u.slotId, seats: u.partySize });
    const g = await bookerOf(u);
    await tell(venue, { ...g, guestId: g.id }, M.bookingCancelled(venue, g, u, { declined: true, reason: b.reason }));
    return u;
  });

  app.post<{ Params: PR }>('/venues/:venueId/reservations/:id/table', async (req) => {
    await venueAccess(req, req.params.venueId, FLOOR);
    const b = parse(z.object({ tableId: z.string().uuid().nullable() }), req.body);
    const r = await loadRes(req.params.venueId, req.params.id);
    if (b.tableId) await checkTable(req.params.venueId, b.tableId, r);
    // Seated already: the open bill moves with them, so orders and kitchen tickets show the new table.
    const [tab] = await db.select().from(schema.tabs).where(and(eq(schema.tabs.reservationId, r.id), eq(schema.tabs.status, 'open')));
    if (tab && b.tableId !== tab.tableId) {
      if (!b.tableId) throw badRequest('A seated booking needs a table', 'seated');
      const busy = await openTabAt(db, b.tableId);
      if (busy && busy.id !== tab.id) throw conflict('Someone is sitting at that table', 'table_taken');
      await db.update(schema.tabs).set({ tableId: b.tableId }).where(eq(schema.tabs.id, tab.id));
    }
    const [u] = await db.update(schema.reservations).set({ tableId: b.tableId, extraTables: b.tableId ? r.extraTables.filter((t) => t !== b.tableId) : [] }).where(eq(schema.reservations.id, r.id)).returning();
    if (u.tableId !== r.tableId) { await tablesMoved(r, u); walletChanged(passTokens.reservation(r.id)); }
    return u;
  });

  for (const [path, status] of [['cancel', 'cancelled'], ['no-show', 'no_show'], ['complete', 'completed']] as const) {
    app.post<{ Params: PR }>(`/venues/:venueId/reservations/:id/${path}`, async (req) => {
      await venueAccess(req, req.params.venueId, path === 'cancel' ? MANAGERS : DOOR);
      const r = await loadRes(req.params.venueId, req.params.id);
      if (['declined', 'cancelled', 'completed', 'no_show'].includes(r.status)) throw conflict('This booking is already closed');
      const [u] = await db.update(schema.reservations).set({ status }).where(eq(schema.reservations.id, r.id)).returning();
      // Cancelled or no-show: saved wallet passes show as no longer valid.
      if (status !== 'completed') walletChanged(passTokens.reservation(r.id));
      if (status !== 'completed') freedLater(r.venueId, { date: r.date, slotId: r.slotId, seats: r.partySize });
      if (status === 'no_show') {
        const venue = await venueOf(r.venueId), limit = venue.settings.noShows?.blockAfter ?? 0;
        if (limit > 0) await blockRepeatNoShows(venue.id, [r.guestId], limit);
      }
      if (status === 'cancelled') {
        const venue = await venueOf(r.venueId), g = await bookerOf(u);
        await tell(venue, { ...g, guestId: g.id }, M.bookingCancelled(venue, g, u));
        await tellInvitedOff(venue, u);
      }
      return u;
    });
  }

  /* Tonight's floor: every table with its booking and open tab, for the live map. */
  app.get<{ Params: P; Querystring: { date?: string; sitting?: string } }>('/venues/:venueId/tonight', async (req) => {
    await venueAccess(req, req.params.venueId, FLOOR);
    const venue = await venueOf(req.params.venueId);
    const date = req.query.date ?? nightOf(new Date(), venue.timezone);
    const items = await db.select().from(schema.floorItems).where(eq(schema.floorItems.venueId, venue.id));
    const sittings = (await openSlots(venue, date, true)).filter((s) => s.name);
    const now = sittings.find((s) => s.id === req.query.sitting) ?? sittingNow(sittings, date === nightOf(new Date(), venue.timezone) ? new Date() : null, venue.timezone);
    const res = (await db.select().from(schema.reservations)
      .where(and(eq(schema.reservations.venueId, venue.id), eq(schema.reservations.date, date), inArray(schema.reservations.status, [...LIVE]))))
      .filter((r) => !now || !r.sitting || r.slotId === now.id);
    const open = await db.select().from(schema.tabs).where(and(eq(schema.tabs.venueId, venue.id), eq(schema.tabs.status, 'open')));
    const tables = items.filter((i) => i.kind === 'table' || i.kind === 'sofa').map((t) => {
      const booking = res.find((r) => tablesOf(r).includes(t.id)) ?? null;
      const tab = open.find((x) => x.tableId === t.id || (booking && x.reservationId === booking.id)) ?? null;
      // free | booked | waiting (accepted, not paid) | arrived | seated (tab open)
      const state = tab ? 'seated' : !booking ? 'free' : booking.status === 'arrived' ? 'arrived'
        : booking.status === 'confirmed' ? 'booked' : 'waiting';
      return { table: t, state, booking, tabId: tab?.id ?? null };
    });
    const counts = {
      inReview: res.filter((r) => r.status === 'in_review').length,
      expected: res.filter((r) => r.status === 'confirmed').reduce((s, r) => s + r.partySize, 0),
      arrived: res.filter((r) => r.status === 'arrived').reduce((s, r) => s + r.partySize, 0),
    };
    return { date, sitting: now ? { id: now.id, name: now.name } : null, sittings: sittings.map((s) => ({ id: s.id, name: s.name })), tables, counts };
  });

  /* ---------- door check-in: one scan works for booking passes and tickets */
  app.post<{ Params: P }>('/venues/:venueId/checkin', async (req) => {
    await venueAccess(req, req.params.venueId, DOOR);
    const { token, idOk } = parse(z.object({ token: z.string().min(8).max(200), idOk: z.boolean().optional() }), req.body);
    return checkIn(req.params.venueId, token, { idOk });
  });

  /* Give an NFC card or wristband to a ticket. A new one replaces the ticket's old one. */
  app.post<{ Params: P }>('/venues/:venueId/checkin/tag', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId, DOOR);
    const b = parse(z.object({ tag: z.string().max(60), ticketId: z.string().uuid() }), req.body);
    const uid = tagUid(b.tag);
    if (!uid || readDoor(b.tag).via !== 'tag') throw badRequest('That is not an NFC card or wristband', 'not_a_tag');
    const [t] = await db.select({ t: schema.tickets, e: schema.events, status: schema.ticketOrders.status }).from(schema.tickets)
      .innerJoin(schema.events, eq(schema.events.id, schema.tickets.eventId))
      .innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
      .where(and(eq(schema.tickets.id, b.ticketId), eq(schema.events.venueId, req.params.venueId)));
    if (!t || t.status !== 'paid') throw notFound('Ticket not found');
    if (t.e.entry === 'qr') throw badRequest('NFC is off for this event', 'nfc_off');
    if (t.t.checkedInAt) throw conflict('This guest is already in', 'already_in');
    const venue = await venueOf(req.params.venueId);
    await db.transaction(async (tx) => {
      await tx.delete(schema.ticketTags).where(eq(schema.ticketTags.ticketId, t.t.id));
      const [row] = await tx.insert(schema.ticketTags).values({ venueId: venue.id, eventId: t.e.id, ticketId: t.t.id, uid, linkedBy: user.sub }).onConflictDoNothing().returning();
      if (!row) throw conflict('This card or wristband already belongs to another guest', 'tag_taken');
    });
    reply.code(201);
    return { ticketId: t.t.id, name: `${t.t.firstName} ${t.t.lastName}`.trim(), event: t.e.title, tonight: nightOf(t.e.startsAt, venue.timezone) === nightOf(new Date(), venue.timezone) };
  });

  /* Linked to the wrong guest, or lost: it stops working. */
  app.delete<{ Params: P & { ticketId: string } }>('/venues/:venueId/checkin/tag/:ticketId', async (req) => {
    await venueAccess(req, req.params.venueId, DOOR);
    const [gone] = await db.delete(schema.ticketTags).where(and(eq(schema.ticketTags.venueId, req.params.venueId), eq(schema.ticketTags.ticketId, parse(z.string().uuid(), req.params.ticketId)))).returning();
    if (!gone) throw notFound('Nothing is linked to this ticket');
    return { ok: true };
  });
}

export async function checkTable(venueId: string, tableId: string, r: Reservation) {
  const [t] = await db.select().from(schema.floorItems)
    .where(and(eq(schema.floorItems.id, tableId), eq(schema.floorItems.venueId, venueId), inArray(schema.floorItems.kind, ['table', 'sofa'])));
  if (!t || !t.enabled) throw badRequest('That table is not available', 'table_unavailable');
  const [clash] = await db.select({ id: schema.reservations.id }).from(schema.reservations).where(and(
    holdsTable(tableId), eq(schema.reservations.date, r.date), ne(schema.reservations.id, r.id),
    r.sitting && r.slotId ? or(eq(schema.reservations.sitting, ''), eq(schema.reservations.slotId, r.slotId))
      : or(eq(schema.reservations.slotLabel, r.slotLabel), ne(schema.reservations.sitting, '')),
    inArray(schema.reservations.status, [...LIVE]),
  ));
  if (clash) throw conflict('That table is already booked for this time', 'table_taken');
}

/** Who the door is letting in: VIP, how often they came, and their age when we know their birth date. */
export type DoorGuest = { vip: boolean; visits: number; tags: string[]; birthDate: string | null; age: number | null };

export type CheckInResult =
  | ({ ok: true; type: 'booking'; name: string; party: number; arrivedCount: number; table: string | null; minSpend: number; note: string; /** Invited by the booking's host. */ host?: string | null; needsId?: boolean; minAge?: number } & DoorGuest)
  | ({ ok: true; type: 'ticket'; name: string; ticketType: string; event: string; seat: string | null; /** Bought with the tickets: hand them over. */ extras: { id: string; name: string; qty: number; givenAt: Date | null }[]; needsId?: boolean; minAge?: number } & DoorGuest)
  | { ok: false; reason: 'unknown' | 'already_in' | 'event_cancelled' | 'not_confirmed' | 'wrong_night' | 'wrong_venue' | 'transferred' | 'nfc_only' | 'qr_only' | 'phone_tap'; name?: string; at?: Date | null; to?: string }
  /** A card or wristband nobody has yet: the door can give it to a guest of one of these events. */
  | { ok: false; reason: 'tag_unlinked'; events: { id: string; title: string; startsAt: Date }[]; name?: string; at?: Date | null; to?: string };

/** The ticket a tapped card or wristband belongs to tonight, or why there is none. */
async function byTag(venueId: string, uid: string, timezone: string): Promise<{ token: string } | Extract<CheckInResult, { ok: false }>> {
  const tonight = nightOf(new Date(), timezone);
  const linked = await db.select({ qr: schema.tickets.qrToken, first: schema.tickets.firstName, last: schema.tickets.lastName, startsAt: schema.events.startsAt }).from(schema.ticketTags)
    .innerJoin(schema.tickets, eq(schema.tickets.id, schema.ticketTags.ticketId)).innerJoin(schema.events, eq(schema.events.id, schema.ticketTags.eventId))
    .where(and(eq(schema.ticketTags.venueId, venueId), eq(schema.ticketTags.uid, uid)));
  const now = linked.find((l) => nightOf(l.startsAt, timezone) === tonight);
  if (now) return { token: now.qr };
  const events = (await db.select({ id: schema.events.id, title: schema.events.title, startsAt: schema.events.startsAt }).from(schema.events)
    .where(and(eq(schema.events.venueId, venueId), ne(schema.events.entry, 'qr'), inArray(schema.events.status, ['published', 'ended']))).orderBy(schema.events.startsAt))
    .filter((e) => nightOf(e.startsAt, timezone) >= tonight);
  // Already given out for a coming event. An event tonight wins: wristbands get used again.
  const later = linked.find((l) => nightOf(l.startsAt, timezone) > tonight);
  if (later && !events.some((e) => nightOf(e.startsAt, timezone) === tonight)) return { ok: false, reason: 'wrong_night', name: `${later.first} ${later.last}`.trim() };
  return events.length ? { ok: false, reason: 'tag_unlinked', events } : { ok: false, reason: 'unknown' };
}

export const ageOn = (birth: string | null, at = new Date()) => {
  if (!birth) return null;
  const [y, m, d] = birth.split('-').map(Number);
  const a = at.getUTCFullYear() - y - ((at.getUTCMonth() + 1 < m || (at.getUTCMonth() + 1 === m && at.getUTCDate() < d)) ? 1 : 0);
  return a >= 0 && a < 130 ? a : null;
};

async function doorGuest(venueId: string, guestId: string | null, birth: string | null): Promise<DoorGuest> {
  const [row] = guestId ? await db.select({ vg: schema.venueGuests, b: schema.guests.birthDate }).from(schema.venueGuests)
    .innerJoin(schema.guests, eq(schema.guests.id, schema.venueGuests.guestId))
    .where(and(eq(schema.venueGuests.venueId, venueId), eq(schema.venueGuests.guestId, guestId))) : [];
  const birthDate = birth ?? row?.b ?? null;
  return { vip: row?.vg.tags.includes('VIP') ?? false, visits: row?.vg.visits ?? 0, tags: row?.vg.tags ?? [], birthDate, age: ageOn(birthDate) };
}

/** A visit from a ticket scan, at most once a night per guest. */
async function ticketVisit(venueId: string, guestId: string) {
  await ensureVenueGuest(db, venueId, guestId);
  const [vg] = await db.select({ at: schema.venueGuests.lastVisitAt }).from(schema.venueGuests)
    .where(and(eq(schema.venueGuests.venueId, venueId), eq(schema.venueGuests.guestId, guestId)));
  if (vg?.at && Date.now() - vg.at.getTime() < 10 * 3600_000) return;
  await recordSpend(db, venueId, guestId, 0, guestId, 'visit', true);
}

/**
 * Check a pass at the door. When the venue asks for an ID check, the first
 * scan only shows who it is (needsId) and nothing is marked; the door then
 * sends the same token again with idOk once the ID matches.
 */
export async function checkIn(venueId: string, raw: string, opts: { idOk?: boolean; /** Picked from the door list, nothing was scanned. */ byName?: boolean } = {}): Promise<CheckInResult> {
  const venue = await venueOf(venueId);
  const read = opts.byName ? { via: 'qr' as const, token: raw } : readDoor(raw);
  if (read.via === 'phone') return { ok: false, reason: 'phone_tap' };
  if (read.via === 'bad') return { ok: false, reason: 'unknown' };
  let token: string;
  if (read.via === 'tag') {
    const found = await byTag(venueId, read.uid, venue.timezone);
    if (!('token' in found)) return found;
    token = found.token;
  } else token = read.token;
  const tonight = nightOf(new Date(), venue.timezone);
  const door = venue.settings.door;
  const askId = Boolean(door?.idCheck) && !opts.idOk;
  const minAge = door?.minAge ?? 0;

  const [rg] = await db.select({ p: schema.reservationGuests, r: schema.reservations }).from(schema.reservationGuests)
    .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationGuests.reservationId))
    .where(eq(schema.reservationGuests.qrToken, token));
  if (rg) {
    const { p, r } = rg;
    if (r.venueId !== venueId) return { ok: false, reason: 'wrong_venue', name: p.name };
    if (r.date !== tonight) return { ok: false, reason: 'wrong_night', name: p.name };
    if (!['confirmed', 'arrived'].includes(r.status) || (p.rsvp && p.rsvp !== 'yes')) return { ok: false, reason: 'not_confirmed', name: p.name };
    if (p.checkedInAt) return { ok: false, reason: 'already_in', name: p.name, at: p.checkedInAt };
    const who = await doorGuest(venueId, p.guestId ?? (p.isBooker ? r.guestId : null), null);
    let table: string | null = null;
    const at = seatOf(p, r);
    if (at) table = (await db.select({ label: schema.floorItems.label }).from(schema.floorItems).where(eq(schema.floorItems.id, at)))[0]?.label ?? null;
    const count = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(schema.reservationGuests)
      .where(and(eq(schema.reservationGuests.reservationId, r.id), sql`${schema.reservationGuests.checkedInAt} is not null`)))[0].n;
    const base = { ok: true as const, type: 'booking' as const, name: p.name, party: r.partySize, table, minSpend: r.minSpend, note: r.guestNote, ...(p.rsvp ? { host: r.hosting?.title ?? null } : {}), ...who };
    if (askId) return { ...base, arrivedCount: await count(), needsId: true, minAge };
    const [mark] = await db.update(schema.reservationGuests).set({ checkedInAt: new Date() })
      .where(and(eq(schema.reservationGuests.id, p.id), sql`${schema.reservationGuests.checkedInAt} is null`)).returning();
    if (!mark) return { ok: false, reason: 'already_in', name: p.name, at: p.checkedInAt };
    if (r.status === 'confirmed') {
      await db.update(schema.reservations).set({ status: 'arrived', arrivedAt: new Date() }).where(eq(schema.reservations.id, r.id));
      await recordSpend(db, venueId, r.guestId, 0, r.id, 'visit', true);
    }
    return { ...base, arrivedCount: await count() };
  }

  const ticketBy = async (tok: string) => (await db.select({ t: schema.tickets, o: schema.ticketOrders, e: schema.events, z: schema.eventZones, seat: schema.eventSeats.label }).from(schema.tickets)
    .innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
    .innerJoin(schema.events, eq(schema.events.id, schema.tickets.eventId))
    .innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId))
    .leftJoin(schema.eventSeats, eq(schema.eventSeats.id, schema.tickets.seatId))
    .where(eq(schema.tickets.qrToken, tok)))[0];
  const t = await ticketBy(token);
  if (t) {
    const name = `${t.t.firstName} ${t.t.lastName}`.trim();
    if (t.e.venueId !== venueId) return { ok: false, reason: 'wrong_venue', name };
    if (t.e.status === 'cancelled') return { ok: false, reason: 'event_cancelled', name };
    if (t.o.status !== 'paid') return { ok: false, reason: 'not_confirmed', name };
    if (nightOf(t.e.startsAt, venue.timezone) !== tonight) return { ok: false, reason: 'wrong_night', name };
    if (t.t.checkedInAt) return { ok: false, reason: 'already_in', name, at: t.t.checkedInAt };
    if (!opts.byName && t.e.entry === 'nfc' && read.via === 'qr') return { ok: false, reason: 'nfc_only', name };
    if (t.e.entry === 'qr' && read.via !== 'qr') return { ok: false, reason: 'qr_only', name };
    // The holder's own profile when the ticket carries their phone, else the buyer's.
    const holder = t.t.phone ? (await db.select({ id: schema.guests.id }).from(schema.guests).where(eq(schema.guests.phone, t.t.phone)))[0]?.id ?? null : t.o.guestId;
    const who = await doorGuest(venueId, holder, t.t.birthDate);
    const base = { ok: true as const, type: 'ticket' as const, name, ticketType: t.z.name, event: t.e.title, seat: t.seat ? placeOf(t.z.kind, '', t.seat) : null, extras: t.o.kind === 'sale' ? (await orderAddons(db, t.o.id)).map(({ id, name, qty, givenAt }) => ({ id, name, qty, givenAt })) : [], ...who };
    if (askId) return { ...base, needsId: true, minAge };
    const [mark] = await db.update(schema.tickets).set({ checkedInAt: new Date() })
      .where(and(eq(schema.tickets.id, t.t.id), sql`${schema.tickets.checkedInAt} is null`)).returning();
    if (!mark) return { ok: false, reason: 'already_in', name, at: t.t.checkedInAt };
    if (holder) await ticketVisit(venueId, holder);
    return base;
  }

  // An old QR of a ticket that was sent to someone else.
  const [moved] = await db.select({ x: schema.ticketTransfers, to: schema.tickets }).from(schema.ticketTransfers)
    .innerJoin(schema.tickets, eq(schema.tickets.id, schema.ticketTransfers.ticketId)).where(eq(schema.ticketTransfers.oldToken, token));
  if (moved) return { ok: false, reason: 'transferred', name: moved.x.fromName, to: `${moved.to.firstName} ${moved.to.lastName}`.trim() };
  return { ok: false, reason: 'unknown' };
}
