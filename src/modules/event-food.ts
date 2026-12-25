/**
 * Event F&B: food and drinks at an event with many vendors. Apart from the
 * venue's own F&B (tables, bills, kitchen), and sold on its own.
 *
 * - Guests open /f/<event>, sign in with their WhatsApp number, order from any
 *   vendor in one go and pay at the stand or online. They get a WhatsApp when
 *   the order is in, when it is ready, and if it is cancelled.
 * - On a free event nobody pays, and each guest can have only so much of each kind.
 * - Each vendor runs its stand from /v/<token> on a phone: orders, menu, sold out.
 * - The organiser sets the event up and sees every order and what each vendor sold.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, isNull, lt, ne, notInArray, sql } from 'drizzle-orm';
import { db, schema, type Conn, type Tx } from '../db/index.js';
import type { FoodKind, FoodLimits, FoodLine, FoodStatus } from '../db/schema.js';
import { config } from '../config.js';
import { guestUser, parse, venueAccess } from '../lib/http.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { limit } from '../lib/rate.js';
import { pct } from '../lib/pricing.js';
import { qrToken, shortCode, slugify } from '../lib/codes.js';
import { notifyGuest, whatsappReady } from '../integrations/notify.js';
import { paymobEnabled, refundTransaction } from '../integrations/paymob.js';
import { foodCancelled, foodReady, foodReceived, type GuestMessage } from './guest-messages.js';
import { ensureVenueGuest, upsertGuest } from './guests-service.js';
import { imageRef, saveImage } from './media.js';
import { startPayment } from './payments.js';
import { pickOptions } from './tabs.js';
import { waOn } from './waitlist.js';

type FoodEvent = typeof schema.foodEvents.$inferSelect;
type Vendor = typeof schema.foodVendors.$inferSelect;
type Item = typeof schema.foodItems.$inferSelect;
type Checkout = typeof schema.foodCheckouts.$inferSelect;
type Order = typeof schema.foodOrders.$inferSelect;

/** An online order not paid by then is dropped and its stock goes back on sale. */
const PAY_MINUTES = 20;
const WA_NAMES = ['received', 'ready', 'cancelled'];
const waFood = (n: string) => waOn(`xtra_food_order_${n}`) || waOn(`xtra_food_${n}`);

export const foodUrl = (slug: string, token?: string) => `${config.publicAppUrl}/f/${slug}${token ? `?o=${token}` : ''}`;
export const foodVendorUrl = (token: string) => `${config.publicAppUrl}/v/${token}`;

/* ---------------------------------------------------------------- loading */

async function publicEvent(slug: string) {
  const [r] = await db.select({ e: schema.foodEvents, v: schema.venues }).from(schema.foodEvents)
    .innerJoin(schema.venues, eq(schema.venues.id, schema.foodEvents.venueId)).where(eq(schema.foodEvents.slug, slug.toLowerCase()));
  if (!r?.v.active || !r.v.features.includes('event_food')) throw notFound('This page is not available');
  return r;
}

async function vendorByToken(token: string) {
  const [r] = await db.select({ vendor: schema.foodVendors, e: schema.foodEvents, v: schema.venues }).from(schema.foodVendors)
    .innerJoin(schema.foodEvents, eq(schema.foodEvents.id, schema.foodVendors.foodEventId))
    .innerJoin(schema.venues, eq(schema.venues.id, schema.foodEvents.venueId)).where(eq(schema.foodVendors.token, token));
  if (!r?.v.active || !r.v.features.includes('event_food')) throw notFound('This link does not work any more. Ask the organiser for a new one.');
  return r;
}

const vendorsOf = (eventId: string) => db.select().from(schema.foodVendors).where(eq(schema.foodVendors.foodEventId, eventId))
  .orderBy(asc(schema.foodVendors.sort), asc(schema.foodVendors.createdAt));
const itemsOf = (vendorIds: string[]) => vendorIds.length ? db.select().from(schema.foodItems).where(inArray(schema.foodItems.vendorId, vendorIds))
  .orderBy(asc(schema.foodItems.sort), asc(schema.foodItems.createdAt)) : Promise.resolve([] as Item[]);
const soldOut = (i: Item) => !i.active || (i.stock != null && i.stock <= 0);

/** Name and picture of the page before its script runs. */
export async function foodMeta(slug: string) {
  const { e, v } = await publicEvent(slug);
  return { title: `Order food · ${e.name}`, color: v.settings.color ?? '#12153f' };
}

/* ---------------------------------------------------------------- what each side sees of an order */

const lineView = (i: FoodLine) => ({ itemId: i.itemId, name: i.name, kind: i.kind ?? 'food', category: i.category, extras: i.options.map((o) => o.name).join(', '), note: i.note, qty: i.qty, total: i.qty * i.unitPrice });
const orderView = (o: Order, c: Checkout, vendorName: string) => ({
  id: o.id, code: o.code, status: o.status, vendor: vendorName, vendorId: o.vendorId, items: o.items.map(lineView),
  subtotal: o.subtotal, fee: o.fee, total: o.total, pay: c.pay, paid: !!o.paidAt, table: c.tableNo, at: o.createdAt, readyAt: o.readyAt, doneAt: o.doneAt,
  reason: o.reason, expired: o.expired, refunded: !!o.refundedAt, refundDue: o.status === 'cancelled' && !!o.paidAt && c.pay === 'online' && !o.refundedAt,
});
/** Staff and vendors also see whose it is. */
const staffView = (o: Order, c: Checkout, vendorName: string, phone: string) => ({ ...orderView(o, c, vendorName), guest: c.guestName, phone, refundError: o.refundError });

async function checkoutViews(where: ReturnType<typeof and>) {
  const rows = await db.select({ o: schema.foodOrders, c: schema.foodCheckouts, vendor: schema.foodVendors.name }).from(schema.foodOrders)
    .innerJoin(schema.foodCheckouts, eq(schema.foodCheckouts.id, schema.foodOrders.checkoutId))
    .innerJoin(schema.foodVendors, eq(schema.foodVendors.id, schema.foodOrders.vendorId))
    .where(where).orderBy(desc(schema.foodCheckouts.createdAt), asc(schema.foodOrders.createdAt)).limit(200);
  const out = new Map<string, { token: string; pay: string; paid: boolean; total: number; at: Date; orders: ReturnType<typeof orderView>[] }>();
  for (const { o, c, vendor } of rows) {
    if (!out.has(c.id)) out.set(c.id, { token: c.token, pay: c.pay, paid: !!c.paidAt, total: c.total, at: c.createdAt, orders: [] });
    out.get(c.id)!.orders.push(orderView(o, c, vendor));
  }
  return [...out.values()];
}

/* ---------------------------------------------------------------- messages */

