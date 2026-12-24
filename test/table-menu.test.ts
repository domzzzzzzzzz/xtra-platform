import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../src/db/index.js';
import { freshApp, client } from './helpers.js';
import { tableToken } from '../src/modules/table-menu.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let guest: ReturnType<typeof client>;
let owner = '', omar = '', mona = '', venueId = '';
const ids: Record<string, string> = {};
const v = () => `/api/venues/${venueId}`;
const q = (t: string, p = '') => `/api/public/table/${tableToken(ids[t])}${p}`;
const as = (t: string) => { api.setToken(t); return api; };
const pay = async (t: string, body: object) => {
  const r = await guest.post(q(t, '/pay'), body);
  expect(r.status).toBe(200);
  return r.body as { paymentId: string; amount: number };
};
const settle = (id: string) => app.inject({ method: 'POST', url: `/dev/pay/${id}`, payload: { result: 'paid' } });

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  guest = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Tent', owner: { name: 'Owner', email: 'owner@t.eg', password: 'password1' } })).body.venue.id;
  owner = (await api.login('owner@t.eg', 'password1')).body.token;
  const floor = await api.put(`${v()}/floor`, { items: ['T1', 'T2', 'T3', 'T4'].map((label, i) => ({ ref: label, kind: 'table', shape: 'round', label, x: 50 + i * 100, y: 50, w: 1, h: 1, seats: 4 })) });
  for (const t of floor.body) ids[t.label] = t.id;
  for (const n of ['omar', 'mona']) await api.post(`${v()}/staff`, { name: n, email: `${n}@t.eg`, password: 'password1', role: 'waiter' });
  omar = (await api.login('omar@t.eg', 'password1')).body.token;
  mona = (await api.login('mona@t.eg', 'password1')).body.token;
  await as(owner).patch(v(), { settings: { tableOrdering: { on: true, pay: true } } });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('menu and vendors', () => {
  it('shows photos, tags, vendors and sold out items', async () => {
    ids.grill = (await api.post(`${v()}/vendors`, { name: 'Grill' })).body.id;
    ids.shisha = (await api.post(`${v()}/vendors`, { name: 'Shisha' })).body.id;
    ids.kofta = (await api.post(`${v()}/menu`, { category: 'Mains', name: 'Kofta', price: 30000, station: 'kitchen', vendorId: ids.grill, photoUrl: 'https://x.test/k.jpg', tags: ['spicy'] })).body.id;
    ids.apple = (await api.post(`${v()}/menu`, { category: 'Shisha', name: 'Apple', price: 20000, vendorId: ids.shisha, stock: 0 })).body.id;
    ids.water = (await api.post(`${v()}/menu`, { category: 'Drinks', name: 'Water', price: 5000 })).body.id;
    expect((await api.post(`${v()}/menu`, { category: 'X', name: 'X', price: 1, vendorId: venueId })).status).toBe(400);
    const p = (await guest.get(q('T1'))).body;
    expect(p.vendors.map((x: any) => x.name)).toEqual(['Grill', 'Shisha']);
    expect(p.menu.find((m: any) => m.id === ids.kofta)).toMatchObject({ photoUrl: 'https://x.test/k.jpg', tags: ['spicy'], vendorId: ids.grill });
    expect(p.soldOut).toEqual([ids.apple]);
  });

  it('stops guest orders at a closed vendor, and gives each vendor its own kitchen ticket', async () => {
    const tab = (await api.post(`${v()}/tabs`, { tableId: ids.T1, partySize: 2 })).body.id;
    expect((await as(omar).post(`${v()}/vendors/${ids.grill}/status`, { status: 'closed' })).status).toBe(200);
    expect((await api.patch(`${v()}/vendors/${ids.grill}`, { name: 'Mine' })).status).toBe(403);
    const no = await guest.post(q('T1', '/order'), { items: [{ menuItemId: ids.kofta, qty: 1 }] });
    expect(no.body.error).toBe('vendor_closed');
    await api.post(`${v()}/vendors/${ids.grill}/status`, { status: 'open' });
    const ok = await guest.post(q('T1', '/order'), { items: [{ menuItemId: ids.kofta, qty: 1 }, { menuItemId: ids.water, qty: 2 }] });
    expect(ok.status).toBe(200);
    const k = (await as(owner).get(`${v()}/kitchen?vendor=${ids.grill}`)).body.open;
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ vendor: 'Grill', byGuest: true, tabId: tab });
    await api.post(`${v()}/kitchen/${k[0].ticketNo}/ready`, { station: 'kitchen', vendorId: ids.grill });
    const o = (await guest.get(q('T1', '/live'))).body.bill.orders[0];
    expect(o.status).toBe('preparing');
    expect(o.items.map((i: any) => [i.name, i.status])).toEqual([['Kofta', 'ready'], ['Water', 'preparing']]);
  });
});

