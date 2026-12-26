import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../src/db/index.js';
import { freshApp, client } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '', early = '', late = '';
const v = () => `/api/venues/${venueId}`;
const slots = async (date: string) => (await api.get(`/api/public/venues/lumen-rooftop/slots?date=${date}`)).body.slots.map((s: any) => s.from);
const at = (iso: string) => { vi.useRealTimers(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Lumen Rooftop', owner: { name: 'Mona', email: 'o@l.eg', password: 'password1' } })).body.venue.id;
  const s = (await api.put(`${v()}/slots`, { slots: [{ startsAt: '21:00', endsAt: '21:30' }, { startsAt: '23:30', endsAt: '00:00' }] })).body;
  early = s.find((x: any) => x.startsAt === '21:00').id;
  late = s.find((x: any) => x.startsAt === '23:30').id;
});
afterEach(() => { vi.useRealTimers(); });
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('times that are over', () => {
  const night = '2027-01-10', book = (slotId: string) => api.post('/api/public/venues/lumen-rooftop/bookings', { date: night, slotId, partySize: 2, booker: { name: 'Nour Adel', phone: '01055556666' } });

  it('are not offered or accepted, and the one running now still is', async () => {
    at('2027-01-10T19:10:00Z'); // 9:10 PM in Cairo
    expect(await slots(night)).toEqual(['21:00', '23:30']);
    at('2027-01-10T20:00:00Z'); // 10 PM
    expect(await slots(night)).toEqual(['23:30']);
    expect(await slots('2027-01-11')).toEqual(['21:00', '23:30']);
    expect(await book(early)).toMatchObject({ status: 400, body: { error: 'slot_unavailable' } });
    expect((await book(late)).status).toBe(201);
  });

  it('close the night once the last one is over, also after midnight', async () => {
    at('2027-01-11T01:00:00Z'); // 3 AM, still the night of the 10th
    expect(await slots(night)).toEqual([]);
    expect((await book(late)).status).toBe(400);
    const { nights } = (await api.get('/api/public/venues/lumen-rooftop')).body;
    expect(nights[0]).toBe('2027-01-11');
    at('2027-01-10T10:00:00Z');
    expect((await api.get('/api/public/venues/lumen-rooftop')).body.nights[0]).toBe(night);
  });
});

describe('what the person booking fills in', () => {
  it('is all required until the venue says otherwise', async () => {
    const fields = async () => (await api.get('/api/public/venues/lumen-rooftop')).body.fields;
    expect(await fields()).toEqual({ email: 'must', instagram: 'must', gender: 'must' });
    await api.patch(v(), { settings: { bookingFields: { instagram: 'optional', gender: 'off' } } });
    expect(await fields()).toEqual({ email: 'must', instagram: 'optional', gender: 'off' });
    expect((await api.patch(v(), { settings: { bookingFields: { gender: 'maybe' } } })).status).toBe(400);
  });
});

describe('guest support', () => {
  it('is set by an XTRA admin and printed on the policies', async () => {
    const terms = async () => (await app.inject('/terms')).body;
    expect(await terms()).toContain('reply to the WhatsApp message we sent you');
    expect((await api.put('/api/admin/support', { email: 'nope', phone: '' })).status).toBe(400);
    const r = await api.put('/api/admin/support', { email: 'help@example.com', phone: '' });
    expect(r.body).toMatchObject({ supportEmail: 'help@example.com', supportPhone: null });
    expect(await terms()).toContain('mailto:help@example.com');
    await api.login('o@l.eg', 'password1');
    expect((await api.put('/api/admin/support', { email: '', phone: '' })).status).toBe(403);
  });
});

describe('items taken off a bill', () => {
  it('are kept with who did it, also one out of several', async () => {
    const mojito = (await api.post(`${v()}/menu`, { category: 'Drinks', name: 'Mojito', price: 30000 })).body.id;
    const tab = (await api.post(`${v()}/tabs`, { guestName: 'Walk-in', partySize: 2 })).body.id;
    await api.post(`${v()}/tabs/${tab}/items`, { items: [{ menuItemId: mojito, qty: 3 }] });
    await api.post(`${v()}/tabs/${tab}/remove`, { menuItemId: mojito }); // not sent yet: a typo, not a removal
    await api.post(`${v()}/tabs/${tab}/send`);
    expect((await api.get(`${v()}/shift`)).body.voids).toEqual({ items: 0, total: 0, list: [] });
    const r = await api.post(`${v()}/tabs/${tab}/remove`, { menuItemId: mojito });
    expect(r.body.bill.subtotal).toBe(30000);
    await api.post(`${v()}/tabs/${tab}/remove`, { menuItemId: mojito });
    const { voids } = (await api.get(`${v()}/shift`)).body;
    expect(voids).toMatchObject({ items: 2, total: 60000 });
    expect(voids.list[0]).toMatchObject({ name: 'Mojito', qty: 1, by: 'Mona', guest: 'Walk-in' });
  });
});