/** WhatsApp once Meta approved the template; email too when the guest has one. Never holds the order up. */
async function tell(c: Checkout, make: (v: typeof schema.venues.$inferSelect, e: FoodEvent) => GuestMessage) {
  try {
    const [r] = await db.select({ v: schema.venues, e: schema.foodEvents, g: schema.guests }).from(schema.foodCheckouts)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.foodCheckouts.venueId))
      .innerJoin(schema.foodEvents, eq(schema.foodEvents.id, schema.foodCheckouts.foodEventId))
      .innerJoin(schema.guests, eq(schema.guests.id, schema.foodCheckouts.guestId)).where(eq(schema.foodCheckouts.id, c.id));
    const m = make(r.v, r.e);
    await notifyGuest({ channel: m.wa && waOn(m.wa.name) ? 'both' : 'email', phone: r.g.phone, email: r.g.email, venueId: r.v.id, guestId: r.g.id, ...m });
  } catch (e) {
    console.error('[event food] message', (e as Error).message);
  }
}
const firstName = (c: Checkout) => c.guestName.split(' ')[0];
const orderRef = (e: FoodEvent, c: Checkout, o: Order, vendor: string) => ({
  event: e.name, slug: e.slug, token: c.token, code: o.code, vendor, table: c.tableNo,
  items: o.items.map((i) => ({ qty: i.qty, name: i.name, extras: i.options.map((x) => x.name).join(', ') })),
});

async function tellReceived(c: Checkout) {
  const L = await db.select({ o: schema.foodOrders, vendor: schema.foodVendors.name }).from(schema.foodOrders)
    .innerJoin(schema.foodVendors, eq(schema.foodVendors.id, schema.foodOrders.vendorId)).where(eq(schema.foodOrders.checkoutId, c.id)).orderBy(asc(schema.foodOrders.createdAt));
  // One message for each vendor: each has its own number, and is ready at its own time.
  for (const { o, vendor } of L) await tell(c, (v, e) => foodReceived(v, { firstName: firstName(c) }, { ...orderRef(e, c, o, vendor), total: o.total, paid: !!o.paidAt }));
}

/* ---------------------------------------------------------------- what each guest can have on a free event */

const KIND_WORD: Record<FoodKind | 'total', [string, string]> = { food: ['food item', 'food items'], drink: ['drink', 'drinks'], dessert: ['dessert', 'desserts'], total: ['item', 'items'] };

/** Every limit that holds at this event: its own, each vendor's, and each section of a vendor's menu. */
type Cap = { max: number; kind?: FoodKind; vendor?: Vendor; category?: string; one: string; many: string };
function capsOf(e: FoodEvent, vendors: Vendor[]): Cap[] {
  return [
    ...(Object.entries(e.limits) as [FoodKind | 'total', number][]).map(([k, max]) => ({ max, kind: k === 'total' ? undefined : k, one: KIND_WORD[k][0], many: KIND_WORD[k][1] })),
    ...vendors.flatMap((v) => [
      ...(v.limits.total != null ? [{ max: v.limits.total, vendor: v, one: `item from ${v.name}`, many: `items from ${v.name}` }] : []),
      ...Object.entries(v.limits.categories ?? {}).map(([category, max]) => ({ max, vendor: v, category, one: `from ${category} at ${v.name}`, many: `from ${category} at ${v.name}` })),
    ]),
  ];
}

type Taken = { vendorId: string; category?: string; kind?: FoodKind; qty: number };
/** Counts what this guest already has, cancelled orders aside. The lock makes two orders sent at once count each other. */
async function withinLimits(tx: Tx, e: FoodEvent, guestId: string, vendors: Vendor[], menu: Item[], parts: { vendorId: string; items: FoodLine[] }[]) {
  const caps = capsOf(e, vendors);
  if (!caps.length) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${e.id}:${guestId}`}, 0))`);
  const had = await tx.select({ vendorId: schema.foodOrders.vendorId, items: schema.foodOrders.items }).from(schema.foodOrders).innerJoin(schema.foodCheckouts, eq(schema.foodCheckouts.id, schema.foodOrders.checkoutId))
    .where(and(eq(schema.foodOrders.foodEventId, e.id), eq(schema.foodCheckouts.guestId, guestId), eq(schema.foodCheckouts.total, 0), ne(schema.foodOrders.status, 'cancelled')));
  // The section an item is in now, so renaming one does not start its count again.
  const flat = (P: { vendorId: string; items: FoodLine[] }[]): Taken[] => P.flatMap((p) => p.items.map((l) => ({ vendorId: p.vendorId, category: menu.find((m) => m.id === l.itemId)?.category ?? l.category, kind: l.kind ?? 'food', qty: l.qty })));
  const was = flat(had), now = flat(parts);
  const count = (L: Taken[], c: Cap) => L.reduce((s, l) => s + ((!c.kind || c.kind === l.kind) && (!c.vendor || c.vendor.id === l.vendorId) && (c.category == null || c.category === l.category) ? l.qty : 0), 0);
  for (const c of caps) {
    const want = count(now, c), left = Math.max(0, c.max - count(was, c));
    if (want && want > left) throw conflict(!c.max ? `You can't order ${c.many} at this event` : left ? `You can have ${left} more ${left === 1 ? c.one : c.many}` : c.category != null ? `You already had your ${c.max} ${c.many}` : `You already had your ${c.max === 1 ? c.one : `${c.max} ${c.many}`}`, 'over_limit');
  }
}

/* ---------------------------------------------------------------- placing an order */

const line = z.object({
  itemId: z.string().uuid(), qty: z.number().int().min(1).max(20), note: z.string().trim().max(200).default(''),
  options: z.array(z.object({ group: z.string(), name: z.string() })).max(40).default([]),
});
const orderBody = z.object({
  name: z.string().trim().min(1).max(60), pay: z.enum(['stand', 'online']), table: z.string().trim().max(12).optional(),
  items: z.array(line).min(1).max(40),
});

const takeStock = async (tx: Tx, lines: FoodLine[]) => {
  const need = new Map<string, { qty: number; name: string }>();
  for (const l of lines) if (l.stockTaken) need.set(l.itemId, { qty: (need.get(l.itemId)?.qty ?? 0) + l.qty, name: l.name });
  // Always in the same order, so two orders never wait on each other.
  for (const [id, n] of [...need].sort((a, b) => a[0].localeCompare(b[0]))) {
    const [ok] = await tx.update(schema.foodItems).set({ stock: sql`${schema.foodItems.stock} - ${n.qty}` })
      .where(and(eq(schema.foodItems.id, id), sql`${schema.foodItems.stock} >= ${n.qty}`)).returning({ id: schema.foodItems.id });
    if (!ok) {
      const [m] = await tx.select({ stock: schema.foodItems.stock }).from(schema.foodItems).where(eq(schema.foodItems.id, id));
      throw conflict(m?.stock ? `Only ${m.stock} ${n.name} left` : `${n.name} is sold out`, m?.stock ? 'low_stock' : 'sold_out');
    }
  }
};
const giveStock = async (tx: Conn, lines: FoodLine[]) => {
  for (const l of [...lines].sort((a, b) => a.itemId.localeCompare(b.itemId))) if (l.stockTaken) {
    await tx.update(schema.foodItems).set({ stock: sql`${schema.foodItems.stock} + ${l.qty}` })
      .where(and(eq(schema.foodItems.id, l.itemId), sql`${schema.foodItems.stock} is not null`));
  }
};

