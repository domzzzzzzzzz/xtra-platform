/**
 * "Finish your order": a guest typed their details, reached the payment page and
 * did not pay. Once their seats are free again they get one message per event with
 * a link back. Off per event until switched on, and only for guests who agreed to
 * offers (WhatsApp or email, each on its own). Never late at night.
 */
import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { notifyGuest } from '../integrations/notify.js';
import { finishOrder } from './guest-messages.js';
import { availability } from './ticketing-service.js';
import { waOn } from './waitlist.js';

/** How long after their seats were let go, and how old an order may be. */
const WAIT_MIN = 30, MAX_HOURS = 24;

const hourIn = (d: Date, tz: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(d));

export async function runUnfinished(now = new Date()) {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  const rows = await db.select({ o: schema.ticketOrders, e: schema.events, v: schema.venues, g: schema.guests, promoter: schema.promoters.code }).from(schema.ticketOrders)
    .innerJoin(schema.events, eq(schema.events.id, schema.ticketOrders.eventId))
    .innerJoin(schema.venues, eq(schema.venues.id, schema.ticketOrders.venueId))
    .innerJoin(schema.guests, eq(schema.guests.id, schema.ticketOrders.guestId))
    .leftJoin(schema.promoters, eq(schema.promoters.id, schema.ticketOrders.promoterId))
    .leftJoin(schema.venueGuests, and(eq(schema.venueGuests.venueId, schema.ticketOrders.venueId), eq(schema.venueGuests.guestId, schema.ticketOrders.guestId)))
    .where(and(eq(schema.ticketOrders.status, 'expired'), eq(schema.ticketOrders.kind, 'sale'), isNotNull(schema.ticketOrders.buyerPhone),
      lt(schema.ticketOrders.holdExpiresAt, ago(WAIT_MIN)), gt(schema.ticketOrders.holdExpiresAt, ago(MAX_HOURS * 60)),
      eq(schema.events.finishReminder, true), eq(schema.events.status, 'published'), eq(schema.events.approval, false), eq(schema.events.inviteOnly, false),
      gt(schema.events.startsAt, new Date(now.getTime() + 3600_000)), eq(schema.venues.active, true),
      or(eq(schema.guests.whatsappOptIn, true), eq(schema.guests.emailOptIn, true)), or(isNull(schema.venueGuests.blocked), eq(schema.venueGuests.blocked, false))))
    .orderBy(sql`${schema.ticketOrders.createdAt} desc`);
  const useWa = waOn('xtra2_ticket_finish') || waOn('xtra_ticket_finish');
  const seen = new Set<string>(), left = new Map<string, number>();
  let sent = 0;
  for (const { o, e, v, g, promoter } of rows) {
    const kind = `auto:finish:${e.id}:${g.id}`;
    if (seen.has(kind)) continue;
    seen.add(kind);
    const hour = hourIn(now, v.timezone);
    if (hour < 10 || hour >= 23 || !v.features.includes('ticketing')) continue;
    const phone = useWa && g.whatsappOptIn ? o.buyerPhone : null, email = g.emailOptIn ? o.buyerEmail : null;
    if (!phone && !email) continue;
    const [told] = await db.select({ id: schema.messages.id }).from(schema.messages).where(eq(schema.messages.kind, kind)).limit(1);
    if (told) continue;
    // They came back by themselves, or are paying right now.
    const [back] = await db.select({ id: schema.ticketOrders.id }).from(schema.ticketOrders)
      .where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.buyerPhone, o.buyerPhone!), inArray(schema.ticketOrders.status, ['held', 'paid', 'refunded']))).limit(1);
    if (back) continue;
    if (!left.has(e.id)) left.set(e.id, (await availability(db, e.id)).zones.reduce((s, z) => s + z.left, 0));
    if (!left.get(e.id)) continue;
    const when = e.startsAt.toLocaleString('en-GB', { timeZone: v.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
    await notifyGuest({ channel: phone && email ? 'both' : phone ? 'whatsapp' : 'email', phone, email, venueId: v.id, guestId: g.id,
      ...finishOrder(v, g, { event: e.title, when, path: `e/${e.id}${promoter ? `?ref=${encodeURIComponent(promoter)}` : ''}`, art: { id: e.id, poster: e.posterUrl } }), kind });
    sent++;
  }
  return sent;
}
