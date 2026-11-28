import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../src/db/index.js';
import { freshApp, client, tomorrow } from './helpers.js';
import { readReceiptToken, receiptToken } from '../src/modules/receipts.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '';
const v = () => `/api/venues/${venueId}`;
const ids: Record<string, string> = {};

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  const r = await api.post('/api/admin/venues', { name: 'Receipt Test', owner: { name: 'Owner', email: 'owner@r.eg', password: 'password1' } });
  venueId = r.body.venue.id;
  await api.login('owner@r.eg', 'password1');
  const floor = await api.put(`${v()}/floor`, { items: [
    { ref: 'z1', kind: 'zone', label: 'Terrace', x: 0, y: 0, w: 600, h: 400, minSpend: 0, deposit: 0 },
    { ref: 't1', kind: 'table', shape: 'round', label: 'T1', x: 50, y: 50, w: 1, h: 1, seats: 4 },
    { ref: 't2', kind: 'table', shape: 'round', label: 'T2', x: 200, y: 50, w: 1, h: 1, seats: 4 },
    { ref: 't3', kind: 'table', shape: 'round', label: 'T3', x: 350, y: 50, w: 1, h: 1, seats: 4 },
  ] });
  for (const t of floor.body) if (t.kind === 'table') ids[t.label] = t.id;
  const slots = await api.put(`${v()}/slots`, { slots: [{ startsAt: '21:00', endsAt: '23:00', capacity: 0 }] });
  ids.slot = slots.body[0].id;
  ids.item = (await api.post(`${v()}/menu`, { category: 'Drinks', name: 'Mojito', price: 32000 })).body.id;
  await api.patch(v(), { settings: { receipt: { taxId: '123-456-789', footer: 'See you soon' } } });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('moving a booking to another table', () => {
  it('moves the open bill with a seated booking, and refuses a table someone sits at', async () => {
    const b = await api.post(`${v()}/reservations`, { date: tomorrow(), slotId: ids.slot, tableId: ids.T1, partySize: 2, booker: { name: 'Nour Hassan', phone: '+201001112223' }, depositMode: 'none' });
    expect(b.status).toBe(201);
    const seat = await api.post(`${v()}/reservations/${b.body.id}/seat`, {});
    ids.tab = seat.body.tab.id;
    ids.res = b.body.id;
    const moved = await api.post(`${v()}/reservations/${b.body.id}/table`, { tableId: ids.T2 });
    expect(moved.status).toBe(200);
    expect(moved.body.tableId).toBe(ids.T2);
    expect((await api.get(`${v()}/tabs/${ids.tab}`)).body.tableId).toBe(ids.T2);
    // A walk-in sits at T3: nobody can be moved there.
    await api.post(`${v()}/tabs`, { tableId: ids.T3, guestName: 'Walk-in', partySize: 2 });
    const busy = await api.post(`${v()}/reservations/${b.body.id}/table`, { tableId: ids.T3 });
    expect(busy.status).toBe(409);
    expect((await api.post(`${v()}/reservations/${b.body.id}/table`, { tableId: null })).status).toBe(400);
  });
});

describe('receipts', () => {
  it('prints the bill before paying, with the venue lines', async () => {
    await api.post(`${v()}/tabs/${ids.tab}/items`, { items: [{ menuItemId: ids.item, qty: 2 }] });
    await api.post(`${v()}/tabs/${ids.tab}/items`, { items: [{ menuItemId: ids.item, qty: 1 }] });
    const r = await api.get(`${v()}/tabs/${ids.tab}/receipt`);
    expect(r.status).toBe(200);
    expect(r.body.paid).toBe(false);
    expect(r.body.number).toBeNull();
    expect(r.body.table).toBe('T2');
    expect(r.body.guest).toBe('Nour Hassan');
    expect(r.body.lines).toEqual([expect.objectContaining({ qty: 3, name: 'Mojito', total: 96000 })]);
    expect(r.body.venue).toMatchObject({ name: 'Receipt Test', taxId: '123-456-789', footer: 'See you soon' });
    expect(r.body.total).toBe(r.body.subtotal + r.body.service + r.body.vat);
  });

  it('gives a numbered receipt once paid, and a signed link the guest can open', async () => {
    await api.post(`${v()}/tabs/${ids.tab}/pay`, { method: 'card' });
    const r = await api.get(`${v()}/tabs/${ids.tab}/receipt`);
    expect(r.body.paid).toBe(true);
    expect(r.body.number).toBe(1);
    expect(r.body.method).toBe('Card');
    expect(r.body.payments).toEqual([expect.objectContaining({ method: 'Card', amount: r.body.total })]);
    const token = r.body.url.split('/r/')[1];
    expect(readReceiptToken(token)).toBe(ids.tab);
    const pub = await app.inject({ method: 'GET', url: `/api/public/receipts/${token}` });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().total).toBe(r.body.total);
    expect((await app.inject({ method: 'GET', url: `/r/${token}` })).statusCode).toBe(200);
  });

  it('refuses a link with a wrong signature', async () => {
    const bad = receiptToken(ids.tab).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    expect(readReceiptToken(bad)).toBeNull();
    expect((await app.inject({ method: 'GET', url: `/api/public/receipts/${bad}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/public/receipts/${ids.tab}` })).statusCode).toBe(404);
  });
});
