import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { db, pool, schema } from '../src/db/index.js';
import { freshApp, client } from './helpers.js';

let app: FastifyInstance;
let api: ReturnType<typeof client>;
let venueId = '', eventId = '', zoneId = '';
const v = () => `/api/venues/${venueId}`;

const questions = [
  { id: 'age', label: 'Age', type: 'number', required: true },
  { id: 'ig', label: 'Instagram', type: 'instagram', required: true },
  { id: 'how', label: 'How did you hear about us?', type: 'choice', required: false, options: ['Instagram', 'A friend'] },
];
const buyer = (phone: string, first = 'Salma') => ({ firstName: first, lastName: 'Kamel', email: `${phone}@example.com`, phone });

beforeAll(async () => {
  app = await freshApp();
  api = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Club Nine', owner: { name: 'Owner', email: 'o@n.eg', password: 'password1' } })).body.venue.id;
  await api.login('o@n.eg', 'password1');
  const e = await api.post(`${v()}/events`, { title: 'Warehouse', startsAt: new Date(Date.now() + 3 * 864e5).toISOString() });
  eventId = e.body.id;
  const map = await api.put(`${v()}/events/${eventId}/map`, { zones: [{ name: 'Floor', kind: 'standing', price: 50000, capacity: 3, x: 0, y: 0, w: 10, h: 4 }] });
  zoneId = map.body.zones[0].id;
  await api.patch(`${v()}/events/${eventId}`, { status: 'published' });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('custom questions', () => {
  it('checks the answers at checkout and keeps them on the order', async () => {
    expect((await api.patch(`${v()}/events/${eventId}`, { questions: [{ id: 'x', label: 'Pick', type: 'choice', required: true, options: ['A'] }] })).status).toBe(400);
    expect((await api.patch(`${v()}/events/${eventId}`, { questions })).status).toBe(200);
    expect((await api.get(`/api/public/events/${eventId}`)).body.event.questions).toHaveLength(3);
    const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 1 }] });
    const miss = await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: buyer('01030000001'), answers: { age: '24' } });
    expect(miss.status).toBe(400);
    expect(miss.body.message).toBe('Please answer: Instagram');
    const bad = await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: buyer('01030000001'), answers: { age: 'twenty', ig: 'salma' } });
    expect(bad.body.message).toBe('Check your answer: Age');
    const ok = await api.post(`/api/public/orders/${h.body.code}/checkout`, { buyer: buyer('01030000001'), answers: { age: '24', ig: 'https://instagram.com/salma.k/' } });
    expect(ok.body.status).toBe('pending');
    const [o] = await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.code, h.body.code));
    expect(o.answers).toEqual({ age: '24', ig: '@salma.k' });
    await api.post(`/api/public/orders/${h.body.code}/release`);
  });
});

