/**
 * Who may open a ticket or a booking pass.
 *
 * A pass belongs to one phone number: the ticket's holder (else the buyer),
 * or the booking guest (else the booker). Links in WhatsApp and email carry a
 * link token, not the QR, and the page shows the QR only after the guest
 * signs in with a WhatsApp code on that number. Forwarding the link gives
 * nothing away; the only way to hand a ticket on is a transfer.
 *
 * Passes with no phone at all (staff invitations sent by email only) still
 * open by link, as before.
 */
import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { eq, or } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { normalizePhone } from '../lib/codes.js';
import { config } from '../config.js';

export type PassRef = { kind: 'ticket' | 'booking'; id: string; qrToken: string; linkToken: string; owner: string | null };

const phone = (p: string | null | undefined) => (p ? normalizePhone(p) : null);

/** A pass by its link token or its QR token (old links carried the QR). */
export async function findPass(token: string): Promise<PassRef | null> {
  const [t] = await db.select({ id: schema.tickets.id, qr: schema.tickets.qrToken, link: schema.tickets.linkToken, phone: schema.tickets.phone, buyer: schema.ticketOrders.buyerPhone })
    .from(schema.tickets).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.id, schema.tickets.orderId))
    .where(or(eq(schema.tickets.linkToken, token), eq(schema.tickets.qrToken, token)));
  if (t) return { kind: 'ticket', id: t.id, qrToken: t.qr, linkToken: t.link, owner: phone(t.phone ?? t.buyer) };
  const [b] = await db.select({ id: schema.reservationGuests.id, qr: schema.reservationGuests.qrToken, link: schema.reservationGuests.linkToken, phone: schema.reservationGuests.phone, booker: schema.guests.phone })
    .from(schema.reservationGuests).innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationGuests.reservationId))
    .leftJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
    .where(or(eq(schema.reservationGuests.linkToken, token), eq(schema.reservationGuests.qrToken, token)));
  if (b) return { kind: 'booking', id: b.id, qrToken: b.qr, linkToken: b.link, owner: phone(b.phone ?? b.booker) };
  return null;
}

/** The signed-in guest's phone, or null (no sign in, a staff token, an expired one). */
export async function viewerPhone(req: FastifyRequest): Promise<string | null> {
  if (!req.headers.authorization) return null;
  try {
    await req.jwtVerify();
  } catch {
    return null;
  }
  const u = req.user as { kind?: string; sub?: string };
  if (u.kind !== 'guest' || !u.sub) return null;
  const [g] = await db.select({ phone: schema.guests.phone }).from(schema.guests).where(eq(schema.guests.id, u.sub));
  return phone(g?.phone);
}

export const samePhone = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && normalizePhone(a) === normalizePhone(b));

/** "+2010 ••• 345": enough to know which number to use, not enough to call it. */
export const maskPhone = (p: string) => `${p.slice(0, 5)} ••• ${p.slice(-3)}`;

/** May this person see the QR? */
export const mayOpen = (ref: PassRef, viewer: string | null) => !ref.owner || samePhone(ref.owner, viewer);

/**
 * Wallet downloads are opened by the browser without the sign in, so the
 * pass page hands out links with a key that works for one hour.
 */
export function walletKey(link: string, ttlMs = 3600_000) {
  const exp = Math.floor((Date.now() + ttlMs) / 1000).toString(36);
  return `${exp}.${sign(link, exp)}`;
}

export function walletKeyOk(link: string, key: string | undefined) {
  const [exp, mac] = (key ?? '').split('.');
  if (!exp || !mac || parseInt(exp, 36) * 1000 < Date.now()) return false;
  const want = Buffer.from(sign(link, exp));
  const got = Buffer.from(mac);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

const sign = (link: string, exp: string) => crypto.createHmac('sha256', config.jwtSecret).update(`wallet:${link}:${exp}`).digest('base64url').slice(0, 24);
