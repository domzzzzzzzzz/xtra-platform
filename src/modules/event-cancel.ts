/**
 * Cancel an event in one action. The event closes at once: nothing more is sold
 * and its QR codes stop working. Then every paid order is handled one by one:
 * the money goes back the way it came, and its guests get one message.
 *
 * Each order is claimed before it is touched, so a restart carries on where it
 * stopped and nobody is refunded or told twice. A refund that does not go
 * through is never tried again by itself: staff see why and press Try again.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { egp, MANAGERS, parse, venueAccess } from '../lib/http.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { notifyGuest } from '../integrations/notify.js';
import { eventCancelled } from './guest-messages.js';
import { passTokens, walletChanged } from './passes.js';
import { REFUND_STALE_MS, refundOrder } from './refunds.js';
import { reachOf, ticketRows } from './ticketing-service.js';

type Order = typeof schema.ticketOrders.$inferSelect;
type Ev = typeof schema.events.$inferSelect;
type Venue = typeof schema.venues.$inferSelect;

/** Orders handled at the same time. Low, so Paymob, WhatsApp and the mail server are never flooded. */
const AT_ONCE = 3;

const load = async (venueId: string, eventId: string) => {
  const [row] = await db.select({ e: schema.events, v: schema.venues }).from(schema.events).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .where(and(eq(schema.events.id, parse(z.string().uuid(), eventId)), eq(schema.events.venueId, venueId)));
  if (!row) throw notFound('Event not found');
  return row;
};
const isOver = (e: Ev) => Math.max(e.startsAt.getTime() + 6 * 3600_000, e.endsAt?.getTime() ?? 0) < Date.now();
const paidOrders = (eventId: string) => and(eq(schema.ticketOrders.eventId, eventId), eq(schema.ticketOrders.status, 'paid'));

/** One order: the money first, so the message says what really happened to it. */
async function handle(id: string, e: Ev, v: Venue, when: string) {
  const [o] = await db.update(schema.ticketOrders).set({ cancelToldAt: new Date() })
    .where(and(eq(schema.ticketOrders.id, id), eq(schema.ticketOrders.status, 'paid'), isNull(schema.ticketOrders.cancelToldAt))).returning();
  if (!o) return;
  const rows = await ticketRows(o.id), inside = rows.some((r) => r.t.checkedInAt);
  const paid = o.kind === 'sale' && o.total > 0;
  let line = 'You do not need to do anything.';
  if (inside) line = `Please contact ${v.name} about your ticket.`;
  else if (paid) {
    const money = egp(o.total);
    try {
      const r = await refundOrder(o, { fees: true, reason: 'Event cancelled', by: e.cancelledBy, tell: false });
      line = r.method === 'paymob' ? `Your full ${money} goes back to the card or wallet you paid with. Banks usually show it within 5 to 14 days.` : `${v.name} will give you back the ${money} you paid.`;
    } catch {
      line = `${v.name} is arranging your refund of ${money}. We will message you as soon as it is sent.`;
    }
  } else await db.update(schema.ticketOrders).set({ status: 'cancelled' }).where(eq(schema.ticketOrders.id, o.id));

  const [buyer] = o.guestId ? await db.select({ name: schema.guests.firstName }).from(schema.guests).where(eq(schema.guests.id, o.guestId)) : [];
  for (const p of reachOf(o, rows, buyer?.name)) {
    const text = p.buyer || inside || !paid ? line : 'The refund goes to the guest who bought your ticket.';
    await notifyGuest({ channel: 'both', phone: p.phone, email: p.email, venueId: v.id, guestId: p.buyer ? o.guestId ?? undefined : undefined, ref: `event:${e.id}`,
      ...eventCancelled(v, { firstName: p.firstName }, { event: e.title, when, eventId: e.id, reason: e.cancelReason, line: text, code: p.buyer ? o.code : undefined }) })
      .catch((err) => console.error('cancel message failed', err));
  }
}

