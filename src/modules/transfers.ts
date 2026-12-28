/**
 * Official ticket transfer: the only way to give a ticket to someone else.
 *
 * The holder proves the ticket is theirs by being signed in on the ticket's
 * number (the ticket page needs that anyway), or with a WhatsApp code sent to
 * the phone on the ticket (or the buyer's phone), then types the friend's name
 * and number. The ticket moves to the friend's name with a brand new QR, the
 * old QR stops working at the door, and the friend gets the ticket by
 * WhatsApp and email. A ticket can be sent once, before the event starts,
 * and only if the event allows it. Nothing is paid through XTRA, so there is
 * no resale price, and screenshots of the old QR are worthless.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { MANAGERS, parse, venueAccess } from '../lib/http.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { normalizePhone, otpCode, qrToken, sha256 } from '../lib/codes.js';
import { notifyGuest, send } from '../integrations/notify.js';
import { ticketReceived, ticketSent } from './guest-messages.js';
import { ensureVenueGuest, upsertGuest } from './guests-service.js';
import { walletChanged } from './passes.js';
import { clientIp, limit } from '../lib/rate.js';
import { maskPhone as mask, samePhone, viewerPhone } from './pass-access.js';

/** How many times one ticket can change hands. */
export const MAX_TRANSFERS = 1;

async function ticketByToken(token: string) {
  const [row] = await db.select({ t: schema.tickets, o: schema.ticketOrders, e: schema.events, z: schema.eventZones, v: schema.venues }).from(schema.tickets)
    .innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
    .innerJoin(schema.events, eq(schema.events.id, schema.tickets.eventId))
    .innerJoin(schema.eventZones, eq(schema.eventZones.id, schema.tickets.zoneId))
    .innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .where(or(eq(schema.tickets.linkToken, token), eq(schema.tickets.qrToken, token)));
  return row ?? null;
}
type Row = NonNullable<Awaited<ReturnType<typeof ticketByToken>>>;

/** Whose phone proves the ticket is theirs: the holder's, else the buyer's. */
const ownerPhone = (r: Row) => r.t.phone ?? r.o.buyerPhone ?? null;

/** Why this ticket cannot be sent, or null when it can. */
export function cannotTransfer(r: Row, staff = false): string | null {
  if (r.o.status !== 'paid') return 'This ticket is not valid';
  if (r.o.kind === 'invite' && !staff) return 'Invitations are personal and cannot be sent on';
  if (!r.e.allowTransfer && !staff) return `${r.v.name} does not allow sending tickets for this event`;
  if (r.e.status === 'cancelled') return 'This event was cancelled';
  if (r.t.checkedInAt) return 'This ticket was already used at the door';
  if (r.e.startsAt.getTime() < Date.now()) return 'The event has started, tickets can no longer be sent';
  if (r.t.transfers >= MAX_TRANSFERS && !staff) return 'This ticket was already sent once and cannot be sent again';
  if (!staff && !ownerPhone(r)) return 'This ticket has no phone number to confirm it is yours. Ask the venue.';
  return null;
}

const whenOf = (r: Row) => r.e.startsAt.toLocaleString('en-GB', { timeZone: r.v.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const splitName = (n: string) => { const [first, ...rest] = n.trim().split(/\s+/); return { firstName: first, lastName: rest.join(' ') }; };

const friend = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().min(8).max(20),
  email: z.string().email().optional(),
});

/** Move the ticket: new name, new QR, old QR dead. Returns the new token. */
async function moveTicket(r: Row, to: z.infer<typeof friend>, by: { kind: 'guest' | 'staff'; staffId?: string }) {
  const phone = normalizePhone(to.phone);
  if (ownerPhone(r) && normalizePhone(ownerPhone(r)!) === phone) throw badRequest('That is the same number the ticket is on', 'same_person');
  const fresh = qrToken(), names = splitName(to.name), fromName = `${r.t.firstName} ${r.t.lastName}`.trim() || 'Guest';
  await db.transaction(async (tx) => {
    const [u] = await tx.update(schema.tickets).set({
      ...names, phone, email: to.email ?? null, birthDate: null, gender: null, qrToken: fresh, transfers: sql`${schema.tickets.transfers} + 1`,
    }).where(and(eq(schema.tickets.id, r.t.id), eq(schema.tickets.qrToken, r.t.qrToken), isNull(schema.tickets.checkedInAt))).returning();
    if (!u) throw conflict('This ticket just changed. Open it again.', 'ticket_changed');
    // The card or wristband stays with the person who sent the ticket: it stops working too.
    await tx.delete(schema.ticketTags).where(eq(schema.ticketTags.ticketId, r.t.id));
    await tx.insert(schema.ticketTransfers).values({
      venueId: r.v.id, ticketId: r.t.id, fromName, fromPhone: ownerPhone(r), toName: to.name, toPhone: phone, toEmail: to.email ?? null,
      oldToken: r.t.qrToken, by: by.kind, staffId: by.staffId ?? null,
    });
    const g = await upsertGuest(tx, { phone, ...names, email: to.email });
    await ensureVenueGuest(tx, r.v.id, g.id);
  });
  const when = whenOf(r);
  await notifyGuest({ channel: 'both', phone, email: to.email, venueId: r.v.id,
    ...ticketReceived(r.v, { to: names.firstName, from: r.t.firstName || fromName, event: r.e.title, when, type: r.z.name, link: r.t.linkToken, art: { id: r.e.id, poster: r.e.posterUrl } }) });
  const oldEmail = r.t.email ?? r.o.buyerEmail;
  if (oldEmail) await notifyGuest({ channel: 'email', email: oldEmail, venueId: r.v.id, ...ticketSent(r.v, { from: r.t.firstName || 'there', to: to.name, event: r.e.title, when }) });
  // A saved wallet pass of the old QR now shows as void.
  walletChanged([r.t.qrToken]);
  return fresh;
}

