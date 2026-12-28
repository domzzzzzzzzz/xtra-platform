/**
 * "See you at the event": everyone with a ticket gets one reminder with the time,
 * the place and their ticket, some hours before the start. Off per event until
 * switched on. If the event moves, they are reminded again for the new time.
 */
import { and, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { notifyGuest, send } from '../integrations/notify.js';
import { eventReminder, qrWa, ticketsWa, ticketWa } from './guest-messages.js';
import { placeOf, reachOf, ticketRows, type Reach, type TicketRow } from './ticketing-service.js';
import { waOn } from './waitlist.js';

type Order = typeof schema.ticketOrders.$inferSelect;
type Ev = typeof schema.events.$inferSelect;
type Venue = typeof schema.venues.$inferSelect;

const hourIn = (d: Date, tz: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(d));
const nameOf = (x: TicketRow) => `${x.t.firstName} ${x.t.lastName}`.trim() || 'Guest';
const typeOf = (x: TicketRow) => placeOf(x.kind, x.zone, x.seat);

async function remind(o: Order, e: Ev, v: Venue, p: Reach) {
  const when = e.startsAt.toLocaleString('en-GB', { timeZone: v.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const art = { id: e.id, poster: e.posterUrl };
  const n = p.tickets.length, guestId = p.buyer ? o.guestId ?? undefined : undefined, ref = `event:${e.id}`;
  const msg = eventReminder(v, { firstName: p.firstName }, { event: e.title, when, where: v.settings.where?.trim() || v.address?.trim() || v.name,
    path: n === 1 ? `t/${p.tickets[0].t.linkToken}` : `o/${o.code}`, tickets: p.tickets.map((x) => ({ name: nameOf(x), type: typeOf(x), link: x.t.linkToken })), art });
  const own = waOn(msg.wa!.name);
  await notifyGuest({ channel: own ? 'both' : 'email', phone: p.phone, email: p.email, venueId: v.id, guestId, ref, ...msg });
  if (!p.phone) return;
  // Events that send the QR in the chat send it again, so it is the last thing in the conversation.
  const qr = e.entry !== 'nfc' && e.qrDelivery !== 'link' && (waOn('xtra2_ticket_picture') || waOn('xtra_ticket_qr'));
  if (qr) {
    for (const x of p.tickets.slice(0, 10)) {
      const qrUrl = `${config.publicAppUrl}/api/public/qr/${x.t.linkToken}.${e.ticketDesign ? 'jpg' : 'png'}`;
      await send({ channel: 'whatsapp', to: p.phone, kind: 'event_reminder', venueId: v.id, guestId, ref, body: `QR code for ${nameOf(x)}, ${e.title}, ${when} (${typeOf(x)}): ${qrUrl}`,
        whatsappTemplate: qrWa({ firstName: x.t.plusOne && nameOf(x).startsWith('Guest of ') ? '' : nameOf(x), qrUrl, event: e.title, when, type: typeOf(x) }) });
    }
  } else if (!own && !p.email) {
    // Until Meta approves the reminder, a guest we can only reach on WhatsApp gets the ticket message again.
    await send({ channel: 'whatsapp', to: p.phone, kind: 'event_reminder', venueId: v.id, guestId, ref, body: msg.body,
      whatsappTemplate: n === 1 ? ticketWa(v, { firstName: p.firstName, link: p.tickets[0].t.linkToken, type: typeOf(p.tickets[0]) }, e.title, when, art)
        : ticketsWa(v, { firstName: p.firstName, code: o.code, count: n }, e.title, when, art) });
  }
}

let busy = false;
/** Every few minutes. Returns how many orders were reminded. */
export async function runEventReminders(now = new Date()) {
  if (busy) return 0;
  busy = true;
  try {
    const events = await db.select({ e: schema.events, v: schema.venues }).from(schema.events).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
      .where(and(isNotNull(schema.events.remindHours), inArray(schema.events.status, ['published', 'draft']), eq(schema.venues.active, true), gt(schema.events.startsAt, now),
        sql`${schema.events.startsAt} <= ${now.toISOString()}::timestamptz + make_interval(hours => ${schema.events.remindHours})`));
    let sent = 0;
    for (const { e, v } of events) {
      // Not in the night, unless the event itself is that early.
      if (!v.features.includes('ticketing') || (hourIn(now, v.timezone) < 10 && e.startsAt.getTime() - now.getTime() > 4 * 3600_000)) continue;
      const due = new Date(e.startsAt.getTime() - e.remindHours! * 3600_000);
      const o = schema.ticketOrders;
      const waiting = and(eq(o.eventId, e.id), eq(o.status, 'paid'), or(isNull(o.remindedFor), ne(o.remindedFor, e.startsAt)), sql`${o.rsvp} is distinct from 'pending'`,
        // Whoever got their ticket after the reminder was due has just had it with the same details.
        lt(sql`coalesce(${o.rsvpDoneAt}, ${o.paidAt})`, due.toISOString()));
      const ids = await db.select({ id: o.id }).from(o).where(waiting);
      for (const { id } of ids) {
        // Checked again for each one: a long list takes minutes, and an order can be refunded or the event cancelled meanwhile.
        const [mine] = await db.update(o).set({ remindedFor: e.startsAt })
          .where(and(eq(o.id, id), waiting, sql`exists (select 1 from ${schema.events} ev where ev.id = ${e.id} and ev.status <> 'cancelled' and ev.starts_at = ${e.startsAt.toISOString()}::timestamptz)`)).returning();
        if (!mine) continue;
        const rows = (await ticketRows(id)).filter((r) => !r.t.checkedInAt);
        const [g] = mine.guestId ? await db.select({ name: schema.guests.firstName }).from(schema.guests).where(eq(schema.guests.id, mine.guestId)) : [];
        for (const p of reachOf(mine, rows, g?.name)) if (p.tickets.length) await remind(mine, e, v, p).catch((err) => console.error('event reminder failed', err));
        sent++;
      }
    }
    return sent;
  } finally { busy = false; }
}
