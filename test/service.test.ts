import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../src/db/index.js';
import { freshApp, client } from './helpers.js';
import { tableToken } from '../src/modules/table-menu.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '';
let owner = '', omar = '', mona = '';
const v = () => `/api/venues/${venueId}`;
const ids: Record<string, string> = {};
const as = (t: string) => { api.setToken(t); return api; };

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  const r = await api.post('/api/admin/venues', { name: 'Service Test', owner: { name: 'Owner', email: 'owner@s.eg', password: 'password1' } });
  venueId = r.body.venue.id;
  owner = (await api.login('owner@s.eg', 'password1')).body.token;
  const floor = await api.put(`${v()}/floor`, { items: [
    { ref: 'z1', kind: 'zone', label: 'Main', x: 0, y: 0, w: 600, h: 400, minSpend: 0, deposit: 0 },
    { ref: 't1', kind: 'table', shape: 'round', label: 'T1', x: 50, y: 50, w: 1, h: 1, seats: 4 },
    { ref: 't2', kind: 'table', shape: 'round', label: 'T2', x: 200, y: 50, w: 1, h: 1, seats: 4 },
    { ref: 't3', kind: 'table', shape: 'round', label: 'T3', x: 350, y: 50, w: 1, h: 1, seats: 4 },
  ] });
  for (const t of floor.body) if (t.kind === 'table') ids[t.label] = t.id;
  ids.mojito = (await api.post(`${v()}/menu`, { category: 'Drinks', name: 'Mojito', price: 20000 })).body.id;
  ids.goose = (await api.post(`${v()}/menu`, { category: 'Bottles', name: 'Grey Goose', price: 900000, stock: 2, bottle: true })).body.id;
  for (const [name, email] of [['Omar', 'omar@s.eg'], ['Mona', 'mona@s.eg']]) {
    expect((await api.post(`${v()}/staff`, { name, email, password: 'password1', role: 'waiter' })).status).toBe(201);
  }
  omar = (await api.login('omar@s.eg', 'password1')).body.token;
  mona = (await api.login('mona@s.eg', 'password1')).body.token;
  api.setToken(owner);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('stock', () => {
  it('takes bottles off the stock, refuses the third and hides the item at 0', async () => {
    ids.tab1 = (await as(owner).post(`${v()}/tabs`, { tableId: ids.T1, partySize: 2 })).body.id;
    const one = await api.post(`${v()}/tabs/${ids.tab1}/items`, { items: [{ menuItemId: ids.goose, qty: 1 }] });
    expect(one.status).toBe(200);
    const two = await api.post(`${v()}/tabs/${ids.tab1}/items`, { items: [{ menuItemId: ids.goose, qty: 2 }] });
    expect(two.status).toBe(409);
    expect(two.body.message).toBe('Only 1 Grey Goose left');
    await api.post(`${v()}/tabs/${ids.tab1}/items`, { items: [{ menuItemId: ids.goose, qty: 1 }] });
    const menu = (await api.get(`${v()}/menu`)).body;
    expect(menu.find((m: any) => m.id === ids.goose).stock).toBe(0);
    const out = await api.post(`${v()}/tabs/${ids.tab1}/items`, { items: [{ menuItemId: ids.goose, qty: 1 }] });
    expect(out.body.error).toBe('sold_out');
  });

  it('gives a removed bottle back, restocks, and reports bottles', async () => {
    await api.post(`${v()}/tabs/${ids.tab1}/remove`, { menuItemId: ids.goose });
    expect((await api.get(`${v()}/menu`)).body.find((m: any) => m.id === ids.goose).stock).toBe(1);
    const re = await api.post(`${v()}/menu/${ids.goose}/stock`, { add: 6 });
    expect(re.body.stock).toBe(7);
    const rep = await api.get(`${v()}/menu/stock`);
    expect(rep.status).toBe(200);
    const row = rep.body.rows.find((r: any) => r.id === ids.goose);
    expect(row).toMatchObject({ sold: 1, restocked: 6, left: 7, bottle: true });
    expect(rep.body.rows.some((r: any) => r.id === ids.mojito)).toBe(false);
  });
});

