import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db, schema, type Conn } from '../db/index.js';
import { parse, venueAccess, MANAGERS, SERVICE } from '../lib/http.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { computeBill, type Bill } from '../lib/pricing.js';
import { config } from '../config.js';
import { freedLater } from './table-waitlist.js';
import { recordSpend, upsertGuest, ensureVenueGuest } from './guests-service.js';
import { startPayment } from './payments.js';
import { notifyGuest } from '../integrations/notify.js';
import { billReceipt } from './guest-messages.js';
import { buildReceipt } from './receipts.js';
import { sittingAt, withMenus } from './sittings.js';
import { imageRef } from './media.js';
import type { Perm } from '../lib/access.js';

type P = { venueId: string };
type PT = P & { tabId: string };
type Tab = typeof schema.tabs.$inferSelect;

/** The bill for a tab right now (or as frozen when paid). */
export async function billFor(tab: Tab, conn: Conn = db) {
  const [items, payments] = await Promise.all([
    conn.select().from(schema.tabItems).where(eq(schema.tabItems.tabId, tab.id)).orderBy(asc(schema.tabItems.createdAt)),
    conn.select().from(schema.tabPayments).where(eq(schema.tabPayments.tabId, tab.id)).orderBy(asc(schema.tabPayments.createdAt)),
  ]);
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const [giver] = tab.discountBy ? await conn.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, tab.discountBy)) : [];
  /** The discount as a manager set it. Staff only: the guest sees just the amount. */
  const off = tab.discountAt ? { percent: tab.discountPercent, amount: tab.discountAmount, reason: tab.discountReason ?? '', by: giver?.name ?? null, at: tab.discountAt } : null;
  const out = (bill: Bill) => ({ items, payments, off, bill: { ...bill, paid, remaining: Math.max(0, bill.total - paid) } });
  if (tab.status === 'paid') {
    return out({ subtotal: tab.subtotal, minSpend: tab.subtotal + tab.minSpendTopUp, minSpendTopUp: tab.minSpendTopUp, discount: tab.discount, discountPercent: tab.discountPercent, service: tab.service, vat: tab.vat, depositCredit: tab.depositCredit, total: tab.total });
  }
  const [venue] = await conn.select().from(schema.venues).where(eq(schema.venues.id, tab.venueId));
  let minSpend = 0;
  let depositPaid = 0;
  if (tab.reservationId) {
    const [r] = await conn.select().from(schema.reservations).where(eq(schema.reservations.id, tab.reservationId));
    if (r) {
      minSpend = r.minSpend;
      depositPaid = r.depositPaidAt && !r.depositRefundedAt ? r.depositAmount : 0;
    }
  } else if (tab.tableId) {
    const [t] = await conn.select().from(schema.floorItems).where(eq(schema.floorItems.id, tab.tableId));
    if (t?.zoneId) {
      const [zone] = await conn.select().from(schema.floorItems).where(eq(schema.floorItems.id, t.zoneId));
      minSpend = zone?.minSpend ?? 0;
    }
    // A walk-in during a sitting pays that sitting's minimum.
    const sit = await sittingAt(venue, tab.createdAt, conn);
    if (sit && sit.minPerPerson !== null) minSpend = sit.minPerPerson * Math.max(1, tab.partySize);
  }
  return out(computeBill({
    items: items.filter((i) => i.status !== 'void'), minSpend, serviceBps: venue.serviceBps, vatBps: venue.vatBps, depositPaid, off,
  }));
}

async function ownVendor(venueId: string, vendorId?: string | null) {
  if (!vendorId) return;
  const [v] = await db.select({ id: schema.vendors.id }).from(schema.vendors).where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.venueId, venueId)));
  if (!v) throw badRequest('Unknown vendor');
}

async function loadTab(venueId: string, tabId: string) {
  const [t] = await db.select().from(schema.tabs).where(and(eq(schema.tabs.id, tabId), eq(schema.tabs.venueId, venueId)));
  if (!t) throw notFound('Bill not found');
  return t;
}