describe('calling staff', () => {
  it('asks to be seated, and the call answers itself once the table opens', async () => {
    for (let i = 0; i < 2; i++) expect((await guest.post(q('T2', '/call'), { kind: 'seat' })).body.calls).toEqual([{ kind: 'seat', note: '' }]);
    expect((await as(owner).get(`${v()}/table-calls`)).body).toMatchObject([{ kind: 'seat', table: 'T2' }]);
    const first = (await as(owner).post(`${v()}/tabs`, { tableId: ids.T2, partySize: 2 })).body.id;
    expect((await api.get(`${v()}/table-calls`)).body).toEqual([]);
    // It stays answered after that bill is paid and the table is free again.
    await api.post(`${v()}/tabs/${first}/pay`, { method: 'cash' });
    expect((await api.get(`${v()}/table-calls`)).body).toEqual([]);
    expect((await guest.get(q('T2', '/live'))).body.calls).toEqual([]);
    await as(omar).post(`${v()}/tabs`, { tableId: ids.T2, partySize: 2 });
  });

  it('goes to the table\'s own waiter and managers only, until done', async () => {
    await guest.post(q('T2', '/call'), { kind: 'waiter', note: 'Water' });
    await guest.post(q('T2', '/bill'), { method: 'card' });
    expect((await as(mona).get(`${v()}/table-calls`)).body).toEqual([]);
    const mine = (await as(omar).get(`${v()}/table-calls`)).body;
    expect(mine.map((c: any) => [c.kind, c.note])).toEqual([['waiter', 'Water'], ['bill', 'Bring the card machine']]);
    for (const c of mine) await api.post(`${v()}/table-calls/${c.id}/done`);
    expect((await api.get(`${v()}/table-calls`)).body).toEqual([]);
    expect((await guest.get(q('T2', '/live'))).body.calls).toEqual([]);
  });

  it('holds guest orders for the waiter when the venue wants that', async () => {
    await as(owner).patch(v(), { settings: { tableOrdering: { on: true, pay: true, confirm: true } } });
    const o = await guest.post(q('T2', '/order'), { items: [{ menuItemId: ids.water, qty: 1 }] });
    expect(o.body).toMatchObject({ ticketNo: null, confirm: true });
    expect(o.body.bill.orders[0].status).toBe('waiting');
    expect((await guest.post(q('T2', '/pay'), {})).body.error).toBe('unsent');
    const c = (await api.get(`${v()}/table-calls`)).body;
    expect(c).toMatchObject([{ kind: 'order', table: 'T2' }]);
    await api.post(`${v()}/tabs/${c[0].tabId}/send`);
    expect((await api.get(`${v()}/table-calls`)).body).toEqual([]);
    await as(owner).patch(v(), { settings: { tableOrdering: { on: true, pay: true } } });
  });
});