describe('waiters and tips', () => {
  it('a waiter sees and serves only their own tables', async () => {
    ids.tabO = (await as(omar).post(`${v()}/tabs`, { tableId: ids.T2, partySize: 3 })).body.id;
    expect((await api.post(`${v()}/tabs/${ids.tabO}/items`, { items: [{ menuItemId: ids.mojito, qty: 3 }] })).status).toBe(200);
    // Mona can see the table is taken on the floor, but not its order.
    const list = (await as(mona).get(`${v()}/tabs`)).body;
    const t = list.find((x: any) => x.id === ids.tabO);
    expect(t.mine).toBe(false);
    expect(t.items).toEqual([]);
    expect(t.waiterName).toBe('Omar');
    const no = await api.post(`${v()}/tabs/${ids.tabO}/items`, { items: [{ menuItemId: ids.mojito, qty: 1 }] });
    expect(no.status).toBe(403);
    expect(no.body.message).toContain("Omar's table");
    // The owner opened T1, so nobody looks after it yet: Mona takes it by ordering.
    expect(list.find((x: any) => x.id === ids.tab1).mine).toBe(true);
    await api.post(`${v()}/tabs/${ids.tab1}/items`, { items: [{ menuItemId: ids.mojito, qty: 1 }] });
    expect((await as(omar).get(`${v()}/tabs/${ids.tab1}`)).status).toBe(403);
    // The owner moves T1 to Omar.
    const omarId = (await as(omar).get('/api/auth/me')).body.user.id;
    const mv = await as(owner).post(`${v()}/tabs/${ids.tab1}/waiter`, { userId: omarId });
    expect(mv.body).toMatchObject({ id: ids.tab1 });
    expect((await as(omar).get(`${v()}/tabs/${ids.tab1}`)).status).toBe(200);
    expect((await as(mona).post(`${v()}/tabs/${ids.tab1}/waiter`, { userId: null })).status).toBe(403);
  });

  it('takes a tip with the payment and reports sales and tips per waiter', async () => {
    const pay = await as(omar).post(`${v()}/tabs/${ids.tabO}/pay`, { method: 'cash', tip: 5000 });
    expect(pay.status).toBe(200);
    const half = await api.post(`${v()}/tabs/${ids.tab1}/payments`, { method: 'card', amount: 100000, tip: 2000 });
    expect(half.status).toBe(200);
    const team = (await as(owner).get(`${v()}/team`)).body;
    const o = team.rows.find((r: any) => r.name === 'Omar');
    expect(o.bills).toBe(1);
    expect(o.tips).toBe(5000);
    expect(o.sales).toBeGreaterThan(60000);
    // A waiter only sees their own line.
    const mine = (await as(mona).get(`${v()}/team`)).body;
    expect(mine.everyone).toBe(false);
    expect(mine.rows.every((r: any) => r.name === 'Mona')).toBe(true);
    const sh = (await as(owner).get(`${v()}/shift`)).body;
    expect(sh.tips.byMethod).toEqual({ cash: 5000, card: 2000 });
  });

  it('lists paid bills to print again, and waiters only get their own', async () => {
    const all = (await as(owner).get(`${v()}/tabs/history`)).body;
    expect(all.length).toBe(1);
    expect((await api.get(`${v()}/tabs/history?night=${all[0].paidAt ? new Date(Date.now() - 6 * 3600e3).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }) : ''}`)).body.length).toBe(1);
    expect(all[0]).toMatchObject({ table: 'T2', waiter: 'Omar', tip: 5000, number: 1 });
    expect((await api.get(`${v()}/tabs/history?q=t2`)).body.length).toBe(1);
    expect((await as(mona).get(`${v()}/tabs/history`)).body.length).toBe(0);
    expect((await as(mona).get(`${v()}/tabs/${ids.tabO}/receipt`)).status).toBe(403);
    expect((await as(omar).get(`${v()}/tabs/${ids.tabO}/receipt`)).status).toBe(200);
  });

  it('does a request sent twice with the same key only once', async () => {
    const h = { authorization: `Bearer ${owner}`, 'idempotency-key': 'offline-123456' };
    for (let i = 0; i < 2; i++) {
      await app.inject({ method: 'POST', url: `${v()}/tabs/${ids.tab1}/items`, headers: h, payload: { items: [{ menuItemId: ids.mojito, qty: 2 }] } });
    }
    const t = (await as(owner).get(`${v()}/tabs/${ids.tab1}`)).body;
    expect(t.items.filter((i: any) => i.menuItemId === ids.mojito).reduce((s: number, i: any) => s + i.qty, 0)).toBe(3);
  });
});