/** Check the waiter's picks against the item's extras and price them from the menu. */
export function pickOptions(m: { name: string; options: schema.MenuOptionGroup[] }, picks: { group: string; name: string }[]): schema.PickedOption[] {
  const out: schema.PickedOption[] = [];
  for (const g of m.options ?? []) {
    const mine = picks.filter((p) => p.group === g.name);
    if (g.required && !mine.length) throw badRequest(`Pick ${g.name.toLowerCase()} for ${m.name}`, 'option_required');
    if (!g.multi && mine.length > 1) throw badRequest(`Pick one ${g.name.toLowerCase()} for ${m.name}`, 'option_one');
    for (const p of mine) {
      const c = g.choices.find((x) => x.name === p.name);
      if (!c) throw badRequest(`${p.name} is not an option for ${m.name}`, 'option_unknown');
      if (!out.some((o) => o.group === g.name && o.name === c.name)) out.push({ group: g.name, name: c.name, price: c.price });
    }
  }
  if (picks.some((p) => !(m.options ?? []).some((g) => g.name === p.group))) throw badRequest(`Unknown option for ${m.name}`, 'option_unknown');
  return out;
}

const openOnly = (t: Tab) => {
  if (t.status !== 'open') throw conflict('This bill is closed', 'tab_closed');
};

type MenuItem = typeof schema.menuItems.$inferSelect;
/** On the menu right now: switched on and not run out. */
export const available = (m: MenuItem) => m.active && (m.stock == null || m.stock > 0);

/* ---------- whose table: a waiter without "All tables" only sees and serves their own */
export const seesAll = (perms: Perm[]) => perms.includes('alltables');

/** Throws when a waiter touches another waiter's table; a table nobody took yet becomes theirs. */
export async function mayServe(tab: Tab, user: { sub: string }, perms: Perm[]) {
  if (seesAll(perms) || tab.waiterId === user.sub) return tab;
  if (tab.waiterId) {
    const [w] = await db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, tab.waiterId));
    throw forbidden(`This is ${w?.name ?? 'another waiter'}'s table. Ask a manager to move it to you.`);
  }
  const [u] = await db.update(schema.tabs).set({ waiterId: user.sub })
    .where(and(eq(schema.tabs.id, tab.id), sql`${schema.tabs.waiterId} is null`)).returning();
  if (!u) return mayServe((await db.select().from(schema.tabs).where(eq(schema.tabs.id, tab.id)))[0], user, perms);
  return u;
}

/* ---------- requests sent again after a lost connection (offline mode) are done once */
const keyOf = (req: { headers: Record<string, unknown> }, venueId: string) => {
  const k = req.headers['idempotency-key'];
  return typeof k === 'string' && k.length >= 8 && k.length <= 80 ? `${venueId}:${k}` : null;
};
export async function alreadyDone(req: { headers: Record<string, unknown> }, venueId: string) {
  const k = keyOf(req, venueId);
  if (!k) return false;
  const [r] = await db.select({ key: schema.requestKeys.key }).from(schema.requestKeys).where(eq(schema.requestKeys.key, k));
  return !!r;
}
export async function markDone(req: { headers: Record<string, unknown> }, venueId: string) {
  const k = keyOf(req, venueId);
  if (!k) return;
  await db.insert(schema.requestKeys).values({ key: k, venueId }).onConflictDoNothing();
  if (Math.random() < 0.02) await db.delete(schema.requestKeys).where(sql`${schema.requestKeys.createdAt} < now() - interval '3 days'`);
}

export const orderLine = z.object({
  menuItemId: z.string().uuid(), qty: z.number().int().min(1).max(99), note: z.string().trim().max(200).default(''),
  /** Picked extras, by group and choice name. */
  options: z.array(z.object({ group: z.string(), name: z.string() })).max(40).default([]),
});

/**
 * Put items on a bill. Counted items come off their stock in the same step,
 * so two tables can never order the last bottle; at 0 the item leaves the menu.
 */
