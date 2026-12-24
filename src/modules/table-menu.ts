/**
 * The menu website behind the QR on each table: browse, order, follow the
 * order, call a waiter and pay (all of it or a share). Plus the staff side:
 * what tables are asking for, and the vendors a menu can be split between.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { parse, venueAccess } from '../lib/http.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { clientIp, limit } from '../lib/rate.js';
import { imageRef } from './media.js';
import { addItems, alreadyDone, available, billFor, markDone, orderLine, payOnline, seesAll, sendTab } from './tabs.js';

type P = { venueId: string };
type T = { token: string };
type Tab = typeof schema.tabs.$inferSelect;
type CallKind = (typeof schema.CALL_KINDS)[number];
/** The smallest share one person can pay online, EGP 10. */
const MIN_SHARE = 1000;

/* ---------------------------------------------------------------- table QR links */

const sign = (tableId: string) => createHmac('sha256', config.jwtSecret).update(`table:${tableId}`).digest('base64url').slice(0, 12);
export const tableToken = (tableId: string) => `${tableId}.${sign(tableId)}`;
export const tableUrl = (tableId: string) => `${config.publicAppUrl}/q/${tableToken(tableId)}`;
function readTableToken(token: string) {
  const [id, sig] = String(token).split('.');
  if (!id || !sig || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const want = Buffer.from(sign(id)), got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

async function tableFromToken(token: string) {
  const id = readTableToken(token);
  const [t] = id ? await db.select().from(schema.floorItems).where(eq(schema.floorItems.id, id)) : [];
  if (!t) throw notFound('This table link is not valid');
  const [v] = await db.select().from(schema.venues).where(eq(schema.venues.id, t.venueId));
  if (!v?.active || !v.features.includes('ordering')) throw notFound('This venue does not take orders here');
  const opts = v.settings.tableOrdering ?? { on: false, pay: false };
  const [tab] = await db.select().from(schema.tabs).where(and(eq(schema.tabs.tableId, t.id), eq(schema.tabs.status, 'open')));
  return { table: t, venue: v, on: !!opts.on, pay: !!opts.on && !!opts.pay, confirm: !!opts.on && !!opts.confirm, tab: tab ?? null };
}

/* ---------------------------------------------------------------- what the guest sees of their table */

type LineStatus = 'waiting' | 'preparing' | 'ready';
const statusOf = (s: string): LineStatus => (s === 'served' ? 'ready' : s === 'sent' ? 'preparing' : 'waiting');

/** The bill added up, and each order the table sent with where it is now. */
async function guestBill(tab: Tab | null) {
  if (!tab) return null;
  const { items, bill } = await billFor(tab);
  const live = items.filter((i) => i.status !== 'void');
  const lines: { name: string; extras: string; note: string; qty: number; total: number }[] = [];
  const orders = new Map<number, { no: number | null; at: Date; status: LineStatus; items: { name: string; extras: string; note: string; qty: number; status: LineStatus }[] }>();
  for (const i of live) {
    const extras = (i.options ?? []).map((o) => o.name).join(', ');
    const same = lines.find((l) => l.name === i.name && l.extras === extras && l.note === i.note);
    if (same) { same.qty += i.qty; same.total += i.qty * i.unitPrice; } else lines.push({ name: i.name, extras, note: i.note, qty: i.qty, total: i.qty * i.unitPrice });
    const key = i.ticketNo ?? 0;
    let o = orders.get(key);
    if (!o) orders.set(key, o = { no: i.ticketNo, at: i.sentAt ?? i.createdAt, status: 'ready', items: [] });
    o.items.push({ name: i.name, extras, note: i.note, qty: i.qty, status: statusOf(i.status) });
  }
  for (const o of orders.values()) o.status = o.items.some((i) => i.status === 'waiting') ? 'waiting' : o.items.some((i) => i.status === 'preparing') ? 'preparing' : 'ready';
  return { lines, bill, billAsked: !!tab.billRequestedAt, orders: [...orders.values()].sort((a, b) => +b.at - +a.at) };
}

/** A call made before the table was open is answered once a bill opens there, also after that bill is paid. */
const stillAsking = sql`(${schema.tableCalls.tabId} is not null or not exists (
  select 1 from ${schema.tabs} later where later.table_id = ${schema.tableCalls.tableId} and later.created_at >= ${schema.tableCalls.createdAt}))`;
const openCalls = (tableId: string) => db.select().from(schema.tableCalls)
  .where(and(eq(schema.tableCalls.tableId, tableId), isNull(schema.tableCalls.doneAt), sql`${schema.tableCalls.createdAt} > now() - interval '6 hours'`, stillAsking));

/** One open call of a kind per table; asking again updates what it says. */
async function call(c: { venueId: string; tableId: string; tabId: string | null }, kind: CallKind, note = '') {
  const [had] = (await openCalls(c.tableId)).filter((x) => x.kind === kind && x.tabId === c.tabId);
  if (had) {
    if (note && note !== had.note) await db.update(schema.tableCalls).set({ note }).where(eq(schema.tableCalls.id, had.id));
    return;
  }
  await db.insert(schema.tableCalls).values({ ...c, kind, note });
}

/** The parts of the page that change while the guest sits there. */
async function liveState(token: string) {
  const { table, venue, on, pay, confirm, tab } = await tableFromToken(token);
  const [menu, vendors, calls, bill] = await Promise.all([
    db.select().from(schema.menuItems).where(and(eq(schema.menuItems.venueId, venue.id), eq(schema.menuItems.active, true))),
    db.select().from(schema.vendors).where(eq(schema.vendors.venueId, venue.id)).orderBy(asc(schema.vendors.sort), asc(schema.vendors.name)),
    on ? openCalls(table.id) : [],
    on ? guestBill(tab) : null,
  ]);
  return {
    table, venue, menu, vendors,
    live: {
      on, pay, confirm, seated: !!tab, bill,
      soldOut: menu.filter((m) => !available(m)).map((m) => m.id),
      left: Object.fromEntries(menu.filter((m) => m.stock != null && m.stock > 0 && m.stock <= 5).map((m) => [m.id, m.stock])),
      vendorStatus: Object.fromEntries(vendors.map((v) => [v.id, v.status])),
      calls: calls.filter((c) => c.tabId === (tab?.id ?? null) && (c.kind === 'seat' || c.kind === 'waiter' || c.kind === 'bill')).map((c) => ({ kind: c.kind, note: c.note })),
    },
  };
}

/** What sold most here in the last 30 days, for "Most ordered". */
async function popular(venueId: string) {
  const r = await db.execute(sql`select i.menu_item_id as id, sum(i.qty)::int as n from tab_items i join tabs t on t.id = i.tab_id
    where t.venue_id = ${venueId} and i.status <> 'void' and t.status <> 'void' and i.menu_item_id is not null and i.created_at > now() - interval '30 days'
    group by 1 having sum(i.qty) >= 5 order by n desc limit 6`);
  return (r.rows as { id: string }[]).map((x) => x.id);
}

/** Title and colour of the page before its script runs. */
export async function tableMeta(token: string) {
  const { table, venue } = await tableFromToken(token);
  return { title: `${venue.name} · Table ${table.label}`, color: venue.settings.color ?? '#12153f' };
}

export default async function tableMenu(app: FastifyInstance) {
  /* ---------- table QR codes, for staff to print */
  app.get<{ Params: P }>('/venues/:venueId/table-qr', async (req) => {
    await venueAccess(req, req.params.venueId);
    const seats = await db.select().from(schema.floorItems)
      .where(and(eq(schema.floorItems.venueId, req.params.venueId), inArray(schema.floorItems.kind, ['table', 'sofa']), eq(schema.floorItems.enabled, true)));
    return seats.filter((t) => t.label).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }))
      .map((t) => ({ tableId: t.id, name: t.label, url: tableUrl(t.id) }));
  });

  /* ---------- the guest at the table */
  app.get<{ Params: T }>('/public/table/:token', async (req) => {
    const { table, venue, menu, vendors, live } = await liveState(req.params.token);
    const used = vendors.filter((v) => menu.some((m) => m.vendorId === v.id));
    return {
      venue: {
        name: venue.name, where: venue.settings.where ?? null, logoUrl: venue.logoUrl, photoUrl: venue.photoUrl, color: venue.settings.color ?? null,
        serviceRate: venue.serviceBps / 100, vatRate: venue.vatBps / 100,
      },
      table: { name: table.label },
      vendors: used.map((v) => ({ id: v.id, name: v.name, about: v.about, logoUrl: v.logoUrl, photoUrl: v.photoUrl })),
      menu: menu.sort((a, b) => a.category.localeCompare(b.category) || a.sort - b.sort || a.name.localeCompare(b.name)).map((m) => ({
        id: m.id, category: m.category, name: m.name, description: m.description, price: m.price, options: m.options,
        photoUrl: m.photoUrl, tags: m.tags, vendorId: used.some((v) => v.id === m.vendorId) ? m.vendorId : null,
      })),
      popular: await popular(venue.id),
      ...live,
    };
  });

  app.get<{ Params: T }>('/public/table/:token/live', async (req) => (await liveState(req.params.token)).live);

  /* The guest's order goes to the kitchen and bar on the table's open bill, or waits for the waiter to send it. */
  app.post<{ Params: T }>('/public/table/:token/order', async (req) => {
    const { on, confirm, tab, table } = await tableFromToken(req.params.token);
    if (!on) throw forbidden('Ordering from the table is off. Ask your waiter.');
    if (!tab) throw conflict('Your table is not open yet. Ask a waiter to seat you, then order here.', 'not_seated');
    const b = parse(z.object({ items: z.array(orderLine.extend({ qty: z.number().int().min(1).max(20) })).min(1).max(30) }), req.body);
    if (b.items.reduce((s, i) => s + i.qty, 0) > 60) throw badRequest('That is a big order. Ask your waiter.');
    if (await alreadyDone(req, tab.venueId)) return { ticketNo: null, confirm, bill: await guestBill(tab) };
    limit(`table-order:${tab.id}`, 20, 10 * 60_000, 'Too many orders in a few minutes. Ask your waiter.');
    await addItems(tab, b.items, { userId: null, byGuest: true });
    // Saved from here on: a retry after a lost connection must not order twice.
    await markDone(req, tab.venueId);
    if (confirm) {
      await call({ venueId: tab.venueId, tableId: table.id, tabId: tab.id }, 'order');
      return { ticketNo: null, confirm, bill: await guestBill(tab) };
    }
    const sent = await sendTab(tab);
    return { ticketNo: sent[0]?.ticketNo ?? null, confirm, bill: await guestBill(tab) };
  });

  /* "Come over", "we sat down". */
  app.post<{ Params: T }>('/public/table/:token/call', async (req) => {
    const { on, tab, table } = await tableFromToken(req.params.token);
    if (!on) throw forbidden('Calling from the table is off here');
    limit(`table-call:${table.id}:${clientIp(req)}`, 15, 10 * 60_000, 'Your waiter knows. They are on the way.');
    const b = parse(z.object({ kind: z.enum(['seat', 'waiter']), note: z.string().trim().max(120).default('') }), req.body);
    if (b.kind === 'seat' && tab) throw conflict('Your table is open. You can order now.', 'seated');
    await call({ venueId: table.venueId, tableId: table.id, tabId: tab?.id ?? null }, b.kind, b.note);
    return (await liveState(req.params.token)).live;
  });

  /* "Bring the bill": shows on the floor map like a waiter asked for it, and says how they want to pay. */
  app.post<{ Params: T }>('/public/table/:token/bill', async (req) => {
    const { on, tab, table } = await tableFromToken(req.params.token);
    if (!on || !tab) throw conflict('Ask your waiter for the bill', 'not_seated');
    limit(`table-call:${table.id}:${clientIp(req)}`, 15, 10 * 60_000, 'Your waiter knows. They are on the way.');
    const { method } = parse(z.object({ method: z.enum(['cash', 'card', 'instapay']).optional() }), req.body ?? {});
    const [u] = await db.update(schema.tabs).set({ billRequestedAt: new Date() }).where(eq(schema.tabs.id, tab.id)).returning();
    await call({ venueId: tab.venueId, tableId: table.id, tabId: tab.id }, 'bill', method ? { cash: 'Paying cash', card: 'Bring the card machine', instapay: 'Paying by InstaPay' }[method] : '');
    return { bill: await guestBill(u) };
  });

  /* Pay from the phone (Paymob): the rest of the bill or a share of it, with an optional tip for the waiter. */
  app.post<{ Params: T }>('/public/table/:token/pay', async (req) => {
    const { pay, tab } = await tableFromToken(req.params.token);
    if (!pay) throw forbidden('Paying from the table is off. Ask your waiter.');
    if (!tab) throw conflict('There is no open bill on this table', 'not_seated');
    const { tip, amount } = parse(z.object({ tip: z.number().int().min(0).max(5_000_000).default(0), amount: z.number().int().min(1).optional() }), req.body ?? {});
    const { bill, items } = await billFor(tab);
    if (bill.remaining <= 0) throw conflict('This bill is already paid', 'tab_closed');
    // Paying would close the bill and drop an order the waiter has not sent yet.
    if (items.some((i) => i.status === 'new' && i.byGuest)) throw conflict('Your waiter is still confirming your last order. Try again in a moment.', 'unsent');
    const share = amount ?? bill.remaining;
    if (share > bill.remaining) throw conflict(`Only EGP ${(bill.remaining / 100).toLocaleString('en-US')} is left on this bill`, 'over_pay');
    if (share !== bill.remaining && (share < MIN_SHARE || bill.remaining - share < MIN_SHARE)) throw badRequest('Each share must be at least EGP 10', 'small_share');
    return { amount: share + tip, ...(await payOnline(tab, share, tip, `${config.publicAppUrl}/q/${req.params.token}?paid=1`)) };
  });

  /* ---------- staff: what tables are asking for */
  app.get<{ Params: P }>('/venues/:venueId/table-calls', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId);
    const rows = await db.select({ c: schema.tableCalls, table: schema.floorItems.label, tab: schema.tabs, waiter: schema.users.name }).from(schema.tableCalls)
      .innerJoin(schema.floorItems, eq(schema.floorItems.id, schema.tableCalls.tableId))
      .leftJoin(schema.tabs, eq(schema.tabs.id, schema.tableCalls.tabId))
      .leftJoin(schema.users, eq(schema.users.id, schema.tabs.waiterId))
      .where(and(eq(schema.tableCalls.venueId, req.params.venueId), isNull(schema.tableCalls.doneAt), stillAsking,
        sql`(${schema.tableCalls.createdAt} > now() - interval '6 hours' or ${schema.tableCalls.kind} = 'refund')`))
      .orderBy(asc(schema.tableCalls.createdAt)).limit(100);
    const orderTabs = rows.filter((r) => r.c.kind === 'order').map((r) => r.c.tabId!);
    const waiting = orderTabs.length ? await db.selectDistinct({ tabId: schema.tabItems.tabId }).from(schema.tabItems)
      .where(and(inArray(schema.tabItems.tabId, orderTabs), eq(schema.tabItems.status, 'new'), eq(schema.tabItems.byGuest, true))) : [];
    return rows.filter(({ c, tab }) => {
      if (c.kind === 'refund') return perms.includes('alltables');
      if (tab && tab.status !== 'open') return false;
      if (tab?.waiterId && tab.waiterId !== user.sub && !seesAll(perms)) return false;
      // Answered by itself once the order was sent.
      return c.kind !== 'order' || waiting.some((w) => w.tabId === c.tabId);
    }).map(({ c, table, waiter }) => ({ id: c.id, kind: c.kind, note: c.note, table, tableId: c.tableId, tabId: c.tabId, waiter: waiter ?? null, at: c.createdAt }));
  });

  app.post<{ Params: P & { callId: string } }>('/venues/:venueId/table-calls/:callId/done', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId);
    const [c] = await db.update(schema.tableCalls).set({ doneAt: new Date(), doneBy: user.sub })
      .where(and(eq(schema.tableCalls.id, parse(z.string().uuid(), req.params.callId)), eq(schema.tableCalls.venueId, req.params.venueId))).returning();
    if (!c) throw notFound('Already done');
    return { ok: true };
  });

  /* ---------- vendors */
  const vendor = z.object({
    name: z.string().trim().min(1).max(60), about: z.string().trim().max(120).default(''),
    logoUrl: imageRef.nullable().default(null), photoUrl: imageRef.nullable().default(null), sort: z.number().int().default(0),
  });
  const mine = (p: P & { vendorId: string }) => and(eq(schema.vendors.id, parse(z.string().uuid(), p.vendorId)), eq(schema.vendors.venueId, p.venueId));

  app.get<{ Params: P }>('/venues/:venueId/vendors', async (req) => {
    await venueAccess(req, req.params.venueId);
    return db.select().from(schema.vendors).where(eq(schema.vendors.venueId, req.params.venueId)).orderBy(asc(schema.vendors.sort), asc(schema.vendors.name), desc(schema.vendors.createdAt));
  });

  app.post<{ Params: P }>('/venues/:venueId/vendors', async (req, reply) => {
    await venueAccess(req, req.params.venueId);
    const [v] = await db.insert(schema.vendors).values({ ...parse(vendor, req.body), venueId: req.params.venueId }).returning();
    return reply.code(201).send(v);
  });

  app.patch<{ Params: P & { vendorId: string } }>('/venues/:venueId/vendors/:vendorId', async (req) => {
    await venueAccess(req, req.params.venueId);
    const b = z.object({ name: z.string().trim().min(1).max(60), about: z.string().trim().max(120), logoUrl: imageRef.nullable(), photoUrl: imageRef.nullable(), sort: z.number().int() }).partial();
    const [v] = await db.update(schema.vendors).set(parse(b, req.body)).where(mine(req.params)).returning();
    if (!v) throw notFound('Vendor not found');
    return v;
  });

  /* Open, busy or closed: the kitchen can switch it in the middle of the night. */
  app.post<{ Params: P & { vendorId: string } }>('/venues/:venueId/vendors/:vendorId/status', async (req) => {
    await venueAccess(req, req.params.venueId);
    const { status } = parse(z.object({ status: z.enum(schema.VENDOR_STATUS) }), req.body);
    const [v] = await db.update(schema.vendors).set({ status }).where(mine(req.params)).returning();
    if (!v) throw notFound('Vendor not found');
    return v;
  });

  /* Its items stay on the menu, without a vendor. */
  app.delete<{ Params: P & { vendorId: string } }>('/venues/:venueId/vendors/:vendorId', async (req) => {
    await venueAccess(req, req.params.venueId);
    const [v] = await db.delete(schema.vendors).where(mine(req.params)).returning();
    if (!v) throw notFound('Vendor not found');
    return { ok: true };
  });
}