/** Each vendor's next order number. Always in the same order of vendors, so two orders at once never wait on each other. */
async function nextNumbers(tx: Tx, vendorIds: string[]) {
  const out = new Map<string, string>();
  for (const id of [...vendorIds].sort()) {
    const [v] = await tx.update(schema.foodVendors).set({ lastNumber: sql`${schema.foodVendors.lastNumber} + 1` }).where(eq(schema.foodVendors.id, id)).returning({ n: schema.foodVendors.lastNumber });
    if (!v) throw conflict('Something in your order left the menu', 'not_on_menu');
    out.set(id, String(v.n));
  }
  return out;
}

async function place(req: FastifyRequest, e: FoodEvent, guestId: string, b: z.infer<typeof orderBody>) {
  const key = req.headers['idempotency-key'];
  const requestKey = typeof key === 'string' && key.length >= 8 && key.length <= 80 ? key : null;
  const again = async () => {
    if (!requestKey) return null;
    const [c] = await db.select().from(schema.foodCheckouts).where(and(eq(schema.foodCheckouts.guestId, guestId), eq(schema.foodCheckouts.requestKey, requestKey)));
    return c ?? null;
  };
  const had = await again();
  if (had) return { checkout: had, fresh: false };

  if (!e.open) throw conflict('Orders are closed right now', 'closed');
  if (e.free) b = { ...b, pay: 'stand' };
  else if (b.pay === 'online' ? !e.payOnline : !e.payStand) throw conflict('Choose another way to pay', 'pay_off');
  if (b.items.reduce((s, i) => s + i.qty, 0) > 60) throw badRequest('That is a big order. Please split it.');
  // Tries that were refused (sold out, closed) count too, so leave room for them.
  limit(`food:${guestId}`, 20, 10 * 60_000, 'Too many orders in a few minutes. Please wait a little.');

  const vendors = await vendorsOf(e.id);
  const menu = await itemsOf(vendors.map((v) => v.id));
  const by = new Map<string, FoodLine[]>();
  for (const i of b.items) {
    const m = menu.find((x) => x.id === i.itemId), v = vendors.find((x) => x.id === m?.vendorId);
    if (!m || !v) throw conflict('Something in your order left the menu', 'not_on_menu');
    if (v.status === 'closed') throw conflict(`${v.name} is not taking orders right now`, 'vendor_closed');
    if (soldOut(m)) throw conflict(`${m.name} is sold out`, 'sold_out');
    const options = pickOptions(m, i.options).map((o) => (e.free ? { ...o, price: 0 } : o));
    if (!by.has(v.id)) by.set(v.id, []);
    by.get(v.id)!.push({ itemId: m.id, name: m.name, unitPrice: (e.free ? 0 : m.price) + options.reduce((s, o) => s + o.price, 0), qty: i.qty, note: i.note, options, stockTaken: m.stock != null, kind: m.kind, category: m.category });
  }
  const parts = vendors.filter((v) => by.has(v.id)).map((v) => {
    const items = by.get(v.id)!, subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0), fee = pct(subtotal, e.feeBps);
    return { vendorId: v.id, items, subtotal, fee, total: subtotal + fee };
  });
  const total = parts.reduce((s, p) => s + p.total, 0);
  // Nothing to pay: it goes straight in, whatever they picked.
  const now = new Date(), wait = b.pay === 'online' && total > 0;
  if (!wait && total > 0) {
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.foodOrders).innerJoin(schema.foodCheckouts, eq(schema.foodCheckouts.id, schema.foodOrders.checkoutId))
      .where(and(eq(schema.foodCheckouts.guestId, guestId), eq(schema.foodOrders.foodEventId, e.id), isNull(schema.foodOrders.paidAt), inArray(schema.foodOrders.status, ['new', 'preparing', 'ready'])));
    if (n.n + parts.length > 10) throw conflict('You have orders waiting. Pick those up first, then order again.', 'too_many_open');
  }
  try {
    const checkout = await db.transaction(async (tx) => {
      if (e.free) await withinLimits(tx, e, guestId, vendors, menu, parts);
      await takeStock(tx, parts.flatMap((p) => p.items));
      const [c] = await tx.insert(schema.foodCheckouts).values({
        venueId: e.venueId, foodEventId: e.id, guestId, guestName: b.name, token: qrToken(), requestKey, pay: b.pay,
        tableNo: (e.toTable && b.table) || null, total, paidAt: total === 0 ? now : null,
      }).returning();
      const numbers = await nextNumbers(tx, parts.map((p) => p.vendorId));
      for (const p of parts) await tx.insert(schema.foodOrders).values({
        ...p, checkoutId: c.id, foodEventId: e.id, code: numbers.get(p.vendorId)!, status: wait ? 'unpaid' : 'new', paidAt: total === 0 ? now : null,
      });
      return c;
    });
    return { checkout, fresh: true };
  } catch (err) {
    // The same tap arrived twice at once: the other one made it.
    const c = await again();
    if (c) return { checkout: c, fresh: false };
    throw err;
  }
}

/** The Paymob page for an order. A page opened a moment ago is used again, so nobody pays twice. */
async function payFor(c: Checkout, slug: string) {
  if (c.pay !== 'online' || c.paidAt) throw conflict('Nothing to pay on this order', 'nothing_due');
  const [due] = await db.select({ id: schema.foodOrders.id }).from(schema.foodOrders).where(and(eq(schema.foodOrders.checkoutId, c.id), eq(schema.foodOrders.status, 'unpaid')));
  if (!due) throw conflict('The time to pay for this order has passed. Please order again.', 'expired');
  const [open] = await db.select().from(schema.payments).where(and(eq(schema.payments.purpose, 'food'), eq(schema.payments.refId, c.id), eq(schema.payments.status, 'pending')))
    .orderBy(desc(schema.payments.createdAt)).limit(1);
  if (open?.checkoutUrl) return open.checkoutUrl;
  const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, c.guestId));
  const p = await startPayment({
    venueId: c.venueId, purpose: 'food', refId: c.id, amount: c.total, description: 'Food order',
    customer: { firstName: c.guestName.split(' ')[0], lastName: c.guestName.split(' ').slice(1).join(' '), email: g.email, phone: g.phone }, redirectUrl: foodUrl(slug, c.token),
  });
  return p.checkoutUrl;
}

