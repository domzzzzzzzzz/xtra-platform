/**
 * Deposits with a deadline. An accepted booking holds its table until the
 * guest pays or the time runs out; then it is cancelled, the guest is told and
 * the table is free again. Each venue sets the time in Settings.
 */
import { and, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { nightOf } from '../lib/dates.js';
import { notifyGuest } from '../integrations/notify.js';
import * as M from './guest-messages.js';
import { passTokens, walletChanged } from './passes.js';
import { tablesOf } from './booking-tables.js';
import { bookingStart } from './reminders.js';
import { checkTable, LIVE, sendConfirmed, venueOf } from './reservations.js';
import { freedLater } from './table-waitlist.js';

type Venue = typeof schema.venues.$inferSelect;
type Reservation = typeof schema.reservations.$inferSelect;

/** Hours a guest has to pay when the venue didn't choose. */
export const DEPOSIT_HOURS = 12;
const MIN = 60_000;
/** Someone who opened the payment page just before the deadline gets this long to finish. */
const PAYING = 15 * MIN;

/**
 * When the deposit has to be in: the venue's hours from now, but an hour before
 * the booking at the latest, so the table can still go to someone else. Always
 * at least 30 minutes. Null = the venue waits for as long as it takes.
 */
export function depositDeadline(venue: Pick<Venue, 'settings' | 'timezone'>, r: Pick<Reservation, 'date' | 'slotLabel'>, now = new Date()) {
  const hours = venue.settings.depositHours ?? DEPOSIT_HOURS;
  if (!hours) return null;
  const latest = +bookingStart(r.date, r.slotLabel, venue.timezone) - 60 * MIN;
  return new Date(Math.max(Math.min(+now + hours * 60 * MIN, latest), +now + 30 * MIN));
}

const tellCancelled = async (venue: Venue, r: Reservation, unpaid: boolean) => {
  const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, r.guestId));
  await notifyGuest({ channel: 'both', phone: g.phone, email: g.email, venueId: venue.id, guestId: g.id, ...M.bookingCancelled(venue, g, r, { unpaid }) });
};

/** Every minute: cancel accepted bookings whose deposit time ran out. Returns how many. */
export async function expireDeposits(now = new Date()) {
  const due = await db.select({ id: schema.reservations.id }).from(schema.reservations)
    .where(and(eq(schema.reservations.status, 'accepted'), isNull(schema.reservations.depositPaidAt), lte(schema.reservations.depositDueAt, now)));
  let n = 0;
  for (const { id } of due) {
    const [paying] = await db.select({ id: schema.payments.id }).from(schema.payments).where(and(eq(schema.payments.purpose, 'deposit'), eq(schema.payments.refId, id),
      eq(schema.payments.status, 'pending'), gt(schema.payments.createdAt, new Date(+now - PAYING)))).limit(1);
    if (paying) continue;
    // Checked again in the update: they may have paid, or staff may have given more time, since the list was read.
    const [r] = await db.update(schema.reservations).set({ status: 'cancelled', depositExpiredAt: now })
      .where(and(eq(schema.reservations.id, id), eq(schema.reservations.status, 'accepted'), isNull(schema.reservations.depositPaidAt), lte(schema.reservations.depositDueAt, now))).returning();
    if (!r) continue;
    n++;
    freedLater(r.venueId, { date: r.date, slotId: r.slotId, seats: r.partySize });
    walletChanged(passTokens.reservation(r.id));
    // One failed message must not keep the next tables held.
    await tellCancelled(await venueOf(r.venueId), r, true).catch((e) => console.error('[deposits]', (e as Error).message));
  }
  return n;
}

/** Is the place this booking had still free? */
async function stillFree(venue: Venue, r: Reservation) {
  if (r.date < nightOf(new Date(), venue.timezone)) return false;
  for (const t of tablesOf(r)) if (!(await checkTable(venue.id, t, r).then(() => true, () => false))) return false;
  if (!r.slotId) return true;
  const [slot] = await db.select().from(schema.timeSlots).where(eq(schema.timeSlots.id, r.slotId));
  if (!slot) return true;
  const [{ n, seats }] = await db.select({ n: sql<number>`count(*)::int`, seats: sql<number>`coalesce(sum(${schema.reservations.partySize}),0)::int` }).from(schema.reservations)
    .where(and(eq(schema.reservations.slotId, slot.id), eq(schema.reservations.date, r.date), inArray(schema.reservations.status, [...LIVE])));
  return !(slot.maxBookings > 0 && n >= slot.maxBookings) && !(slot.capacity > 0 && seats + r.partySize > slot.capacity);
}

/**
 * Money that arrived after the booking was closed. If only the deadline closed
 * it and the place is still free, the guest gets it back. Otherwise the payment
 * is written on the booking, so staff see a refund is due, and the guest is told.
 */
export async function lateDeposit(reservationId: string) {
  const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, reservationId));
  if (!r || !['cancelled', 'declined'].includes(r.status) || r.depositPaidAt) return;
  const venue = await venueOf(r.venueId);
  const back = r.status === 'cancelled' && r.depositExpiredAt && await stillFree(venue, r);
  const [u] = await db.update(schema.reservations).set({ depositPaidAt: new Date(), ...(back ? { status: 'confirmed' as const, depositExpiredAt: null } : {}) })
    .where(and(eq(schema.reservations.id, r.id), eq(schema.reservations.status, r.status), isNull(schema.reservations.depositPaidAt))).returning();
  if (!u) return;
  walletChanged(passTokens.reservation(u.id));
  if (back) await sendConfirmed(u, venue);
  else await tellCancelled(venue, u, false);
}

export function startDepositSweeper() {
  const t = setInterval(() => { expireDeposits().catch((e) => console.error('[deposits]', e.message)); }, MIN);
  t.unref();
  return t;
}