async function run(eventId: string) {
  const [row] = await db.select({ e: schema.events, v: schema.venues }).from(schema.events).innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .where(and(eq(schema.events.id, eventId), isNotNull(schema.events.cancelledAt)));
  if (!row) return;
  const { e, v } = row;
  const when = e.startsAt.toLocaleString('en-GB', { timeZone: v.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const todo = (await db.select({ id: schema.ticketOrders.id }).from(schema.ticketOrders).where(and(paidOrders(eventId), isNull(schema.ticketOrders.cancelToldAt))).orderBy(asc(schema.ticketOrders.paidAt))).map((o) => o.id);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let id = todo.shift(); id; id = todo.shift()) await handle(id, e, v, when).catch((err) => console.error('cancel order failed', id, err));
  }));
  // Guests who asked for a ticket and were waiting to be approved or to pay.
  const asked = await db.update(schema.ticketRequests).set({ status: 'cancelled' })
    .where(and(eq(schema.ticketRequests.eventId, eventId), inArray(schema.ticketRequests.status, ['pending', 'approved']))).returning();
  for (const r of asked) {
    await notifyGuest({ channel: 'both', phone: r.phone, email: r.email, venueId: v.id, guestId: r.guestId ?? undefined, ref: `event:${e.id}`,
      ...eventCancelled(v, { firstName: r.firstName }, { event: e.title, when, eventId: e.id, reason: e.cancelReason, line: 'Your ticket request is closed and nothing was charged.' }) }).catch(() => {});
  }
  walletChanged(passTokens.event(eventId));
}

const running = new Map<string, Promise<void>>();
/** Handles every order still waiting. One run per event at a time; a second call waits for the first. */
export function runCancellation(eventId: string) {
  const job = running.get(eventId) ?? run(eventId).finally(() => running.delete(eventId));
  running.set(eventId, job);
  return job;
}

/** Orders left behind by a restart, or paid in the moment the event was cancelled. */
export async function runCancellations() {
  const events = await db.selectDistinct({ id: schema.events.id }).from(schema.events).innerJoin(schema.ticketOrders, eq(schema.ticketOrders.eventId, schema.events.id))
    .where(and(isNotNull(schema.events.cancelledAt), gt(schema.events.cancelledAt, new Date(Date.now() - 90 * 86400_000)), eq(schema.ticketOrders.status, 'paid'), isNull(schema.ticketOrders.cancelToldAt)));
  for (const e of events) await runCancellation(e.id);
  return events.length;
}

export function startCancelSweeper() {
  const go = () => { runCancellations().catch((err) => console.error('cancel sweep failed', err)); };
  go();
  const t = setInterval(go, 60_000);
  t.unref();
  return t;
}

/** What is in an event's orders: before cancelling, what will happen; after, how far it got. */
async function summary(e: Ev) {
  const rows = await db.select({ o: schema.ticketOrders, first: schema.guests.firstName, last: schema.guests.lastName,
    tickets: sql<number>`(select count(*)::int from ${schema.tickets} t where t.order_id = ${schema.ticketOrders.id})`,
    inside: sql<number>`(select count(*)::int from ${schema.tickets} t where t.order_id = ${schema.ticketOrders.id} and t.checked_in_at is not null)`,
    method: sql<string | null>`(select r.method from ${schema.refunds} r where r.ref_id = ${schema.ticketOrders.id} and r.purpose = 'tickets' limit 1)`,
    holder: sql<string | null>`(select trim(t.first_name || ' ' || t.last_name) from ${schema.tickets} t where t.order_id = ${schema.ticketOrders.id} order by t.plus_one, length(t.last_name) limit 1)` })
    .from(schema.ticketOrders).leftJoin(schema.guests, eq(schema.guests.id, schema.ticketOrders.guestId))
    .where(and(eq(schema.ticketOrders.eventId, e.id), inArray(schema.ticketOrders.status, ['paid', 'refunded', 'cancelled']))).orderBy(asc(schema.ticketOrders.paidAt));
  type R = (typeof rows)[number];
  const sum = (l: R[], f = (r: R) => r.o.total) => ({ orders: l.length, amount: l.reduce((s, r) => s + f(r), 0) });
  const line = (r: R) => ({ id: r.o.id, code: r.o.code, name: `${r.first ?? ''} ${r.last ?? ''}`.trim() || r.holder || 'Guest', phone: r.o.buyerPhone, amount: r.o.total, error: r.o.refundError });
  const live = rows.filter((r) => r.o.status === 'paid'), money = live.filter((r) => r.o.kind === 'sale' && r.o.total > 0);
  const [asked] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.ticketRequests)
    .where(and(eq(schema.ticketRequests.eventId, e.id), inArray(schema.ticketRequests.status, ['pending', 'approved'])));
  if (!e.cancelledAt) {
    const out = money.filter((r) => !r.inside);
    return { cancelled: false as const, over: isOver(e), tickets: live.reduce((s, r) => s + r.tickets, 0), requests: asked.n,
      online: sum(out.filter((r) => !r.o.payMethod)), byHand: sum(out.filter((r) => r.o.payMethod)), inside: sum(money.filter((r) => r.inside)),
      invites: live.filter((r) => r.o.kind === 'invite').length };
  }
  const busy = (r: R) => !r.o.cancelToldAt || (!r.inside && !r.o.refundError && Math.max(r.o.cancelToldAt.getTime(), r.o.refundStartedAt?.getTime() ?? 0) > Date.now() - REFUND_STALE_MS);
  const handled = rows.filter((r) => r.o.cancelToldAt), back = handled.filter((r) => r.o.status === 'refunded');
  const stuck = money.filter((r) => !busy(r));
  return {
    cancelled: true as const, at: e.cancelledAt, reason: e.cancelReason,
    total: handled.length + live.filter((r) => !r.o.cancelToldAt).length, left: live.filter((r) => !r.o.cancelToldAt || (money.includes(r) && busy(r))).length,
    online: sum(back.filter((r) => r.method === 'paymob'), (r) => r.o.refundedAmount), byHand: { ...sum(back.filter((r) => r.method === 'manual'), (r) => r.o.refundedAmount), list: back.filter((r) => r.method === 'manual').map(line) },
    failed: stuck.filter((r) => !r.inside).map((r) => ({ ...line(r), error: r.o.refundError ?? 'This refund stopped half way. Look at the payment in Paymob before you try again.' })),
    inside: stuck.filter((r) => r.inside).map(line),
  };
}