/** Paid online: the vendors see the order now. Also when it comes after the order was dropped. */
export async function onFoodPaid(checkoutId: string, amount: number) {
  const paid = await db.transaction(async (tx) => {
    const [c] = await tx.select().from(schema.foodCheckouts).where(eq(schema.foodCheckouts.id, checkoutId)).for('update');
    if (!c) return null;
    if (c.paidAt) {
      await tx.update(schema.foodCheckouts).set({ extraPaid: c.extraPaid + amount }).where(eq(schema.foodCheckouts.id, c.id));
      return null;
    }
    const now = new Date();
    const late = await tx.select().from(schema.foodOrders).where(and(eq(schema.foodOrders.checkoutId, c.id), eq(schema.foodOrders.expired, true)));
    for (const l of late.flatMap((o) => o.items)) if (l.stockTaken) {
      await tx.update(schema.foodItems).set({ stock: sql`greatest(${schema.foodItems.stock} - ${l.qty}, 0)` }).where(and(eq(schema.foodItems.id, l.itemId), sql`${schema.foodItems.stock} is not null`));
    }
    await tx.update(schema.foodOrders).set({ status: 'new', paidAt: now, expired: false, reason: null }).where(eq(schema.foodOrders.checkoutId, c.id));
    const [u] = await tx.update(schema.foodCheckouts).set({ paidAt: now }).where(eq(schema.foodCheckouts.id, c.id)).returning();
    return u;
  });
  if (paid) await tellReceived(paid);
}

export async function expireFood(now = new Date()) {
  const old = await db.selectDistinct({ id: schema.foodCheckouts.id }).from(schema.foodCheckouts).innerJoin(schema.foodOrders, eq(schema.foodOrders.checkoutId, schema.foodCheckouts.id))
    .where(and(eq(schema.foodOrders.status, 'unpaid'), lt(schema.foodCheckouts.createdAt, new Date(now.getTime() - PAY_MINUTES * 60_000)))).limit(200);
  let n = 0;
  for (const { id } of old) await db.transaction(async (tx) => {
    // The same lock as a payment coming in.
    const [c] = await tx.select().from(schema.foodCheckouts).where(eq(schema.foodCheckouts.id, id)).for('update');
    if (!c || c.paidAt) return;
    const rows = await tx.update(schema.foodOrders).set({ status: 'cancelled', expired: true, reason: 'Not paid in time.' })
      .where(and(eq(schema.foodOrders.checkoutId, id), eq(schema.foodOrders.status, 'unpaid'))).returning();
    await giveStock(tx, rows.flatMap((r) => r.items));
    n += rows.length;
  });
  return n;
}
export function startFoodSweeper() {
  const t = setInterval(() => { expireFood().catch((e) => console.error('[event food]', e.message)); }, 60_000);
  t.unref();
  return t;
}

/* ---------------------------------------------------------------- moving an order along */

const STEP: FoodStatus[] = ['new', 'preparing', 'ready', 'done'];

async function moveOrder(o: Order, c: Checkout, vendorName: string, to: 'new' | 'preparing' | 'ready' | 'done') {
  if (!STEP.includes(o.status)) throw conflict(o.status === 'cancelled' ? 'This order was cancelled' : 'This order is not paid yet', 'not_open');
  if (to === o.status) return o;
  const now = new Date(), at = STEP.indexOf(to);
  const stand = c.pay === 'stand' && c.total > 0;
  const [u] = await db.update(schema.foodOrders).set({
    status: to, readyAt: at >= 2 ? o.readyAt ?? now : null, doneAt: to === 'done' ? now : null,
    // Paid at the stand when it is handed over; undoing that takes it back.
    ...(stand ? { paidAt: to === 'done' ? now : null } : {}),
  }).where(and(eq(schema.foodOrders.id, o.id), eq(schema.foodOrders.status, o.status))).returning();
  if (!u) throw conflict('This order just changed. Look again.', 'changed');
  if (to === 'ready') {
    // Once only, also when it was tapped back and forth.
    const [first] = await db.update(schema.foodOrders).set({ readyToldAt: now }).where(and(eq(schema.foodOrders.id, o.id), isNull(schema.foodOrders.readyToldAt))).returning();
    if (first) void tell(c, (v, e) => foodReady(v, { firstName: firstName(c) }, orderRef(e, c, o, vendorName)));
  }
  return u;
}

/** Give one order's money back to the card it was paid with. Safe to call twice. */
async function refundOrder(orderId: string, by: string | null) {
  const [o] = await db.update(schema.foodOrders).set({ refundedAt: new Date(), refundError: null })
    .where(and(eq(schema.foodOrders.id, orderId), eq(schema.foodOrders.status, 'cancelled'), sql`${schema.foodOrders.paidAt} is not null`, isNull(schema.foodOrders.refundedAt))).returning();
  if (!o) return false;
  if (o.total === 0) return true;
  const [p] = await db.select().from(schema.payments).where(and(eq(schema.payments.purpose, 'food'), eq(schema.payments.refId, o.checkoutId), eq(schema.payments.status, 'paid'))).orderBy(asc(schema.payments.paidAt)).limit(1);
  let ref: string;
  try {
    if (!p?.providerTxnId) throw new Error('No Paymob payment found for this order');
    ref = (await refundTransaction(p.providerTxnId, o.total)).ref;
  } catch (e) {
    await db.update(schema.foodOrders).set({ refundedAt: null, refundError: (e as Error).message.slice(0, 300) }).where(eq(schema.foodOrders.id, o.id));
    return false;
  }
  await db.insert(schema.refunds).values({ venueId: p.venueId, purpose: 'food', refId: o.id, paymentId: p.id, amount: o.total, venueAmount: o.total, method: 'paymob', providerRef: ref, reason: o.reason, by });
  return true;
}

/** The vendor or the organiser can't make it. Money paid online goes back by itself. */
async function cancelOrder(o: Order, c: Checkout, vendorName: string, reason: string, by: string | null) {
  const [u] = await db.transaction(async (tx) => {
    const rows = await tx.update(schema.foodOrders).set({ status: 'cancelled', reason: reason || null })
      .where(and(eq(schema.foodOrders.id, o.id), inArray(schema.foodOrders.status, ['new', 'preparing', 'ready']))).returning();
    if (rows.length) await giveStock(tx, rows[0].items);
    return rows;
  });
  if (!u) throw conflict(o.status === 'done' ? 'This order was handed over already' : 'This order can\'t be cancelled now', 'not_open');
  const online = c.pay === 'online' && !!u.paidAt && u.total > 0;
  const refunded = online ? await refundOrder(u.id, by) : false;
  void tell(c, (v, e) => foodCancelled(v, { firstName: firstName(c) }, { ...orderRef(e, c, o, vendorName), reason, refund: online ? u.total : 0, free: c.total === 0 }));
  return { cancelled: true, refunded, refundFailed: online && !refunded };
}