describe('sharing the bill online', () => {
  const open = async (t: string) => {
    const tab = (await as(owner).post(`${v()}/tabs`, { tableId: ids[t], partySize: 2 })).body.id as string;
    await guest.post(q(t, '/order'), { items: [{ menuItemId: ids.kofta, qty: 2 }] });
    return { tab, total: (await guest.get(q(t, '/live'))).body.bill.bill.remaining as number };
  };

  it('takes a share with its tip, keeps the bill open, and closes it with the last share', async () => {
    const { tab, total } = await open('T3');
    expect((await guest.post(q('T3', '/pay'), { amount: total + 1 })).body.error).toBe('over_pay');
    expect((await guest.post(q('T3', '/pay'), { amount: 100 })).body.error).toBe('small_share');
    const half = Math.round(total / 2);
    const a = await pay('T3', { amount: half, tip: 2000 });
    expect(a.amount).toBe(half + 2000);
    await settle(a.paymentId);
    expect((await guest.get(q('T3', '/live'))).body.bill.bill).toMatchObject({ paid: half, remaining: total - half });
    await settle((await pay('T3', {})).paymentId);
    const t = (await as(owner).get(`${v()}/tabs/${tab}`)).body;
    expect(t.status).toBe('paid');
    expect(t.total).toBe(total);
    expect(t.payments.map((p: any) => [p.amount, p.tip])).toEqual([[half, 2000], [total - half, 0]]);
  });

  it('never closes a bill that grew after checkout opened, and flags what was paid twice', async () => {
    const { tab, total } = await open('T4');
    const one = await pay('T4', {}), two = await pay('T4', { tip: 500 });
    await guest.post(q('T4', '/order'), { items: [{ menuItemId: ids.water, qty: 1 }] });
    await settle(one.paymentId);
    const mid = (await as(owner).get(`${v()}/tabs/${tab}`)).body;
    expect(mid.status).toBe('open');
    const rest = mid.bill.remaining;
    expect(rest).toBeGreaterThan(0);
    await settle(two.paymentId);
    const end = (await api.get(`${v()}/tabs/${tab}`)).body;
    expect(end.status).toBe('paid');
    expect(end.payments.map((p: any) => [p.amount, p.tip])).toEqual([[total, 0], [rest, 500]]);
    const c = (await api.get(`${v()}/table-calls`)).body;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: 'refund', table: 'T4' });
    expect(c[0].note).toContain(((total - rest) / 100).toLocaleString('en-US'));
  });
});

describe('the F&B screen', () => {
  it('lists the night, where each order came from and what sells', async () => {
    const r = await as(owner).get(`${v()}/fnb`);
    expect(r.status).toBe(200);
    const o = r.body.orders.find((x: any) => x.table === 'T1' && x.items.some((i: any) => i.name === 'Kofta'));
    expect(o).toMatchObject({ byGuest: true });
    expect(r.body.totals.orders).toBe(r.body.orders.length);
    expect(r.body.totals.byGuest).toBeGreaterThan(0);
    expect(r.body.totals.sales).toBe(r.body.orders.reduce((s: number, x: any) => s + x.total, 0));
    expect(r.body.items.map((i: any) => i.name)).toContain('Kofta');
    expect(r.body.vendors[0]).toMatchObject({ id: ids.grill, name: 'Grill' });
  });

  it('leaves out what a waiter has not sent, other nights and staff without setup', async () => {
    const before = (await as(owner).get(`${v()}/fnb`)).body.totals.orders;
    const tab = (await api.post(`${v()}/tabs`, { guestName: 'Typing', partySize: 1 })).body.id;
    await api.post(`${v()}/tabs/${tab}/items`, { items: [{ menuItemId: ids.water, qty: 1 }] });
    expect((await api.get(`${v()}/fnb`)).body.totals.orders).toBe(before);
    await api.post(`${v()}/tabs/${tab}/send`, {});
    const now = (await api.get(`${v()}/fnb`)).body;
    expect(now.totals.orders).toBe(before + 1);
    expect(now.orders[0]).toMatchObject({ byGuest: false, waiter: 'Owner', guest: 'Typing', status: 'preparing' });
    expect((await api.get(`${v()}/fnb?night=2020-01-01`)).body.orders).toEqual([]);
    expect((await api.get(`${v()}/fnb?night=soon`)).status).toBe(400);
    expect((await as(omar).get(`${v()}/fnb`)).status).toBe(403);
  });
});