describe('approve before paying', () => {
  let code = '', id = '';
  it('turns the normal buy off and takes a request instead', async () => {
    await api.patch(`${v()}/events/${eventId}`, { approval: true });
    expect((await api.get(`/api/public/events/${eventId}`)).body.event.approval).toBe(true);
    const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 1 }] });
    expect(h.status).toBe(403);
    expect(h.body.error).toBe('approval_needed');
    const r = await api.post(`/api/public/events/${eventId}/requests`, {
      items: [{ zoneId, qty: 2 }], buyer: { ...buyer('01030000002', 'Omar'), whatsappOptIn: true },
      attendees: [{ firstName: 'Omar', lastName: 'Kamel' }, { firstName: 'Youssef', lastName: 'Ali', phone: '01030000003' }],
      answers: { age: '27', ig: '@omar.k' },
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'pending', tickets: 2, what: '2 × Floor', phone: '+2010 ••• 002' });
    code = r.body.code;
    // Nothing is held while staff decide.
    expect((await api.get(`/api/public/events/${eventId}`)).body.zones[0].left).toBe(3);
    const mail = await db.select().from(schema.messages).where(eq(schema.messages.to, '01030000002@example.com'));
    expect(mail.map((m) => m.subject)).toContain('Request received · Warehouse');
    const [g] = await db.select().from(schema.guests).where(eq(schema.guests.phone, '+201030000002'));
    expect(g.instagram).toBe('@omar.k');
    // Sending again updates the same request.
    const again = await api.post(`/api/public/events/${eventId}/requests`, {
      items: [{ zoneId, qty: 2 }], buyer: buyer('01030000002', 'Omar'), answers: { age: '27', ig: 'omar.k' },
      attendees: [{ firstName: 'Omar', lastName: 'Kamel' }, { firstName: 'Youssef', lastName: 'Ali', phone: '01030000003' }],
    });
    expect(again.body.code).toBe(code);
    const list = (await api.get(`${v()}/events/${eventId}/requests`)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Omar Kamel', status: 'pending', answers: { age: '27', ig: '@omar.k' }, what: '2 × Floor' });
    id = list[0].id;
    expect((await api.get(`${v()}/events`)).body.find((e: any) => e.id === eventId).pendingRequests).toBe(1);
  });

  it('a pending request cannot hold; an approved one holds and pays as the approved guest', async () => {
    expect((await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 2 }], request: code })).body.error).toBe('not_approved');
    expect((await api.post(`${v()}/events/${eventId}/requests/${id}/approve`)).body.status).toBe('approved');
    const mail = await db.select().from(schema.messages).where(eq(schema.messages.to, '01030000002@example.com'));
    const approved = mail.find((m) => m.subject === 'You\'re approved · Warehouse')!;
    expect(approved.body).toContain(`/e/${eventId}?req=${code}`);
    expect((await api.get(`/api/public/requests/${code}`)).body.status).toBe('approved');
    expect((await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 3 }], request: code })).body.error).toBe('too_many');
    const h = await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 2 }], request: code });
    expect(h.status).toBe(201);
    // No buyer needed: it comes from the request.
    const out = await api.post(`/api/public/orders/${h.body.code}/checkout`, {});
    expect(out.body.status).toBe('pending');
    const payId = out.body.checkoutUrl.split('/').pop();
    await app.inject({ method: 'POST', url: `/dev/pay/${payId}`, payload: 'result=paid', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    const [o] = await db.select().from(schema.ticketOrders).where(eq(schema.ticketOrders.code, h.body.code));
    expect(o).toMatchObject({ status: 'paid', buyerPhone: '+201030000002', answers: { age: '27', ig: '@omar.k' } });
    const tix = await db.select().from(schema.tickets).where(eq(schema.tickets.orderId, o.id));
    expect(tix.map((t) => t.firstName).sort()).toEqual(['Omar', 'Youssef']);
    expect((await api.get(`/api/public/requests/${code}`)).body.status).toBe('paid');
    expect((await api.post(`${v()}/events/${eventId}/requests/${id}/decline`)).status).toBe(409);
    expect((await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 1 }], request: code })).body.error).toBe('request_paid');
  });

  it('declines with a reason and tells the guest', async () => {
    const r = await api.post(`/api/public/events/${eventId}/requests`, { items: [{ zoneId, qty: 1 }], buyer: buyer('01030000004', 'Hady'), answers: { age: '17', ig: 'hady' } });
    const list = (await api.get(`${v()}/events/${eventId}/requests`)).body;
    const mine = list.find((x: any) => x.code === r.body.code);
    await api.post(`${v()}/events/${eventId}/requests/${mine.id}/decline`, { reason: 'This night is 21+.' });
    const pub = (await api.get(`/api/public/requests/${r.body.code}`)).body;
    expect(pub).toMatchObject({ status: 'declined', reason: 'This night is 21+.' });
    const mail = await db.select().from(schema.messages).where(eq(schema.messages.to, '01030000004@example.com'));
    expect(mail.find((m) => m.subject === 'About your request · Warehouse')?.body).toContain('This night is 21+.');
    expect((await api.post(`/api/public/events/${eventId}/hold`, { items: [{ zoneId, qty: 1 }], request: r.body.code })).body.error).toBe('not_approved');
  });
});