const withCheckout = async (where: ReturnType<typeof and>) => {
  const [r] = await db.select({ o: schema.foodOrders, c: schema.foodCheckouts, vendor: schema.foodVendors.name }).from(schema.foodOrders)
    .innerJoin(schema.foodCheckouts, eq(schema.foodCheckouts.id, schema.foodOrders.checkoutId))
    .innerJoin(schema.foodVendors, eq(schema.foodVendors.id, schema.foodOrders.vendorId)).where(where);
  if (!r) throw notFound('Order not found');
  return r;
};

/* ---------------------------------------------------------------- copying vendors and menus to another event */

async function copyVendors(tx: Tx, fromEventId: string, toEventId: string) {
  const from = await tx.select().from(schema.foodVendors).where(eq(schema.foodVendors.foodEventId, fromEventId));
  for (const v of from) {
    const [n] = await tx.insert(schema.foodVendors).values({ foodEventId: toEventId, name: v.name, about: v.about, photoUrl: v.photoUrl, limits: v.limits, sort: v.sort, token: qrToken() }).returning();
    const items = await tx.select().from(schema.foodItems).where(eq(schema.foodItems.vendorId, v.id)).orderBy(asc(schema.foodItems.sort), asc(schema.foodItems.createdAt));
    // Sold out last time is not sold out next time; counts start again.
    if (items.length) await tx.insert(schema.foodItems).values(items.map(({ id: _id, createdAt: _c, ...i }, k) => ({ ...i, vendorId: n.id, active: true, stock: null, sort: i.sort || k })));
  }
}

const optionGroup = z.object({
  name: z.string().trim().min(1).max(40), required: z.boolean().default(false), multi: z.boolean().default(false),
  choices: z.array(z.object({ name: z.string().trim().min(1).max(40), price: z.number().int().min(0).max(10_000_000).default(0) })).min(1).max(20),
});
const itemBody = z.object({
  category: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(80), description: z.string().trim().max(300),
  price: z.number().int().min(0).max(10_000_000), photoUrl: imageRef.nullable(), options: z.array(optionGroup).max(8),
  kind: z.enum(schema.FOOD_KINDS), stock: z.number().int().min(0).max(100_000).nullable(), active: z.boolean(), sort: z.number().int(),
}).partial();

type E = { venueId: string; id: string };