export default async function eventCancel(app: FastifyInstance) {
  type PE = { Params: { venueId: string; eventId: string } };

  app.get<PE>('/venues/:venueId/events/:eventId/cancel', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    return summary((await load(req.params.venueId, req.params.eventId)).e);
  });

  app.post<PE>('/venues/:venueId/events/:eventId/cancel', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const { e } = await load(req.params.venueId, req.params.eventId);
    const b = parse(z.object({ reason: z.string().trim().max(300).optional(), /** The amount staff saw going back. If someone bought meanwhile, they look again first. */ expect: z.number().int().min(0).optional() }), req.body ?? {});
    if (isOver(e)) throw badRequest('This event is over', 'event_over');
    const off = await db.transaction(async (tx) => {
      // The same lock as buying a ticket, so nobody gets one after this.
      const [cur] = await tx.select().from(schema.events).where(eq(schema.events.id, e.id)).for('update');
      if (cur.status === 'cancelled') throw conflict('This event is already cancelled', 'already_cancelled');
      if (b.expect != null) {
        const s = await summary(cur);
        if (!s.cancelled && s.online.amount + s.byHand.amount !== b.expect) throw conflict('Someone just bought or got a refund, so the amount changed. Look at it again.', 'amount_changed');
      }
      const [u] = await tx.update(schema.events).set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: user.sub, cancelReason: b.reason || null }).where(eq(schema.events.id, e.id)).returning();
      const held = await tx.update(schema.ticketOrders).set({ status: 'expired' }).where(and(eq(schema.ticketOrders.eventId, e.id), eq(schema.ticketOrders.status, 'held'))).returning();
      for (const o of held) if (o.promoCodeId) await tx.update(schema.promoCodes).set({ usedCount: sql`greatest(${schema.promoCodes.usedCount} - 1, 0)` }).where(eq(schema.promoCodes.id, o.promoCodeId));
      await tx.update(schema.foodEvents).set({ open: false }).where(eq(schema.foodEvents.eventId, e.id));
      return u;
    });
    // Refunds and messages take a while, so they go on after the answer. The event page shows how far they are.
    runCancellation(e.id).catch((err) => req.log.error(err));
    return summary(off);
  });

  /** Try again every refund that did not go through. Each guest hears when their money is sent. */
  app.post<PE>('/venues/:venueId/events/:eventId/cancel/retry', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId, MANAGERS);
    const { e } = await load(req.params.venueId, req.params.eventId);
    const s = await summary(e);
    if (!s.cancelled) throw conflict('This event is not cancelled', 'not_cancelled');
    let refunded = 0;
    const ids = s.failed.map((f) => f.id);
    const orders = ids.length ? await db.select().from(schema.ticketOrders).where(inArray(schema.ticketOrders.id, ids)) : [];
    for (const o of orders) await refundOrder(o, { fees: true, reason: 'Event cancelled', by: user.sub, tell: true }).then(() => { refunded++; }, () => {});
    return { refunded, ...(await summary(e)) };
  });
}