describe('ordering from the table QR', () => {
  it('is off until the venue switches it on', async () => {
    const tok = tableToken(ids.T3);
    const r = await api.get(`/api/public/table/${tok}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ on: false, table: { name: 'T3' } });
    // The menu still shows, there is just no ordering.
    expect(r.body.menu.length).toBe(2);
    expect((await api.post(`/api/public/table/${tok}/order`, { items: [{ menuItemId: ids.mojito, qty: 1 }] })).status).toBe(403);
    expect((await api.get(`/api/public/table/${ids.T3}.bad`)).status).toBe(404);
    const qr = (await as(owner).get(`${v()}/table-qr`)).body;
    expect(qr.map((x: any) => x.name)).toEqual(['T1', 'T2', 'T3']);
    expect(qr[2].url).toContain(`/q/${tok}`);
  });

  it('orders to the kitchen once seated, asks for the bill and pays online with a tip', async () => {
    await as(owner).patch(v(), { settings: { tableOrdering: { on: true, pay: true } } });
    const tok = tableToken(ids.T3);
    const page = (await api.get(`/api/public/table/${tok}`)).body;
    expect(page.on).toBe(true);
    expect(page.seated).toBe(false);
    expect(page.menu.map((m: any) => m.name).sort()).toEqual(['Grey Goose', 'Mojito']);
    const early = await api.post(`/api/public/table/${tok}/order`, { items: [{ menuItemId: ids.mojito, qty: 1 }] });
    expect(early.body.error).toBe('not_seated');
    const tab = (await api.post(`${v()}/tabs`, { tableId: ids.T3, partySize: 2 })).body.id;
    const o = await app.inject({ method: 'POST', url: `/api/public/table/${tok}/order`, headers: { 'idempotency-key': 'guest-key-1234' }, payload: { items: [{ menuItemId: ids.mojito, qty: 2 }] } });
    expect(o.statusCode).toBe(200);
    expect(o.json().ticketNo).toBeGreaterThan(0);
    expect(o.json().bill.lines[0]).toMatchObject({ name: 'Mojito', qty: 2 });
    expect(o.json().bill.orders[0]).toMatchObject({ status: 'preparing' });
    const k = (await api.get(`${v()}/kitchen`)).body;
    expect(k.open.some((t: any) => t.tabId === tab)).toBe(true);
    expect((await api.post(`/api/public/table/${tok}/bill`, {})).body.bill.billAsked).toBe(true);
    const pay = await api.post(`/api/public/table/${tok}/pay`, { tip: 3000 });
    expect(pay.status).toBe(200);
    const total = (await api.get(`${v()}/tabs/${tab}`)).body.bill.total;
    expect(pay.body.amount).toBe(total + 3000);
    await app.inject({ method: 'POST', url: `/dev/pay/${pay.body.paymentId}`, payload: { result: 'paid' } });
    const after = (await api.get(`${v()}/tabs/${tab}`)).body;
    expect(after.status).toBe('paid');
    expect(after.payments[0]).toMatchObject({ method: 'paymob', amount: total, tip: 3000 });
  });
});