export default async function eventFood(app: FastifyInstance) {
  /* ================================================================ guest */

  app.get<{ Params: { slug: string } }>('/public/food/:slug', async (req) => {
    const { e, v } = await publicEvent(req.params.slug);
    const vendors = await vendorsOf(e.id), items = await itemsOf(vendors.map((x) => x.id));
    return {
      event: { slug: e.slug, name: e.name, startsAt: e.startsAt, photoUrl: e.photoUrl, open: e.open, payStand: e.payStand, payOnline: e.payOnline, toTable: e.toTable, feeBps: e.free ? 0 : e.feeBps, free: e.free, limits: e.free ? e.limits : {} },
      venue: { name: v.name, logoUrl: v.logoUrl, color: v.settings.color ?? null },
      vendors: vendors.map((x) => ({ id: x.id, name: x.name, about: x.about, photoUrl: x.photoUrl, status: x.status, limits: e.free ? x.limits : {} })),
      menu: items.map((i) => ({ id: i.id, vendorId: i.vendorId, category: i.category, kind: i.kind, name: i.name, description: i.description, price: e.free ? 0 : i.price, photoUrl: i.photoUrl, options: e.free ? i.options.map((g) => ({ ...g, choices: g.choices.map((c) => ({ ...c, price: 0 })) })) : i.options, soldOut: soldOut(i), left: i.stock })),
      whatsapp: waFood('ready'),
    };
  });

  /* The guest's own orders at this event, newest first. */
  app.get<{ Params: { slug: string } }>('/public/food/:slug/orders', async (req) => {
    const { e } = await publicEvent(req.params.slug);
    const g = await guestUser(req);
    return checkoutViews(and(eq(schema.foodCheckouts.foodEventId, e.id), eq(schema.foodCheckouts.guestId, g.sub)));
  });

  app.post<{ Params: { slug: string } }>('/public/food/:slug/orders', async (req, reply) => {
    const { e } = await publicEvent(req.params.slug);
    const g = await guestUser(req);
    const b = parse(orderBody, req.body);
    const [who] = await db.select().from(schema.guests).where(eq(schema.guests.id, g.sub));
    if (!who) throw new AppError(401, 'unauthorized', 'Please sign in');
    const { checkout: c, fresh } = await place(req, e, who.id, b);
    if (fresh) {
      const [first, ...rest] = b.name.split(/\s+/);
      await upsertGuest(db, { phone: who.phone, firstName: first, lastName: rest.join(' ') });
      await ensureVenueGuest(db, e.venueId, who.id);
    }
    const due = c.pay === 'online' && !c.paidAt;
    if (fresh && !due) void tellReceived(c);
    // The order is in. If Paymob does not answer, they can still pay from the order itself.
    const checkoutUrl = due ? await payFor(c, e.slug).catch((err) => { req.log.error(err); return null; }) : null;
    return reply.code(201).send({ token: c.token, checkoutUrl });
  });

  /* One order by its private link, the way the WhatsApp message opens it. */
  const byToken = async (token: string) => {
    const [r] = await db.select({ c: schema.foodCheckouts, slug: schema.foodEvents.slug }).from(schema.foodCheckouts)
      .innerJoin(schema.foodEvents, eq(schema.foodEvents.id, schema.foodCheckouts.foodEventId)).where(eq(schema.foodCheckouts.token, token));
    if (!r) throw notFound('Order not found');
    await publicEvent(r.slug);
    return r;
  };
  app.get<{ Params: { token: string } }>('/public/food-order/:token', async (req) => {
    const { c } = await byToken(req.params.token);
    return (await checkoutViews(and(eq(schema.foodCheckouts.id, c.id))))[0];
  });
  app.post<{ Params: { token: string } }>('/public/food-order/:token/pay', async (req) => {
    const { c, slug } = await byToken(req.params.token);
    limit(`food-pay:${c.id}`, 10, 10 * 60_000);
    return { checkoutUrl: await payFor(c, slug) };
  });

  /* ================================================================ vendor, by private link */

  type VT = { Params: { token: string } };
  const ordersWith = () => db.select({ o: schema.foodOrders, c: schema.foodCheckouts, phone: schema.guests.phone }).from(schema.foodOrders)
    .innerJoin(schema.foodCheckouts, eq(schema.foodCheckouts.id, schema.foodOrders.checkoutId)).innerJoin(schema.guests, eq(schema.guests.id, schema.foodCheckouts.guestId));

  const vendorState = async (token: string) => {
    const { vendor, e, v } = await vendorByToken(token);
    const [live, past, items, sums] = await Promise.all([
      ordersWith().where(and(eq(schema.foodOrders.vendorId, vendor.id), inArray(schema.foodOrders.status, ['new', 'preparing', 'ready']))).orderBy(asc(schema.foodOrders.createdAt)).limit(300),
      ordersWith().where(and(eq(schema.foodOrders.vendorId, vendor.id), inArray(schema.foodOrders.status, ['done', 'cancelled']), eq(schema.foodOrders.expired, false))).orderBy(desc(schema.foodOrders.createdAt)).limit(40),
      itemsOf([vendor.id]), sales(e.id),
    ]);
    const s = sums.find((x) => x.vendorId === vendor.id);
    return {
      vendor: { id: vendor.id, name: vendor.name, about: vendor.about, photoUrl: vendor.photoUrl, status: vendor.status },
      event: { name: e.name, startsAt: e.startsAt, open: e.open, free: e.free, venue: v.name },
      orders: [...live, ...past].map(({ o, c, phone }) => staffView(o, c, vendor.name, phone)),
      items: items.map((i) => ({ id: i.id, category: i.category, kind: i.kind, name: i.name, description: i.description, price: i.price, photoUrl: i.photoUrl, options: i.options, stock: i.stock, active: i.active, sort: i.sort })),
      sales: { orders: s?.orders ?? 0, items: s?.items ?? 0, total: s?.total ?? 0, online: s?.online ?? 0, stand: s?.stand ?? 0 },
    };
  };

  app.get<VT>('/vendor/:token', async (req) => vendorState(req.params.token));

  app.post<VT>('/vendor/:token/status', async (req) => {
    const { vendor } = await vendorByToken(req.params.token);
    const { status } = parse(z.object({ status: z.enum(schema.VENDOR_STATUS) }), req.body);
    await db.update(schema.foodVendors).set({ status }).where(eq(schema.foodVendors.id, vendor.id));
    return { status };
  });

  const mine = async (token: string, id: string) => {
    const { vendor } = await vendorByToken(token);
    return withCheckout(and(eq(schema.foodOrders.id, parse(z.string().uuid(), id)), eq(schema.foodOrders.vendorId, vendor.id)));
  };
  app.post<{ Params: { token: string; id: string } }>('/vendor/:token/orders/:id/move', async (req) => {
    const { to } = parse(z.object({ to: z.enum(['new', 'preparing', 'ready', 'done']) }), req.body);
    const { o, c, vendor } = await mine(req.params.token, req.params.id);
    return { status: (await moveOrder(o, c, vendor, to)).status };
  });
  const cancelBody = z.object({ reason: z.string().trim().max(120).default('') });
  app.post<{ Params: { token: string; id: string } }>('/vendor/:token/orders/:id/cancel', async (req) => {
    const { reason } = parse(cancelBody, req.body ?? {});
    const { o, c, vendor } = await mine(req.params.token, req.params.id);
    return cancelOrder(o, c, vendor, reason, null);
  });

  app.post<VT>('/vendor/:token/items', async (req, reply) => {
    const { vendor } = await vendorByToken(req.params.token);
    const b = parse(itemBody.required({ category: true, name: true, price: true }), req.body);
    const [{ n, last }] = await db.select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${schema.foodItems.sort}), 0)::int` }).from(schema.foodItems).where(eq(schema.foodItems.vendorId, vendor.id));
    if (n >= 300) throw conflict('That is the most a menu can hold', 'full');
    const [i] = await db.insert(schema.foodItems).values({ sort: last + 1, ...b, vendorId: vendor.id }).returning();
    return reply.code(201).send(i);
  });
  const myItem = (vendor: Vendor, id: string) => and(eq(schema.foodItems.id, parse(z.string().uuid(), id)), eq(schema.foodItems.vendorId, vendor.id));
  app.patch<{ Params: { token: string; id: string } }>('/vendor/:token/items/:id', async (req) => {
    const { vendor } = await vendorByToken(req.params.token);
    const b = parse(itemBody, req.body);
    if (!Object.keys(b).length) throw badRequest('Nothing to change');
    const [was] = await db.select().from(schema.foodItems).where(myItem(vendor, req.params.id));
    if (!was) throw notFound('Item not found');
    const [i] = await db.update(schema.foodItems).set(b).where(eq(schema.foodItems.id, was.id)).returning();
    // The section got a new name, item by item: once the last one moved, its limit moves along.
    const caps = vendor.limits.categories ?? {};
    if (i && i.category !== was.category && caps[was.category] != null && caps[i.category] == null) {
      const [stays] = await db.select({ id: schema.foodItems.id }).from(schema.foodItems).where(and(eq(schema.foodItems.vendorId, vendor.id), eq(schema.foodItems.category, was.category))).limit(1);
      if (!stays) {
        const { [was.category]: max, ...rest } = caps;
        await db.update(schema.foodVendors).set({ limits: { ...vendor.limits, categories: { ...rest, [i.category]: max } } }).where(eq(schema.foodVendors.id, vendor.id));
      }
    }
    return i;
  });
  app.delete<{ Params: { token: string; id: string } }>('/vendor/:token/items/:id', async (req) => {
    const { vendor } = await vendorByToken(req.params.token);
    const [i] = await db.delete(schema.foodItems).where(myItem(vendor, req.params.id)).returning();
    if (!i) throw notFound('Item not found');
    return { ok: true };
  });
  app.post<VT>('/vendor/:token/media', { bodyLimit: 5 * 1024 * 1024 }, async (req, reply) => {
    const { vendor, e } = await vendorByToken(req.params.token);
    limit(`food-media:${vendor.id}`, 200, 60 * 60_000, 'Too many photos in an hour. Try again later.');
    const { data } = parse(z.object({ data: z.string() }), req.body);
    return reply.code(201).send({ url: await saveImage(e.venueId, data) });
  });

  /* ================================================================ organiser */

  /** What each vendor sold: everything that went in and was not cancelled. */
  async function sales(eventId: string) {
    const r = await db.execute(sql`select o.vendor_id as "vendorId", count(*)::int as orders, coalesce(sum(o.subtotal),0)::int as total,
        coalesce(sum((select sum((l->>'qty')::int) from jsonb_array_elements(o.items) l)),0)::int as items, coalesce(sum(o.fee),0)::int as fees,
        coalesce(sum(o.subtotal) filter (where c.pay = 'online'),0)::int as online, coalesce(sum(o.subtotal) filter (where c.pay = 'stand' and o.paid_at is not null),0)::int as stand,
        avg(extract(epoch from o.ready_at - coalesce(c.paid_at, o.created_at)))::float as secs
      from food_orders o join food_checkouts c on c.id = o.checkout_id
      where o.food_event_id = ${eventId} and o.status not in ('unpaid','cancelled') group by 1`);
    return r.rows as unknown as { vendorId: string; orders: number; items: number; total: number; fees: number; online: number; stand: number; secs: number | null }[];
  }

  const own = async (p: E) => {
    const [e] = await db.select().from(schema.foodEvents).where(and(eq(schema.foodEvents.id, parse(z.string().uuid(), p.id)), eq(schema.foodEvents.venueId, p.venueId)));
    if (!e) throw notFound('Event not found');
    return e;
  };

  /** The event under Events that this food belongs to: it must be the same venue's. */
  const ticketEvent = async (venueId: string, id: string) => {
    const [ev] = await db.select({ id: schema.events.id }).from(schema.events).where(and(eq(schema.events.id, id), eq(schema.events.venueId, venueId)));
    if (!ev) throw badRequest('Unknown event');
  };

  const cap = z.number().int().min(0).max(100);
  const limitsBody = z.object({ food: cap, drink: cap, dessert: cap, total: cap }).partial().strict();
  const eventBody = z.object({
    name: z.string().trim().min(2).max(80), startsAt: z.coerce.date(), photoUrl: imageRef.nullable(), open: z.boolean(),
    payStand: z.boolean(), payOnline: z.boolean(), toTable: z.boolean(), feeBps: z.number().int().min(0).max(3000),
    free: z.boolean(), limits: limitsBody,
  }).partial();

  app.get<{ Params: { venueId: string } }>('/venues/:venueId/food-events', async (req) => {
    await venueAccess(req, req.params.venueId);
    const r = await db.execute(sql`select e.id, e.name, e.slug, e.starts_at as "startsAt", e.photo_url as "photoUrl", e.open, e.free, e.event_id as "eventId",
        (select count(*)::int from food_vendors v where v.food_event_id = e.id) as vendors,
        (select count(*)::int from food_orders o where o.food_event_id = e.id and o.status not in ('unpaid','cancelled')) as orders,
        (select coalesce(sum(o.subtotal),0)::int from food_orders o where o.food_event_id = e.id and o.status not in ('unpaid','cancelled')) as sales
      from food_events e where e.venue_id = ${req.params.venueId} order by e.starts_at desc`);
    return r.rows;
  });

  app.post<{ Params: { venueId: string } }>('/venues/:venueId/food-events', async (req, reply) => {
    await venueAccess(req, req.params.venueId);
    const b = parse(eventBody.required({ name: true, startsAt: true }).extend({ eventId: z.string().uuid().nullish(), copyFrom: z.string().uuid().nullish() }), req.body);
    const { copyFrom, eventId, ...rest } = b;
    if (copyFrom) await own({ venueId: req.params.venueId, id: copyFrom });
    if (eventId) await ticketEvent(req.params.venueId, eventId);
    const e = await db.transaction(async (tx) => {
      const [x] = await tx.insert(schema.foodEvents).values({ ...rest, eventId: eventId ?? null, venueId: req.params.venueId, slug: `${slugify(b.name).slice(0, 30).replace(/-$/, '')}-${shortCode().slice(0, 4).toLowerCase()}` }).returning();
      if (copyFrom) await copyVendors(tx, copyFrom, x.id);
      return x;
    });
    return reply.code(201).send(e);
  });

  app.get<{ Params: E }>('/venues/:venueId/food-events/:id', async (req) => {
    await venueAccess(req, req.params.venueId);
    const e = await own(req.params);
    const [vendors, sums, rows, counts, extra, [{ guests }]] = await Promise.all([
      vendorsOf(e.id), sales(e.id),
      db.select({ o: schema.foodOrders, c: schema.foodCheckouts, vendor: schema.foodVendors.name, phone: schema.guests.phone }).from(schema.foodOrders)
        .innerJoin(schema.foodCheckouts, eq(schema.foodCheckouts.id, schema.foodOrders.checkoutId)).innerJoin(schema.foodVendors, eq(schema.foodVendors.id, schema.foodOrders.vendorId))
        .innerJoin(schema.guests, eq(schema.guests.id, schema.foodCheckouts.guestId))
        .where(and(eq(schema.foodOrders.foodEventId, e.id), eq(schema.foodOrders.expired, false))).orderBy(desc(schema.foodOrders.createdAt)).limit(300),
      db.select({ vendorId: schema.foodItems.vendorId, category: schema.foodItems.category }).from(schema.foodItems).innerJoin(schema.foodVendors, eq(schema.foodVendors.id, schema.foodItems.vendorId))
        .where(eq(schema.foodVendors.foodEventId, e.id)).orderBy(asc(schema.foodItems.sort), asc(schema.foodItems.createdAt)),
      db.select({ id: schema.foodCheckouts.id, extra: schema.foodCheckouts.extraPaid, guest: schema.foodCheckouts.guestName, phone: schema.guests.phone }).from(schema.foodCheckouts)
        .innerJoin(schema.guests, eq(schema.guests.id, schema.foodCheckouts.guestId)).where(and(eq(schema.foodCheckouts.foodEventId, e.id), sql`${schema.foodCheckouts.extraPaid} > 0`)),
      db.select({ guests: sql<number>`count(distinct ${schema.foodCheckouts.guestId})::int` }).from(schema.foodCheckouts).innerJoin(schema.foodOrders, eq(schema.foodOrders.checkoutId, schema.foodCheckouts.id))
        .where(and(eq(schema.foodCheckouts.foodEventId, e.id), notInArray(schema.foodOrders.status, ['unpaid', 'cancelled']))),
    ]);
    const timed = sums.filter((s) => s.secs != null);
    return {
      event: { ...e, url: foodUrl(e.slug) },
      paymob: paymobEnabled(), whatsapp: { connected: whatsappReady(), waiting: WA_NAMES.filter((n) => !waFood(n)).map((n) => `xtra_food_order_${n}`) },
      vendors: vendors.map((v) => {
        const s = sums.find((x) => x.vendorId === v.id), its = counts.filter((x) => x.vendorId === v.id);
        return { id: v.id, name: v.name, about: v.about, photoUrl: v.photoUrl, status: v.status, url: foodVendorUrl(v.token), items: its.length, categories: [...new Set(its.map((x) => x.category))], limits: v.limits,
          orders: s?.orders ?? 0, served: s?.items ?? 0, sales: s?.total ?? 0, online: s?.online ?? 0, stand: s?.stand ?? 0, minutes: s?.secs != null ? Math.round(s.secs / 60) : null };
      }),
      orders: rows.map(({ o, c, vendor, phone }) => staffView(o, c, vendor, phone)),
      paidTwice: extra,
      totals: {
        guests, items: sums.reduce((s, x) => s + x.items, 0), orders: sums.reduce((s, x) => s + x.orders, 0), sales: sums.reduce((s, x) => s + x.total, 0), fees: sums.reduce((s, x) => s + x.fees, 0), online: sums.reduce((s, x) => s + x.online, 0),
        minutes: timed.length ? Math.round(timed.reduce((s, x) => s + x.secs! * x.orders, 0) / timed.reduce((s, x) => s + x.orders, 0) / 60) : null,
      },
    };
  });

  app.patch<{ Params: E }>('/venues/:venueId/food-events/:id', async (req) => {
    await venueAccess(req, req.params.venueId);
    const e = await own(req.params), b = parse(eventBody.extend({ eventId: z.string().uuid().nullable().optional() }), req.body), next = { ...e, ...b };
    if (b.eventId) await ticketEvent(req.params.venueId, b.eventId);
    if (!next.payStand && !next.payOnline) throw badRequest('Keep at least one way to pay');
    if (b.open) {
      const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.foodItems).innerJoin(schema.foodVendors, eq(schema.foodVendors.id, schema.foodItems.vendorId)).where(eq(schema.foodVendors.foodEventId, e.id));
      if (!r.n) throw conflict('Add a vendor with a menu first', 'no_menu');
    }
    if (!Object.keys(b).length) return e;
    const [u] = await db.update(schema.foodEvents).set(b).where(eq(schema.foodEvents.id, e.id)).returning();
    return u;
  });

  /* What each guest can have, all of it in one save: the event, each vendor, each section of a menu. */
  app.put<{ Params: E }>('/venues/:venueId/food-events/:id/limits', async (req) => {
    await venueAccess(req, req.params.venueId);
    const e = await own(req.params);
    const b = parse(z.object({ event: limitsBody, vendors: z.record(z.string().uuid(), z.object({ total: cap.optional(), categories: z.record(z.string().min(1).max(40), cap).default({}) }).strict()).default({}) }), req.body);
    const mineIds = new Set((await vendorsOf(e.id)).map((v) => v.id));
    if (Object.keys(b.vendors).some((id) => !mineIds.has(id))) throw notFound('Vendor not found');
    await db.transaction(async (tx) => {
      await tx.update(schema.foodEvents).set({ limits: b.event }).where(eq(schema.foodEvents.id, e.id));
      for (const [id, limits] of Object.entries(b.vendors)) await tx.update(schema.foodVendors).set({ limits }).where(eq(schema.foodVendors.id, id));
    });
    return { ok: true };
  });

  const hasOrders = async (where: ReturnType<typeof eq>) => (await db.select({ id: schema.foodOrders.id }).from(schema.foodOrders).where(where).limit(1)).length > 0;
  app.delete<{ Params: E }>('/venues/:venueId/food-events/:id', async (req) => {
    await venueAccess(req, req.params.venueId);
    const e = await own(req.params);
    if (await hasOrders(eq(schema.foodOrders.foodEventId, e.id))) throw conflict('This event has orders, so it stays in your records. Close it instead.', 'has_orders');
    await db.delete(schema.foodEvents).where(eq(schema.foodEvents.id, e.id));
    return { ok: true };
  });

  const vendorBody = z.object({ name: z.string().trim().min(1).max(60), about: z.string().trim().max(120), photoUrl: imageRef.nullable(), status: z.enum(schema.VENDOR_STATUS) }).partial();
  app.post<{ Params: E }>('/venues/:venueId/food-events/:id/vendors', async (req, reply) => {
    await venueAccess(req, req.params.venueId);
    const e = await own(req.params), b = parse(vendorBody.required({ name: true }), req.body);
    const [{ last }] = await db.select({ last: sql<number>`coalesce(max(${schema.foodVendors.sort}), 0)::int` }).from(schema.foodVendors).where(eq(schema.foodVendors.foodEventId, e.id));
    const [v] = await db.insert(schema.foodVendors).values({ ...b, foodEventId: e.id, sort: last + 1, token: qrToken() }).returning();
    return reply.code(201).send({ ...v, url: foodVendorUrl(v.token) });
  });
  type EV = E & { vendorId: string };
  const ownVendor = async (p: EV) => {
    const e = await own(p);
    const [v] = await db.select().from(schema.foodVendors).where(and(eq(schema.foodVendors.id, parse(z.string().uuid(), p.vendorId)), eq(schema.foodVendors.foodEventId, e.id)));
    if (!v) throw notFound('Vendor not found');
    return v;
  };
  app.patch<{ Params: EV }>('/venues/:venueId/food-events/:id/vendors/:vendorId', async (req) => {
    await venueAccess(req, req.params.venueId);
    const v = await ownVendor(req.params), b = parse(vendorBody, req.body);
    if (!Object.keys(b).length) return v;
    const [u] = await db.update(schema.foodVendors).set(b).where(eq(schema.foodVendors.id, v.id)).returning();
    return u;
  });
  /* The old link stops working, for when it reached the wrong hands. */
  app.post<{ Params: EV }>('/venues/:venueId/food-events/:id/vendors/:vendorId/new-link', async (req) => {
    await venueAccess(req, req.params.venueId);
    const v = await ownVendor(req.params), token = qrToken();
    await db.update(schema.foodVendors).set({ token }).where(eq(schema.foodVendors.id, v.id));
    return { url: foodVendorUrl(token) };
  });
  app.delete<{ Params: EV }>('/venues/:venueId/food-events/:id/vendors/:vendorId', async (req) => {
    await venueAccess(req, req.params.venueId);
    const v = await ownVendor(req.params);
    if (await hasOrders(eq(schema.foodOrders.vendorId, v.id))) throw conflict(`${v.name} has orders, so it stays in your records. Close it instead.`, 'has_orders');
    await db.delete(schema.foodVendors).where(eq(schema.foodVendors.id, v.id));
    return { ok: true };
  });

  type EO = E & { orderId: string };
  const ownOrder = async (p: EO) => {
    const e = await own(p);
    return withCheckout(and(eq(schema.foodOrders.id, parse(z.string().uuid(), p.orderId)), eq(schema.foodOrders.foodEventId, e.id)));
  };
  app.post<{ Params: EO }>('/venues/:venueId/food-events/:id/orders/:orderId/cancel', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId);
    const { reason } = parse(cancelBody, req.body ?? {});
    const { o, c, vendor } = await ownOrder(req.params);
    return cancelOrder(o, c, vendor, reason, user.sub);
  });
  /* The refund did not go through the first time. */
  app.post<{ Params: EO }>('/venues/:venueId/food-events/:id/orders/:orderId/refund', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId);
    const { o, c } = await ownOrder(req.params);
    if (o.status !== 'cancelled' || !o.paidAt || c.pay !== 'online') throw conflict('Nothing to refund on this order', 'nothing_due');
    if (o.refundedAt) throw conflict('This order is already refunded', 'already_refunded');
    if (!(await refundOrder(o.id, user.sub))) {
      const [x] = await db.select({ err: schema.foodOrders.refundError }).from(schema.foodOrders).where(eq(schema.foodOrders.id, o.id));
      throw new AppError(502, 'refund_failed', x?.err ?? 'The refund did not go through');
    }
    return { refunded: true };
  });
}