export default async function transfers(app: FastifyInstance) {
  /* Can this ticket be sent, and to which phone does the code go. */
  app.get<{ Params: { token: string } }>('/public/tickets/:token/transfer', async (req) => {
    const r = await ticketByToken(req.params.token);
    if (!r) throw notFound('Ticket not found');
    const why = cannotTransfer(r), phone = ownerPhone(r);
    // Signed in on the ticket's number: no second code needed.
    const signedIn = samePhone(phone, await viewerPhone(req));
    return { allowed: !why, reason: why, codeTo: phone ? mask(normalizePhone(phone)) : null, signedIn };
  });

  /* Step 1: a WhatsApp code to the phone on the ticket. */
  app.post<{ Params: { token: string } }>('/public/tickets/:token/transfer/code', async (req) => {
    const r = await ticketByToken(req.params.token);
    if (!r) throw notFound('Ticket not found');
    const why = cannotTransfer(r);
    if (why) throw conflict(why, 'cannot_transfer');
    const phone = normalizePhone(ownerPhone(r)!);
    limit(`otp:${clientIp(req)}`, 60, 10 * 60_000);
    const [recent] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.guestOtps)
      .where(and(eq(schema.guestOtps.phone, phone), gt(schema.guestOtps.createdAt, new Date(Date.now() - 10 * 60_000))));
    if (recent.n >= 5) throw new AppError(429, 'too_many', 'Too many codes. Try again in a few minutes.');
    const code = otpCode();
    await db.insert(schema.guestOtps).values({ phone, codeHash: sha256(`${phone}:${code}`), expiresAt: new Date(Date.now() + 10 * 60_000) });
    await send({ channel: 'whatsapp', to: phone, kind: 'otp', venueId: r.v.id, body: `Your XTRA code is ${code}. It expires in 10 minutes.`,
      whatsappTemplate: { name: 'xtra_login_code', params: [code], button: code } });
    const testMode = process.env.NODE_ENV === 'test' || !config.whatsapp.token;
    return { sent: true, to: mask(phone), ...(testMode ? { code, testMode: true } : {}) };
  });

  /* Step 2: the code and the friend's details. The ticket is theirs now. */
  app.post<{ Params: { token: string } }>('/public/tickets/:token/transfer', async (req) => {
    const b = parse(friend.extend({ code: z.string().length(6).optional() }), req.body);
    const r = await ticketByToken(req.params.token);
    if (!r) throw notFound('Ticket not found');
    const why = cannotTransfer(r);
    if (why) throw conflict(why, 'cannot_transfer');
    const phone = normalizePhone(ownerPhone(r)!);
    if (samePhone(phone, await viewerPhone(req))) {
      await moveTicket(r, b, { kind: 'guest' });
      return { sent: true, to: b.name };
    }
    if (!b.code) throw new AppError(400, 'bad_code', 'Log in with the number on this ticket first.');
    const [otp] = await db.select().from(schema.guestOtps)
      .where(and(eq(schema.guestOtps.phone, phone), isNull(schema.guestOtps.usedAt), gt(schema.guestOtps.expiresAt, new Date())))
      .orderBy(desc(schema.guestOtps.createdAt)).limit(1);
    if (!otp || otp.attempts >= 5) throw new AppError(400, 'bad_code', 'Code expired. Ask for a new one.');
    if (otp.codeHash !== sha256(`${phone}:${b.code}`)) {
      await db.update(schema.guestOtps).set({ attempts: otp.attempts + 1 }).where(eq(schema.guestOtps.id, otp.id));
      throw new AppError(400, 'bad_code', 'Wrong code');
    }
    await db.update(schema.guestOtps).set({ usedAt: new Date() }).where(eq(schema.guestOtps.id, otp.id));
    await moveTicket(r, b, { kind: 'guest' });
    return { sent: true, to: b.name };
  });

  /* Staff change the name on a ticket at the venue (box office, a guest who called). */
  app.post<{ Params: { venueId: string; eventId: string; ticketId: string } }>('/venues/:venueId/events/:eventId/tickets/:ticketId/transfer', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(friend, req.body);
    const [t] = await db.select({ qr: schema.tickets.qrToken }).from(schema.tickets)
      .where(and(eq(schema.tickets.id, parse(z.string().uuid(), req.params.ticketId)), eq(schema.tickets.eventId, parse(z.string().uuid(), req.params.eventId))));
    const r = t ? await ticketByToken(t.qr) : null;
    if (!r || r.v.id !== req.params.venueId) throw notFound('Ticket not found');
    const why = cannotTransfer(r, true);
    if (why) throw conflict(why, 'cannot_transfer');
    await moveTicket(r, b, { kind: 'staff', staffId: user.sub });
    return { sent: true, to: b.name };
  });

  /* Every transfer of an event, newest first. */
  app.get<{ Params: { venueId: string; eventId: string } }>('/venues/:venueId/events/:eventId/transfers', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    return db.select({ id: schema.ticketTransfers.id, from: schema.ticketTransfers.fromName, to: schema.ticketTransfers.toName, toPhone: schema.ticketTransfers.toPhone, by: schema.ticketTransfers.by, at: schema.ticketTransfers.createdAt, ticketId: schema.ticketTransfers.ticketId })
      .from(schema.ticketTransfers).innerJoin(schema.tickets, eq(schema.tickets.id, schema.ticketTransfers.ticketId))
      .where(and(eq(schema.ticketTransfers.venueId, req.params.venueId), eq(schema.tickets.eventId, req.params.eventId))).orderBy(desc(schema.ticketTransfers.createdAt));
  });
}
