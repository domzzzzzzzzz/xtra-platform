/**
 * F&B: one night of food and drinks for the manager. Every order with where it
 * came from (a waiter or the QR on the table) and where it is now, what sells,
 * and what each vendor sold. A night runs until 6 AM in Cairo.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { parse, venueAccess } from '../lib/http.js';
import { nightOf } from '../lib/dates.js';

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
type Status = 'waiting' | 'preparing' | 'ready';
type Row = {
  tab_id: string; ticket_no: number | null; at: string; ready_at: string | null; status: string; name: string; qty: number; amount: number;
  by_guest: boolean; menu_item_id: string | null; photo: string | null; vendor_id: string | null; vendor: string | null;
  open: boolean; table: string | null; guest: string | null; waiter: string | null;
};

export default async function fnb(app: FastifyInstance) {
  app.get<{ Params: { venueId: string }; Querystring: { night?: string } }>('/venues/:venueId/fnb', async (req) => {
    const { venueId } = req.params;
    await venueAccess(req, venueId);
    const night = parse(ymd.optional(), req.query.night) ?? nightOf(new Date());
    // Items a waiter is still typing are not an order yet; a guest's unsent ones are waiting to be confirmed.
    const r = await db.execute(sql`select i.tab_id, i.ticket_no, coalesce(i.sent_at, i.created_at) as at, i.ready_at, i.status, i.name, i.qty, i.qty * i.unit_price as amount,
        i.by_guest, i.menu_item_id, m.photo_url as photo, i.vendor_id, v.name as vendor, t.status = 'open' as open, f.label as table,
        coalesce(nullif(trim(g.first_name || ' ' || g.last_name), ''), t.guest_name) as guest, u.name as waiter
      from tab_items i join tabs t on t.id = i.tab_id
        left join menu_items m on m.id = i.menu_item_id left join vendors v on v.id = i.vendor_id
        left join floor_items f on f.id = t.table_id left join guests g on g.id = t.guest_id
        left join users u on u.id = coalesce(i.added_by, t.waiter_id)
      where t.venue_id = ${venueId} and t.status <> 'void' and i.status <> 'void' and (i.status <> 'new' or (i.by_guest and t.status = 'open'))
        and ((coalesce(i.sent_at, i.created_at) at time zone 'Africa/Cairo') - interval '6 hours')::date = ${night}
      order by i.created_at, i.id`);
    const rows = r.rows as unknown as Row[];

    type Order = { key: string; tabId: string; no: number | null; at: Date; readyAt: number; status: Status; table: string | null; guest: string | null; waiter: string | null; byGuest: boolean; open: boolean; total: number; items: { name: string; qty: number }[]; st: Status[] };
    const orders = new Map<string, Order>();
    const items = new Map<string, { id: string | null; name: string; photoUrl: string | null; qty: number; total: number }>();
    const vendors = new Map<string, { id: string; name: string; qty: number; total: number }>();
    for (const i of rows) {
      const qty = Number(i.qty), amount = Number(i.amount), key = `${i.tab_id}:${i.ticket_no ?? 'new'}`;
      let o = orders.get(key);
      if (!o) orders.set(key, o = { key, tabId: i.tab_id, no: i.ticket_no, at: new Date(i.at), readyAt: 0, status: 'ready', table: i.table, guest: i.guest, waiter: null, byGuest: false, open: i.open, total: 0, items: [], st: [] });
      if (i.by_guest) o.byGuest = true; else o.waiter ??= i.waiter;
      o.total += amount;
      if (i.ready_at) o.readyAt = Math.max(o.readyAt, +new Date(i.ready_at));
      o.st.push(i.status === 'served' ? 'ready' : i.status === 'sent' ? 'preparing' : 'waiting');
      const line = o.items.find((x) => x.name === i.name);
      if (line) line.qty += qty; else o.items.push({ name: i.name, qty });
      const ik = i.menu_item_id ?? i.name, it = items.get(ik);
      if (it) { it.qty += qty; it.total += amount; } else items.set(ik, { id: i.menu_item_id, name: i.name, photoUrl: i.photo, qty, total: amount });
      if (i.vendor_id) {
        const v = vendors.get(i.vendor_id);
        if (v) { v.qty += qty; v.total += amount; } else vendors.set(i.vendor_id, { id: i.vendor_id, name: i.vendor ?? '', qty, total: amount });
      }
    }
    const list = [...orders.values()].sort((a, b) => +b.at - +a.at);
    // A bill closed before anyone tapped Ready: the food is long out.
    for (const o of list) o.status = !o.open ? 'ready' : o.st.includes('waiting') ? 'waiting' : o.st.includes('preparing') ? 'preparing' : 'ready';
    const timed = list.filter((o) => o.no != null && o.readyAt && o.st.every((s) => s === 'ready'));
    return {
      night,
      totals: {
        orders: list.length, byGuest: list.filter((o) => o.byGuest).length, sales: list.reduce((s, o) => s + o.total, 0),
        minutes: timed.length ? Math.round(timed.reduce((s, o) => s + (o.readyAt - +o.at), 0) / timed.length / 60_000) : null,
      },
      orders: list.map(({ st: _st, readyAt: _r, ...o }) => o),
      items: [...items.values()].sort((a, b) => b.qty - a.qty || b.total - a.total).slice(0, 8),
      vendors: [...vendors.values()].sort((a, b) => b.total - a.total),
    };
  });
}
