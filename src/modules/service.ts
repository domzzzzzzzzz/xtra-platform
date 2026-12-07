/**
 * Service on the floor:
 * - stock: counted items (bottles) come off the menu at 0; restock and the bottles report
 * - team: bills, sales and tips per waiter
 * - table ordering: the QR on each table opens a page where the guest orders and pays
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { parse, venueAccess } from '../lib/http.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { nightOf } from '../lib/dates.js';
import { addItems, alreadyDone, available, billFor, markDone, orderLine, payOnline, sendTab } from './tabs.js';

type P = { venueId: string };
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const night = (col: unknown) => sql`((${col} at time zone 'Africa/Cairo') - interval '6 hours')::date`;

/** A night range from the query: one night (default tonight) or from..to. */
function range(q: { from?: string; to?: string }) {
  const to = parse(ymd.optional(), q.to) ?? nightOf();
  const from = parse(ymd.optional(), q.from) ?? to;
  return from <= to ? { from, to } : { from: to, to: from };
}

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
  return { table: t, venue: v, on: !!opts.on, pay: !!opts.on && !!opts.pay, tab: tab ?? null };
}

/** What the guest sees of their bill: lines, totals and whether it is being paid. */
async function guestBill(tab: typeof schema.tabs.$inferSelect | null) {
  if (!tab) return null;
  const { items, bill } = await billFor(tab);
  const lines: { name: string; extras: string; qty: number; total: number; status: string }[] = [];
  for (const i of items) {
    if (i.status === 'void') continue;
    const extras = (i.options ?? []).map((o) => o.name).join(', ');
    const st = i.status === 'served' ? 'ready' : i.status === 'sent' ? 'preparing' : 'with your waiter';
    const same = lines.find((l) => l.name === i.name && l.extras === extras && l.status === st);
    if (same) { same.qty += i.qty; same.total += i.qty * i.unitPrice; } else lines.push({ name: i.name, extras, qty: i.qty, total: i.qty * i.unitPrice, status: st });
  }
  return { lines, bill, billAsked: !!tab.billRequestedAt };
}