export async function addItems(tab: Tab, items: z.infer<typeof orderLine>[], by: { userId: string | null; byGuest?: boolean }) {
  const menu = await db.select().from(schema.menuItems)
    .where(and(eq(schema.menuItems.venueId, tab.venueId), inArray(schema.menuItems.id, items.map((i) => i.menuItemId))));
  const closed = by.byGuest ? await db.select({ id: schema.vendors.id, name: schema.vendors.name }).from(schema.vendors)
    .where(and(eq(schema.vendors.venueId, tab.venueId), eq(schema.vendors.status, 'closed'))) : [];
  const rows = items.map((i) => {
    const m = menu.find((x) => x.id === i.menuItemId);
    const shut = closed.find((c) => c.id === m?.vendorId);
    if (shut) throw conflict(`${shut.name} is not taking orders right now`, 'vendor_closed');
    if (!m || !m.active) throw badRequest('An item is not on the menu', 'not_on_menu');
    if (m.stock != null && m.stock <= 0) throw conflict(`${m.name} is sold out`, 'sold_out');
    const options = pickOptions(m, i.options);
    const unitPrice = m.price + options.reduce((s, o) => s + o.price, 0);
    return {
      tabId: tab.id, menuItemId: m.id, name: m.name, unitPrice, qty: i.qty, note: i.note, options, station: m.station, vendorId: m.vendorId,
      addedBy: by.userId, byGuest: !!by.byGuest, stockTaken: m.stock != null,
    };
  });
  await db.transaction(async (tx) => {
    const need = new Map<string, number>();
    for (const r of rows) if (r.stockTaken) need.set(r.menuItemId, (need.get(r.menuItemId) ?? 0) + r.qty);
    for (const [mid, qty] of need) {
      const [ok] = await tx.update(schema.menuItems).set({ stock: sql`${schema.menuItems.stock} - ${qty}` })
        .where(and(eq(schema.menuItems.id, mid), sql`${schema.menuItems.stock} >= ${qty}`)).returning({ id: schema.menuItems.id });
      if (!ok) {
        const [m] = await tx.select().from(schema.menuItems).where(eq(schema.menuItems.id, mid));
        throw conflict(m?.stock ? `Only ${m.stock} ${m.name} left` : `${m?.name ?? 'This item'} is sold out`, m?.stock ? 'low_stock' : 'sold_out');
      }
    }
    await tx.insert(schema.tabItems).values(rows);
  });
}

/** Put back on the shelf what a removed line took. */
async function giveBack(it: typeof schema.tabItems.$inferSelect, qty: number) {
  if (!it.stockTaken || !it.menuItemId) return;
  await db.update(schema.menuItems).set({ stock: sql`${schema.menuItems.stock} + ${qty}` })
    .where(and(eq(schema.menuItems.id, it.menuItemId), sql`${schema.menuItems.stock} is not null`));
}

/** "Send": every new item goes to the kitchen or bar screen under one ticket number. */
export async function sendTab(tab: Tab) {
  return db.transaction(async (tx) => {
    // One venue at a time so two waiters never get the same ticket number.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'ticket:' + tab.venueId}))`);
    const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${schema.tabItems.ticketNo}), 0)::int` })
      .from(schema.tabItems).innerJoin(schema.tabs, eq(schema.tabs.id, schema.tabItems.tabId))
      .where(eq(schema.tabs.venueId, tab.venueId));
    return tx.update(schema.tabItems).set({ status: 'sent', ticketNo: n + 1, sentAt: new Date() })
      .where(and(eq(schema.tabItems.tabId, tab.id), eq(schema.tabItems.status, 'new'))).returning();
  });
}

/** Freeze totals, record the guest's spend and points. Safe to call twice. */
export async function onTabPaid(tabId: string, method: (typeof schema.payMethod.enumValues)[number], o: { tip?: number; paidAmount?: number; by?: string } = {}) {
  const [tab] = await db.select().from(schema.tabs).where(eq(schema.tabs.id, tabId));
  if (!tab || tab.status !== 'open') return null;
  const { bill, payments } = await billFor(tab);
  return db.transaction(async (tx) => {
    const rest = bill.total - bill.paid;
    const methods = new Set([...payments.map((p) => p.method), ...(rest > 0 ? [method] : [])]);
    const [u] = await tx.update(schema.tabs).set({
      status: 'paid', subtotal: bill.subtotal, minSpendTopUp: bill.minSpendTopUp, discount: bill.discount, service: bill.service, vat: bill.vat,
      depositCredit: bill.depositCredit, total: bill.total, payMethod: methods.size > 1 ? 'mixed' : ([...methods][0] ?? method), paidAt: new Date(),
    }).where(and(eq(schema.tabs.id, tab.id), eq(schema.tabs.status, 'open'))).returning();
    if (!u) return null;
    // Paid online: whatever came in above the bill is the guest's tip.
    const tip = Math.max(0, o.tip ?? (o.paidAmount != null ? o.paidAmount - rest : 0));
    if (rest > 0 || tip > 0) await tx.insert(schema.tabPayments).values({ venueId: u.venueId, tabId: u.id, amount: Math.max(0, rest), method, tip, takenBy: o.by ?? null });
    if (u.guestId) await recordSpend(tx, u.venueId, u.guestId, bill.total + bill.depositCredit, u.id, 'bill', false);
    if (u.reservationId) await tx.update(schema.reservations).set({ status: 'completed' }).where(eq(schema.reservations.id, u.reservationId));
    return u;
  }).then(async (u) => {
    if (u) await sendReceipt(u).catch(() => {});
    // The table is free again: the next guest on the waitlist hears about it.
    if (u?.tableId) {
      const [t] = await db.select({ seats: schema.floorItems.seats }).from(schema.floorItems).where(eq(schema.floorItems.id, u.tableId));
      freedLater(u.venueId, { seats: t?.seats ?? 0 });
    }
    return u;
  });
}

/**
 * A table bill paid online, in full or one friend's share. Takes only what is
 * still left on the bill: when two people pay at the same moment, or the bill
 * was closed meanwhile, staff are told what to give back.
 */
export async function onTabPart(tabId: string, billAmount: number, tip: number) {
  const r = await db.transaction(async (tx) => {
    // The same lock as staff payments, so the two can't overpay the bill together.
    await tx.execute(sql`select 1 from tabs where id = ${tabId} for update`);
    const [tab] = await tx.select().from(schema.tabs).where(eq(schema.tabs.id, tabId));
    if (!tab) return null;
    const left = tab.status === 'open' ? (await billFor(tab, tx)).bill.remaining : 0;
    const take = Math.min(left, billAmount), over = billAmount - take;
    if (take > 0 || tip > 0) await tx.insert(schema.tabPayments).values({ venueId: tab.venueId, tabId, amount: take, method: 'paymob', label: 'Paid by phone', tip });
    if (over > 0 && tab.tableId) await tx.insert(schema.tableCalls).values({
      venueId: tab.venueId, tableId: tab.tableId, tabId, kind: 'refund', note: `Paid EGP ${(over / 100).toLocaleString('en-US')} more than the bill online. Refund it in Paymob.`,
    });
    return { closes: tab.status === 'open' && take === left };
  });
  if (r?.closes) await onTabPaid(tabId, 'paymob', { tip: 0 });
}

/** Email the guest their receipt once the bill is paid (email only, never WhatsApp). */
async function sendReceipt(t: Tab) {
  if (!t.guestId || t.total <= 0) return;
  const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, t.guestId));
  if (!g?.email) return;
  const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, t.venueId));
  await notifyGuest({ channel: 'email', email: g.email, venueId: v.id, guestId: g.id, ...billReceipt(v, g, await buildReceipt(t, v)) });
}

export default async function tabs(app: FastifyInstance) {
  /* ---------- menu */
  app.get<{ Params: P }>('/venues/:venueId/menu', async (req) => {
    await venueAccess(req, req.params.venueId);
    return db.select().from(schema.menuItems).where(eq(schema.menuItems.venueId, req.params.venueId))
      .orderBy(asc(schema.menuItems.category), asc(schema.menuItems.sort), asc(schema.menuItems.name));
  });

  const optionGroup = z.object({
    name: z.string().trim().min(1).max(40), required: z.boolean().default(false), multi: z.boolean().default(false),
    choices: z.array(z.object({ name: z.string().trim().min(1).max(40), price: z.number().int().min(0).default(0) })).min(1).max(20),
  });
  const menuItem = z.object({
    category: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(80), description: z.string().max(300).default(''),
    price: z.number().int().min(0), active: z.boolean().default(true), sort: z.number().int().default(0),
    station: z.enum(schema.STATIONS).default('bar'), options: z.array(optionGroup).max(8).default([]),
    /** null = not counted. */
    stock: z.number().int().min(0).max(100000).nullable().default(null), bottle: z.boolean().default(false),
    photoUrl: imageRef.nullable().default(null), tags: z.array(z.enum(schema.MENU_TAGS)).max(schema.MENU_TAGS.length).default([]),
    vendorId: z.string().uuid().nullable().default(null),
  });

  app.post<{ Params: P }>('/venues/:venueId/menu', async (req, reply) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(menuItem, req.body);
    await ownVendor(req.params.venueId, b.vendorId);
    const [m] = await db.insert(schema.menuItems).values({ ...b, venueId: req.params.venueId }).returning();
    reply.code(201);
    return m;
  });

  app.patch<{ Params: P & { itemId: string } }>('/venues/:venueId/menu/:itemId', async (req) => {
    await venueAccess(req, req.params.venueId, MANAGERS);
    const b = parse(menuItem.partial(), req.body);
    await ownVendor(req.params.venueId, b.vendorId);
    const [m] = await db.update(schema.menuItems).set(b)
      .where(and(eq(schema.menuItems.id, req.params.itemId), eq(schema.menuItems.venueId, req.params.venueId))).returning();
    if (!m) throw notFound('Menu item not found');
    return m;
  });

  /* ---------- tabs (a table's running bill) */
  /*
   * Open bills. Every table shows on the floor, but a waiter without "All tables"
   * only gets the order and bill of their own tables (and ones nobody took yet).
   */
  app.get<{ Params: P; Querystring: { status?: 'open' | 'paid' } }>('/venues/:venueId/tabs', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    const status = parse(z.enum(['open', 'paid']).default('open'), req.query.status);
    const rows = await db.select({ t: schema.tabs, waiter: schema.users.name }).from(schema.tabs)
      .leftJoin(schema.users, eq(schema.users.id, schema.tabs.waiterId))
      .where(and(eq(schema.tabs.venueId, req.params.venueId), eq(schema.tabs.status, status)))
      .orderBy(desc(schema.tabs.createdAt)).limit(status === 'open' ? 500 : 100);
    const all = seesAll(perms);
    return Promise.all(rows.reverse().map(async ({ t, waiter }) => {
      const mine = all || !t.waiterId || t.waiterId === user.sub;
      return { ...t, waiterName: waiter ?? null, mine, ...(mine ? await billFor(t) : { items: [], payments: [], bill: null }) };
    }));
  });

  /*
   * Bills already paid, newest first, to print a receipt again. One night
   * (6 AM to 6 AM) or a search by table, guest or receipt number.
   */
  app.get<{ Params: P; Querystring: { night?: string; q?: string } }>('/venues/:venueId/tabs/history', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    const night = parse(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), req.query.night);
    const q = parse(z.string().trim().max(60).optional(), req.query.q)?.toLowerCase() ?? '';
    const nightOf = sql`((t.paid_at at time zone 'Africa/Cairo') - interval '6 hours')::date`;
    const rows = await db.execute(sql`
      select t.id, t.total, t.pay_method as "payMethod", t.paid_at as "paidAt", t.created_at as "openedAt", t.party_size as "partySize",
        t.waiter_id as "waiterId", coalesce(t.waiter_id, t.opened_by) as "servedBy", f.label as "table", w.name as "waiter",
        coalesce(nullif(trim(concat(g.first_name, ' ', g.last_name)), ''), t.guest_name) as "guest",
        (select count(*)::int from tabs x where x.venue_id = t.venue_id and x.status = 'paid' and x.paid_at <= t.paid_at) as "number",
        (select coalesce(sum(p.tip), 0)::int from tab_payments p where p.tab_id = t.id) as "tip",
        (select coalesce(sum(i.qty), 0)::int from tab_items i where i.tab_id = t.id and i.status <> 'void') as "items"
      from tabs t
      left join floor_items f on f.id = t.table_id
      left join guests g on g.id = t.guest_id
      left join users w on w.id = coalesce(t.waiter_id, t.opened_by)
      where t.venue_id = ${req.params.venueId} and t.status = 'paid'
        ${night && !q ? sql`and ${nightOf} = ${night}` : sql``}
        ${seesAll(perms) ? sql`` : sql`and coalesce(t.waiter_id, t.opened_by) = ${user.sub}`}
      order by t.paid_at desc limit ${q ? 400 : 300}`);
    let list = rows.rows as any[];
    if (q) list = list.filter((r) => [r.table, r.guest, r.waiter, String(r.number), String(r.id).slice(0, 8)].some((x) => x && String(x).toLowerCase().includes(q.replace(/^#/, '')))).slice(0, 60);
    return list;
  });

  /* Who looks after a table. Managers move it to anyone; a waiter can take a table nobody has. */
  app.post<{ Params: PT }>('/venues/:venueId/tabs/:tabId/waiter', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    const tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    const { userId } = parse(z.object({ userId: z.string().uuid().nullable() }), req.body);
    if (!seesAll(perms) && !(userId === user.sub && !tab.waiterId)) throw forbidden('Ask a manager to move this table');
    if (userId) {
      const [st] = await db.select().from(schema.venueStaff).where(and(eq(schema.venueStaff.venueId, tab.venueId), eq(schema.venueStaff.userId, userId)));
      if (!st && !(userId === user.sub && user.sa)) throw badRequest('Not on this venue\'s staff');
    }
    const [u] = await db.update(schema.tabs).set({ waiterId: userId }).where(eq(schema.tabs.id, tab.id)).returning();
    return { ...u, ...(await billFor(u)) };
  });

  app.post<{ Params: P }>('/venues/:venueId/tabs', async (req, reply) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    const b = parse(z.object({
      tableId: z.string().uuid().optional(), reservationId: z.string().uuid().optional(),
      /** Walk-ins: name and party size, phone to keep them as a guest. */
      guestName: z.string().max(80).optional(), partySize: z.number().int().min(1).max(50).optional(), phone: z.string().min(8).max(20).optional(),
    }), req.body ?? {});
    let { tableId } = b;
    let guestId: string | null = null;
    let partySize = b.partySize ?? 0;
    let booking: typeof schema.reservations.$inferSelect | null = null;
    if (b.reservationId) {
      const [r] = await db.select().from(schema.reservations)
        .where(and(eq(schema.reservations.id, b.reservationId), eq(schema.reservations.venueId, req.params.venueId)));
      if (!r) throw notFound('Booking not found');
      booking = r;
      tableId = tableId ?? r.tableId ?? undefined;
      guestId = r.guestId;
      partySize = r.partySize;
      const [dup] = await db.select({ id: schema.tabs.id }).from(schema.tabs).where(and(eq(schema.tabs.reservationId, r.id), eq(schema.tabs.status, 'open')));
      if (dup) throw conflict('This booking already has an open bill', 'tab_exists');
    }
    if (tableId) {
      const [t] = await db.select().from(schema.floorItems).where(and(eq(schema.floorItems.id, tableId), eq(schema.floorItems.venueId, req.params.venueId)));
      if (!t) throw badRequest('Unknown table');
      const [busy] = await db.select({ id: schema.tabs.id }).from(schema.tabs).where(and(eq(schema.tabs.tableId, tableId), eq(schema.tabs.status, 'open')));
      if (busy) throw conflict('This table already has an open bill', 'tab_exists');
    }
    if (!guestId && b.phone) {
      const [first, ...rest] = (b.guestName ?? 'Walk-in').trim().split(/\s+/);
      const g = await upsertGuest(db, { phone: b.phone, firstName: first, lastName: rest.join(' ') });
      await ensureVenueGuest(db, req.params.venueId, g.id);
      await recordSpend(db, req.params.venueId, g.id, 0, g.id, 'visit', true);
      guestId = g.id;
    }
    const [tab] = await db.insert(schema.tabs).values({
      venueId: req.params.venueId, tableId: tableId ?? null, reservationId: b.reservationId ?? null, guestId, openedBy: user.sub,
      // A waiter who opens a table looks after it; managers and hosts leave it for a waiter to take.
      waiterId: perms.includes('orders') && !seesAll(perms) ? user.sub : null,
      guestName: b.guestName ?? null, partySize,
    }).returning();
    if (booking) await withMenus(tab, booking);
    reply.code(201);
    return { ...tab, ...(await billFor(tab)) };
  });

  app.get<{ Params: PT }>('/venues/:venueId/tabs/:tabId', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    const tab = await loadTab(req.params.venueId, req.params.tabId);
    if (!seesAll(perms) && tab.waiterId && tab.waiterId !== user.sub) throw forbidden('This is another waiter\'s table');
    return { ...tab, ...(await billFor(tab)) };
  });

  app.post<{ Params: PT }>('/venues/:venueId/tabs/:tabId/items', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    let tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    const { items } = parse(z.object({ items: z.array(orderLine).min(1).max(50) }), req.body);
    tab = await mayServe(tab, user, perms);
    if (!(await alreadyDone(req, tab.venueId))) {
      await addItems(tab, items, { userId: user.sub });
      await markDone(req, tab.venueId);
    }
    return { ...tab, ...(await billFor(tab)) };
  });

  app.post<{ Params: PT }>('/venues/:venueId/tabs/:tabId/send', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    let tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    tab = await mayServe(tab, user, perms);
    const sent = await sendTab(tab);
    return { sent: sent.length, ticketNo: sent[0]?.ticketNo ?? null, items: sent };
  });

  /* Take one off: a given line, or the newest of an item (not sent yet first). Sent items need a manager. */
  app.post<{ Params: PT }>('/venues/:venueId/tabs/:tabId/remove', async (req) => {
    const { role, user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    let tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    tab = await mayServe(tab, user, perms);
    if (await alreadyDone(req, tab.venueId)) return { ...tab, ...(await billFor(tab)) };
    const b = parse(z.object({ menuItemId: z.string().uuid().optional(), itemId: z.string().uuid().optional() })
      .refine((x) => x.menuItemId || x.itemId, 'Say which item'), req.body);
    const rows = await db.select().from(schema.tabItems)
      .where(and(eq(schema.tabItems.tabId, tab.id), ne(schema.tabItems.status, 'void'),
        b.itemId ? eq(schema.tabItems.id, b.itemId) : eq(schema.tabItems.menuItemId, b.menuItemId!)))
      .orderBy(desc(schema.tabItems.createdAt));
    const it = rows.find((r) => r.status === 'new') ?? rows[0];
    if (!it) throw notFound('Item not on this bill');
    if (it.status !== 'new' && !MANAGERS.includes(role)) throw forbidden('Ask a manager to remove an item that was sent to the bar');
    const by = { voidedBy: user.sub, voidedAt: new Date() };
    if (it.qty > 1) {
      await db.update(schema.tabItems).set({ qty: it.qty - 1 }).where(eq(schema.tabItems.id, it.id));
      // One of several that was sent already: keep it as its own removed line, so the night's count has it.
      if (it.status !== 'new') {
        const { id: _id, ...line } = it;
        await db.insert(schema.tabItems).values({ ...line, qty: 1, status: 'void', stockTaken: false, ...by });
      }
    } else await db.update(schema.tabItems).set({ status: 'void', ...by }).where(eq(schema.tabItems.id, it.id));
    await giveBack(it, 1);
    await markDone(req, tab.venueId);
    return { ...tab, ...(await billFor(tab)) };
  });

  /* The table asked for the bill: shows on the floor map. */
  app.post<{ Params: PT }>('/venues/:venueId/tabs/:tabId/ask-bill', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    let tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    tab = await mayServe(tab, user, perms);
    const [u] = await db.update(schema.tabs).set({ billRequestedAt: new Date() }).where(eq(schema.tabs.id, tab.id)).returning();
    return u;
  });

  app.post<{ Params: PT & { itemId: string } }>('/venues/:venueId/tabs/:tabId/items/:itemId/void', async (req) => {
    const { user, role } = await venueAccess(req, req.params.venueId, MANAGERS);
    if (!MANAGERS.includes(role)) throw forbidden('Ask a manager to remove an item');
    const tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    const [it] = await db.update(schema.tabItems).set({ status: 'void', voidedBy: user.sub, voidedAt: new Date() })
      .where(and(eq(schema.tabItems.id, req.params.itemId), eq(schema.tabItems.tabId, tab.id), ne(schema.tabItems.status, 'void'))).returning();
    if (!it) throw notFound('Item not found');
    await giveBack(it, it.qty);
    return { ...tab, ...(await billFor(tab)) };
  });

  /** Take something off the bill, with the reason. Managers only; `percent: 100` makes it free, an empty body takes the discount away. */
  app.put<{ Params: PT }>('/venues/:venueId/tabs/:tabId/discount', async (req) => {
    const { user, role } = await venueAccess(req, req.params.venueId, MANAGERS);
    if (!MANAGERS.includes(role)) throw forbidden('Ask a manager to give a discount');
    const b = parse(z.object({
      percent: z.number().int().min(1).max(100).optional(), amount: z.number().int().min(1).max(100_000_000).optional(), reason: z.string().trim().max(120).default(''),
    }).refine((x) => !(x.percent && x.amount), 'Pick a percent or an amount'), req.body ?? {});
    const give = !!(b.percent || b.amount);
    if (give && !b.reason) throw badRequest('Say why you give this discount', 'reason_required');
    return db.transaction(async (tx) => {
      // The same lock as payments: the bill can't be paid at the old price meanwhile.
      await tx.execute(sql`select 1 from tabs where id = ${req.params.tabId} for update`);
      openOnly(await loadTab(req.params.venueId, req.params.tabId));
      const [u] = await tx.update(schema.tabs).set({
        discountPercent: b.percent ?? null, discountAmount: b.amount ?? null,
        discountReason: give ? b.reason : null, discountBy: give ? user.sub : null, discountAt: give ? new Date() : null,
      }).where(eq(schema.tabs.id, req.params.tabId)).returning();
      const now = await billFor(u, tx);
      if (give && now.bill.total < now.bill.paid) throw conflict(`EGP ${(now.bill.paid / 100).toLocaleString('en-US')} is already paid on this bill. Give a smaller discount, or undo a payment first.`, 'below_paid');
      return { ...u, ...now };
    });
  });

  /**
   * Take part of the bill: split between friends, or part cash part card.
   * When the parts reach the total the bill closes and the table is free.
   */
  app.post<{ Params: PT }>('/venues/:venueId/tabs/:tabId/payments', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    const b = parse(z.object({
      method: z.enum(['card', 'cash', 'instapay', 'wallet']), amount: z.number().int().min(1), label: z.string().trim().max(40).default(''),
      tip: z.number().int().min(0).max(10_000_000).default(0),
    }), req.body);
    await mayServe(await loadTab(req.params.venueId, req.params.tabId), user, perms);
    const res = await db.transaction(async (tx) => {
      // One payment at a time per bill, so two waiters can't overpay it.
      await tx.execute(sql`select 1 from tabs where id = ${req.params.tabId} for update`);
      const tab = await loadTab(req.params.venueId, req.params.tabId);
      openOnly(tab);
      const { bill } = await billFor(tab);
      if (b.amount > bill.remaining) throw badRequest(`Only ${(bill.remaining / 100).toLocaleString('en-US')} EGP is left on this bill`, 'over_pay');
      await tx.insert(schema.tabPayments).values({ venueId: tab.venueId, tabId: tab.id, amount: b.amount, method: b.method, label: b.label, tip: b.tip, takenBy: user.sub });
      return { tab, closes: b.amount === bill.remaining };
    });
    if (res.closes) {
      const paid = (await onTabPaid(res.tab.id, b.method)) ?? (await loadTab(req.params.venueId, req.params.tabId));
      return { ...paid, ...(await billFor(paid)) };
    }
    return { ...res.tab, ...(await billFor(res.tab)) };
  });

  /* Undo a part payment typed by mistake (managers, open bills only). */
  app.delete<{ Params: PT & { paymentId: string } }>('/venues/:venueId/tabs/:tabId/payments/:paymentId', async (req) => {
    const { role } = await venueAccess(req, req.params.venueId, MANAGERS);
    if (!MANAGERS.includes(role)) throw forbidden('Ask a manager to undo a payment');
    const tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    const [d] = await db.delete(schema.tabPayments).where(and(eq(schema.tabPayments.id, req.params.paymentId), eq(schema.tabPayments.tabId, tab.id))).returning();
    if (!d) throw notFound('Payment not found');
    return { ...tab, ...(await billFor(tab)) };
  });

  /**
   * Close the bill. Cash / card machine / InstaPay / wallet are confirmed by
   * staff on the spot. "paymob" returns a link the guest pays on their phone.
   */
  app.post<{ Params: PT }>('/venues/:venueId/tabs/:tabId/pay', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    let tab = await loadTab(req.params.venueId, req.params.tabId);
    openOnly(tab);
    tab = await mayServe(tab, user, perms);
    const { method, tip } = parse(z.object({
      method: z.enum(['card', 'cash', 'instapay', 'wallet', 'paymob']), tip: z.number().int().min(0).max(10_000_000).default(0),
    }), req.body);
    const { bill } = await billFor(tab);
    if (method === 'paymob' && bill.remaining > 0) {
      return { status: 'pending', bill, ...(await payOnline(tab, bill.remaining, tip)) };
    }
    const paid = await onTabPaid(tab.id, bill.total === 0 ? 'free' : method, { tip, by: user.sub });
    if (!paid) throw conflict('This bill is closed', 'tab_closed');
    return { status: 'paid', bill, tab: paid };
  });
}

/** A Paymob link for the rest of the bill plus the tip; the webhook closes the bill. */
export async function payOnline(tab: Tab, remaining: number, tip: number, redirectUrl = `${config.publicAppUrl}/paid`) {
  {
      let customer = { firstName: 'Guest', lastName: '', email: null as string | null, phone: '+200000000000' };
      if (tab.guestId) {
        const [g] = await db.select().from(schema.guests).where(eq(schema.guests.id, tab.guestId));
        if (g) customer = { firstName: g.firstName, lastName: g.lastName, email: g.email, phone: g.phone };
      }
      return startPayment({
        venueId: tab.venueId, purpose: 'tab', refId: tab.id, amount: remaining + tip, billAmount: remaining, description: 'Table bill',
        customer, redirectUrl,
      });
  }
}