export default async function service(app: FastifyInstance) {
  /* ---------- stock */

  /* Bottles in (restock) or a corrected count. Starts counting an item that was not counted. */
  app.post<{ Params: P & { itemId: string } }>('/venues/:venueId/menu/:itemId/stock', async (req) => {
    const { user } = await venueAccess(req, req.params.venueId);
    const b = parse(z.object({ add: z.number().int().min(-100000).max(100000).optional(), set: z.number().int().min(0).max(100000).nullable().optional() })
      .refine((x) => x.add != null || x.set !== undefined, 'Say how many'), req.body);
    const [m] = await db.select().from(schema.menuItems).where(and(eq(schema.menuItems.id, req.params.itemId), eq(schema.menuItems.venueId, req.params.venueId)));
    if (!m) throw notFound('Menu item not found');
    if (b.set === null) {
      const [u] = await db.update(schema.menuItems).set({ stock: null }).where(eq(schema.menuItems.id, m.id)).returning();
      return u;
    }
    const [u] = await db.update(schema.menuItems)
      .set({ stock: b.set != null ? b.set : sql`greatest(0, coalesce(${schema.menuItems.stock}, 0) + ${b.add!})` })
      .where(eq(schema.menuItems.id, m.id)).returning();
    const change = (u.stock ?? 0) - (m.stock ?? 0);
    if (change) await db.insert(schema.stockMoves).values({
      venueId: m.venueId, menuItemId: m.id, kind: b.set != null ? 'count' : 'restock', change, after: u.stock ?? 0, by: user.sub,
    });
    return u;
  });

  /* The bottles report: per counted item, sold and restocked in the range, and what is left now. */
  app.get<{ Params: P; Querystring: { from?: string; to?: string } }>('/venues/:venueId/menu/stock', async (req) => {
    await venueAccess(req, req.params.venueId);
    const { from, to } = range(req.query);
    const items = await db.select().from(schema.menuItems)
      .where(and(eq(schema.menuItems.venueId, req.params.venueId), sql`(${schema.menuItems.stock} is not null or ${schema.menuItems.bottle})`))
      .orderBy(asc(schema.menuItems.category), asc(schema.menuItems.name));
    const sold = await db.execute(sql`select i.menu_item_id as id, sum(i.qty)::int as qty, sum(i.qty * i.unit_price)::int as total
      from tab_items i join tabs t on t.id = i.tab_id
      where t.venue_id = ${req.params.venueId} and i.status <> 'void' and t.status <> 'void'
        and ${night(sql`i.created_at`)} between ${from} and ${to} group by i.menu_item_id`);
    const moves = await db.execute(sql`select menu_item_id as id, kind, sum(change)::int as n from stock_moves
      where venue_id = ${req.params.venueId} and ${night(sql`created_at`)} between ${from} and ${to} group by menu_item_id, kind`);
    const S = new Map((sold.rows as any[]).map((r) => [r.id, r]));
    const M = moves.rows as any[];
    const rows = items.map((m) => ({
      id: m.id, name: m.name, category: m.category, bottle: m.bottle, price: m.price, active: m.active,
      sold: Number(S.get(m.id)?.qty ?? 0), sales: Number(S.get(m.id)?.total ?? 0),
      restocked: M.filter((x) => x.id === m.id && x.kind === 'restock').reduce((s, x) => s + Number(x.n), 0),
      corrected: M.filter((x) => x.id === m.id && x.kind === 'count').reduce((s, x) => s + Number(x.n), 0),
      left: m.stock,
    }));
    return {
      from, to, rows,
      totals: { sold: rows.reduce((s, r) => s + r.sold, 0), sales: rows.reduce((s, r) => s + r.sales, 0), out: rows.filter((r) => r.left === 0).length, low: rows.filter((r) => r.left != null && r.left > 0 && r.left <= 3).length },
    };
  });

  /* ---------- team: bills, sales and tips per waiter */
  app.get<{ Params: P; Querystring: { from?: string; to?: string } }>('/venues/:venueId/team', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId);
    const { from, to } = range(req.query);
    const everyone = perms.includes('reports');
    const res = await db.execute(sql`
      with bills as (
        select t.id, coalesce(t.waiter_id, t.opened_by) as who, t.total, t.party_size,
          (select coalesce(sum(p.tip), 0) from tab_payments p where p.tab_id = t.id) as tip,
          extract(epoch from (t.paid_at - t.created_at)) / 60 as minutes
        from tabs t where t.venue_id = ${req.params.venueId} and t.status = 'paid' and ${night(sql`t.paid_at`)} between ${from} and ${to}
      ), voids as (
        select i.added_by as who, count(*)::int as n, sum(i.qty * i.unit_price)::int as total from tab_items i join tabs t on t.id = i.tab_id
        where t.venue_id = ${req.params.venueId} and i.status = 'void' and i.sent_at is not null and ${night(sql`i.created_at`)} between ${from} and ${to}
        group by i.added_by
      )
      select b.who as "userId", u.name, count(*)::int as bills, coalesce(sum(b.total), 0)::int as sales, coalesce(sum(b.tip), 0)::int as tips,
        coalesce(sum(b.party_size), 0)::int as guests, coalesce(round(avg(b.minutes)), 0)::int as "avgMinutes",
        coalesce(max(v.n), 0)::int as voids, coalesce(max(v.total), 0)::int as "voidTotal"
      from bills b left join users u on u.id = b.who left join voids v on v.who = b.who
      ${everyone ? sql`` : sql`where b.who = ${user.sub}`}
      group by b.who, u.name order by sales desc`);
    const roles = await db.select({ userId: schema.venueStaff.userId, role: schema.venueStaff.role, custom: schema.venueRoles.name })
      .from(schema.venueStaff).leftJoin(schema.venueRoles, eq(schema.venueRoles.id, schema.venueStaff.roleId))
      .where(eq(schema.venueStaff.venueId, req.params.venueId));
    const rows = (res.rows as any[]).map((r) => {
      const ro = roles.find((x) => x.userId === r.userId);
      return { ...r, name: r.name ?? 'Unknown', role: ro?.custom ?? ro?.role ?? null, avgBill: r.bills ? Math.round(r.sales / r.bills) : 0 };
    });
    return {
      from, to, everyone, rows,
      totals: { bills: rows.reduce((s, r) => s + r.bills, 0), sales: rows.reduce((s, r) => s + r.sales, 0), tips: rows.reduce((s, r) => s + r.tips, 0) },
    };
  });

  /* ---------- table QR codes, for staff to print */
  app.get<{ Params: P }>('/venues/:venueId/table-qr', async (req) => {
    await venueAccess(req, req.params.venueId);
    const tables = await db.select().from(schema.floorItems)
      .where(and(eq(schema.floorItems.venueId, req.params.venueId), eq(schema.floorItems.kind, 'table'), eq(schema.floorItems.enabled, true)))
      .orderBy(asc(schema.floorItems.label));
    const sofas = await db.select().from(schema.floorItems)
      .where(and(eq(schema.floorItems.venueId, req.params.venueId), eq(schema.floorItems.kind, 'sofa'), eq(schema.floorItems.enabled, true)));
    return [...tables, ...sofas].filter((t) => t.label).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }))
      .map((t) => ({ tableId: t.id, name: t.label, url: tableUrl(t.id) }));
  });

  /* ---------- the guest at the table */
  app.get<{ Params: { token: string } }>('/public/table/:token', async (req) => {
    const { table, venue, on, pay, tab } = await tableFromToken(req.params.token);
    const menu = on ? await db.select().from(schema.menuItems).where(eq(schema.menuItems.venueId, venue.id))
      .orderBy(asc(schema.menuItems.category), asc(schema.menuItems.sort), asc(schema.menuItems.name)) : [];
    return {
      venue: { name: venue.name, logoUrl: venue.logoUrl, color: venue.settings.color ?? null, serviceRate: venue.serviceBps / 100, vatRate: venue.vatBps / 100 },
      table: { name: table.label },
      on, pay, seated: !!tab,
      menu: menu.filter(available).map((m) => ({ id: m.id, category: m.category, name: m.name, description: m.description, price: m.price, options: m.options })),
      bill: on ? await guestBill(tab) : null,
    };
  });

  /* The guest's order goes straight to the kitchen and bar, on the table's open bill. */
  app.post<{ Params: { token: string } }>('/public/table/:token/order', async (req) => {
    const { on, tab } = await tableFromToken(req.params.token);
    if (!on) throw forbidden('Ordering from the table is off. Ask your waiter.');
    if (!tab) throw conflict('Your table is not open yet. Ask a waiter to seat you, then order here.', 'not_seated');
    const b = parse(z.object({ items: z.array(orderLine.extend({ qty: z.number().int().min(1).max(20) })).min(1).max(30) }), req.body);
    if (b.items.reduce((s, i) => s + i.qty, 0) > 60) throw badRequest('That is a big order. Ask your waiter.');
    if (!(await alreadyDone(req, tab.venueId))) {
      await addItems(tab, b.items, { userId: null, byGuest: true });
      const sent = await sendTab(tab);
      await markDone(req, tab.venueId);
      return { ticketNo: sent[0]?.ticketNo ?? null, bill: await guestBill(tab) };
    }
    return { ticketNo: null, bill: await guestBill(tab) };
  });

  /* "Bring the bill": shows on the floor map like a waiter asked for it. */
  app.post<{ Params: { token: string } }>('/public/table/:token/bill', async (req) => {
    const { on, tab } = await tableFromToken(req.params.token);
    if (!on || !tab) throw conflict('Ask your waiter for the bill', 'not_seated');
    const [u] = await db.update(schema.tabs).set({ billRequestedAt: new Date() }).where(eq(schema.tabs.id, tab.id)).returning();
    return { bill: await guestBill(u) };
  });

  /* Pay the rest of the bill from the phone (Paymob), with an optional tip for the waiter. */
  app.post<{ Params: { token: string } }>('/public/table/:token/pay', async (req) => {
    const { pay, tab } = await tableFromToken(req.params.token);
    if (!pay) throw forbidden('Paying from the table is off. Ask your waiter.');
    if (!tab) throw conflict('There is no open bill on this table', 'not_seated');
    const { tip } = parse(z.object({ tip: z.number().int().min(0).max(5_000_000).default(0) }), req.body ?? {});
    const { bill } = await billFor(tab);
    if (bill.remaining <= 0) throw conflict('This bill is already paid', 'tab_closed');
    return { amount: bill.remaining + tip, ...(await payOnline(tab, bill.remaining, tip, `${config.publicAppUrl}/q/${req.params.token}?paid=1`)) };
  });
}
