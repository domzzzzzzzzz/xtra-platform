import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { client, freshApp } from './helpers.js';
import { db, pool, schema } from '../src/db/index.js';
import { nightOf } from '../src/lib/dates.js';
import { sittingNow } from '../src/modules/sittings.js';

let app: FastifyInstance, api: ReturnType<typeof client>, pub: ReturnType<typeof client>;
let venueId = '', iftar = '', suhoor = '', t1 = '', t2 = '', royal = '', kids = '', zone = '';
const day = (n: number) => new Date(Date.parse(`${nightOf()}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const FROM = day(40), TO = day(69), NIGHT = day(45);
const v = () => `/api/venues/${venueId}`;
let phone = 1000000000;
const booker = (name = 'Mona Adel') => ({ name, phone: `0${phone++}`, email: 'mona@example.com' });
const book = (over: Record<string, unknown> = {}) => pub.post('/api/public/venues/ramadan-tent/bookings', { date: NIGHT, slotId: iftar, partySize: 4, booker: booker(), ...over });

beforeAll(async () => {
  app = await freshApp(); api = client(app); pub = client(app);
  await api.login('admin@xtra.eg', 'admin1234');
  venueId = (await api.post('/api/admin/venues', { name: 'Ramadan Tent', owner: { name: 'Owner', email: 'owner@tent.eg', password: 'password1' } })).body.venue.id;
  await api.patch(v(), { settings: { mapPick: true } });
  const floor = (await api.put(`${v()}/floor`, { items: [
    { ref: 'z', kind: 'zone', label: 'Main tent', x: 0, y: 0, w: 900, h: 600, minSpend: 500000, deposit: 100000 },
    { kind: 'table', shape: 'round', label: 'T1', x: 100, y: 100, w: 1, h: 1, seats: 6, zoneRef: 'z' },
    { kind: 'table', shape: 'round', label: 'T2', x: 300, y: 100, w: 1, h: 1, seats: 6, zoneRef: 'z' },
  ] })).body;
  t1 = floor.find((i: any) => i.label === 'T1').id; t2 = floor.find((i: any) => i.label === 'T2').id; zone = floor.find((i: any) => i.kind === 'zone').id;
  await api.put(`${v()}/slots`, { slots: [{ startsAt: '21:00', endsAt: '23:00' }] });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Sittings and set menus', () => {
  it('sets up iftar and suhoor for the season, and refuses times that overlap', async () => {
    const a = await api.post(`${v()}/sittings`, { name: 'Iftar', startsAt: '17:15', endsAt: '20:30', fromDate: FROM, toDate: TO, depositPerPerson: 30000, menuRequired: true });
    expect(a.status).toBe(201);
    iftar = a.body.id;
    const clash = await api.post(`${v()}/sittings`, { name: 'Late', startsAt: '20:00', endsAt: '23:00', fromDate: TO, toDate: null });
    expect(clash.body.error).toBe('sitting_overlap');
    const b = await api.post(`${v()}/sittings`, { name: 'Suhoor', startsAt: '22:00', endsAt: '03:00', fromDate: FROM, toDate: TO, minPerPerson: 60000 });
    suhoor = b.body.id;
    royal = (await api.post(`${v()}/set-menus`, { name: 'Royal iftar', price: 120000, slotIds: [iftar] })).body.id;
    kids = (await api.post(`${v()}/set-menus`, { name: 'Kids menu', price: 60000, slotIds: [iftar] })).body.id;
    expect((await api.post(`${v()}/set-menus`, { name: 'Bad', price: 1, slotIds: [t1] })).body.error).toBe('unknown_sitting');
  });

  it('opens the season to guests now, and keeps the usual times on other nights', async () => {
    const page = (await pub.get('/api/public/venues/ramadan-tent')).body;
    expect(page.nights).toContain(FROM);
    expect(page.nights).toContain(TO);
    expect(page.nights).not.toContain(day(39));
    expect(page.nights).not.toContain(day(70));
    const night = (await pub.get(`/api/public/venues/ramadan-tent/slots?date=${NIGHT}`)).body.slots;
    expect(night.map((s: any) => s.name)).toEqual(['Iftar', 'Suhoor']);
    expect(night[0].menus.map((m: any) => m.name)).toEqual(['Kids menu', 'Royal iftar']);
    expect(night[1].menus).toEqual([]);
    const usual = (await pub.get(`/api/public/venues/ramadan-tent/slots?date=${day(1)}`)).body.slots;
    expect(usual).toHaveLength(1);
    expect(usual[0].name).toBeUndefined();
    expect((await pub.get(`/api/public/venues/ramadan-tent/slots?date=${day(20)}`)).body.slots).toEqual([]);
    expect((await book({ date: day(20) })).body.error).toBe('slot_unavailable');
  });

  it('keeps the sittings when the usual slots are saved again', async () => {
    await api.put(`${v()}/slots`, { slots: [{ startsAt: '20:00', endsAt: '23:00' }] });
    expect((await api.get(`${v()}/sittings`)).body.map((s: any) => s.id)).toEqual([iftar, suhoor]);
    expect((await api.get(`${v()}/slots`)).body).toHaveLength(1);
  });

  it('asks for a menu per guest and never more than the party', async () => {
    expect((await book()).body.error).toBe('menu_required');
    expect((await book({ menus: [{ id: royal, qty: 3 }] })).body.error).toBe('menu_required');
    expect((await book({ menus: [{ id: royal, qty: 5 }] })).body.error).toBe('menu_count');
    expect((await book({ slotId: suhoor, menus: [{ id: royal, qty: 1 }] })).body.error).toBe('menu_unavailable');
  });

  it('books one table twice a night: once for iftar, once for suhoor', async () => {
    const menus = [{ id: royal, qty: 3 }, { id: kids, qty: 1 }];
    const a = await book({ tableId: t1, menus });
    expect(a.status).toBe(201);
    expect((await book({ tableId: t1, menus })).body.error).toBe('table_taken');
    const s = (await pub.get(`/api/public/venues/ramadan-tent/slots?date=${NIGHT}`)).body.slots;
    expect(s[0].takenTables).toEqual([t1]);
    expect(s[1].takenTables).toEqual([]);
    expect((await book({ tableId: t1, slotId: suhoor })).status).toBe(201);

    const page = (await pub.get(`/api/public/bookings/${a.body.code}`)).body;
    expect(page.sitting).toBe('Iftar');
    expect(page.menus.map((m: any) => `${m.qty} ${m.name}`)).toEqual(['3 Royal iftar', '1 Kids menu']);
  });

  it('takes the minimum and deposit from the sitting, or from the area when it has none', async () => {
    const list = (await api.get(`${v()}/reservations?date=${NIGHT}`)).body;
    const i = list.find((r: any) => r.sitting === 'Iftar'), s = list.find((r: any) => r.sitting === 'Suhoor');
    expect(i.minSpend).toBe(500000);
    expect(s.minSpend).toBe(240000);
    expect((await api.post(`${v()}/reservations/${i.id}/accept`)).body.depositAmount).toBe(120000);
    expect((await api.post(`${v()}/reservations/${s.id}/accept`)).body.depositAmount).toBe(100000);
    const [m] = await db.select().from(schema.messages).where(eq(schema.messages.kind, 'booking_received'));
    expect(JSON.stringify(m)).toContain('Iftar, 5:15 PM');
  });

  it('an instant booking gets one message, not "received" and then the answer', async () => {
    await api.patch(v(), { settings: { approval: 'auto' } });
    const count = async () => (await db.select().from(schema.messages).where(eq(schema.messages.kind, 'booking_received'))).length;
    const before = await count();
    const r = await book({ slotId: suhoor, booker: { ...booker('Laila Samir'), phone: '01055555555' } });
    expect(r.status).toBe(201);
    expect(r.body.status).not.toBe('in_review');
    expect(await count()).toBe(before);
    const told = await db.select().from(schema.messages).where(eq(schema.messages.to, '+201055555555'));
    expect(told.map((m) => m.kind)).toEqual(['booking_confirmed']);
    await api.patch(v(), { settings: { approval: 'manual' } });
  });

  it('staff can move a booking to a table that is only taken in the other sitting', async () => {
    const other = await api.post(`${v()}/reservations`, { date: NIGHT, slotId: suhoor, tableId: t2, partySize: 2, booker: booker('Omar Nabil'), depositMode: 'none' });
    expect(other.status).toBe(201);
    const i = (await api.get(`${v()}/reservations?date=${NIGHT}`)).body.find((r: any) => r.sitting === 'Iftar');
    expect((await api.post(`${v()}/reservations/${i.id}/table`, { tableId: t2 })).status).toBe(200);
    expect((await api.post(`${v()}/reservations/${other.body.id}/table`, { tableId: t1 })).body.error).toBe('table_taken');
    const floor = (await api.get(`${v()}/tonight?date=${NIGHT}&sitting=${suhoor}`)).body;
    expect(floor.sitting.name).toBe('Suhoor');
    expect(floor.tables.find((t: any) => t.table.id === t2).booking.id).toBe(other.body.id);
  });

  it('puts the booked menus on the first bill only', async () => {
    const i = (await api.get(`${v()}/reservations?date=${NIGHT}`)).body.find((r: any) => r.sitting === 'Iftar');
    const { tab } = (await api.post(`${v()}/reservations/${i.id}/seat`)).body;
    const bill = (await api.get(`${v()}/tabs/${tab.id}`)).body;
    expect(bill.items.map((x: any) => [x.name, x.qty, x.status, x.station])).toEqual(expect.arrayContaining([['Royal iftar', 3, 'new', 'kitchen'], ['Kids menu', 1, 'new', 'kitchen']]));
    expect(bill.bill.subtotal).toBe(420000);
    expect(bill.bill.minSpendTopUp).toBe(80000);
    await api.post(`${v()}/reservations/${i.id}/seat`);
    expect((await api.get(`${v()}/tabs/${tab.id}`)).body.items).toHaveLength(2);
    await db.update(schema.tabs).set({ status: 'paid', paidAt: new Date() }).where(eq(schema.tabs.id, tab.id));
    const again = await api.post(`${v()}/tabs`, { reservationId: i.id });
    expect(again.body.items).toHaveLength(0);
  });

  it('will not delete a sitting that has bookings, but can switch it off', async () => {
    expect((await api.del(`${v()}/sittings/${iftar}`)).body.error).toBe('has_bookings');
    await api.patch(`${v()}/sittings/${iftar}`, { active: false });
    expect((await pub.get(`/api/public/venues/ramadan-tent/slots?date=${NIGHT}`)).body.slots.map((s: any) => s.name)).toEqual(['Suhoor']);
    await db.delete(schema.reservations).where(eq(schema.reservations.venueId, venueId));
    expect((await api.del(`${v()}/sittings/${iftar}`)).status).toBe(200);
    // Its menus are switched off instead of showing up at suhoor.
    expect((await api.get(`${v()}/set-menus`)).body.every((m: any) => !m.active)).toBe(true);
  });

  it('knows which sitting the floor is on', () => {
    const s = [{ startsAt: '17:15', name: 'Iftar' }, { startsAt: '22:00', name: 'Suhoor' }] as any[];
    const at = (t: string) => sittingNow(s, new Date(`2027-02-10T${t}:00+02:00`), 'Africa/Cairo')!.name;
    expect(at('12:00')).toBe('Iftar');
    expect(at('20:45')).toBe('Iftar');
    expect(at('21:00')).toBe('Suhoor');
    expect(sittingNow(s, new Date('2027-02-11T01:30:00+02:00'), 'Africa/Cairo')!.name).toBe('Suhoor');
  });
});

describe('Each client opens only what they bought', () => {
  const screens = async (features: string[]) => {
    await api.patch(`/api/admin/venues/${venueId}`, { features });
    const o = client(app);
    await o.login('owner@tent.eg', 'password1');
    return { o, perms: (await o.get('/api/auth/me')).body.venues[0].perms as string[] };
  };
  it('invitations only: events and the door, no floor or orders', async () => {
    const { o, perms } = await screens(['ticketing']);
    expect(perms).toEqual(expect.arrayContaining(['events', 'door']));
    for (const p of ['floor', 'bookings', 'orders', 'kitchen']) expect(perms).not.toContain(p);
    expect((await o.get(`${v()}/door`)).status).toBe(200);
    expect((await o.post(`${v()}/sittings`, { name: 'Iftar', startsAt: '17:00', endsAt: '20:00' })).status).toBe(403);
  });
  it('food and drinks only: floor, orders and kitchen, no door or bookings', async () => {
    const { perms } = await screens(['ordering']);
    expect(perms).toEqual(expect.arrayContaining(['floor', 'orders', 'kitchen']));
    for (const p of ['door', 'bookings', 'events']) expect(perms).not.toContain(p);
  });
  it('reservations only: floor, bookings and the door, no orders or events', async () => {
    const { perms } = await screens(['reservations']);
    expect(perms).toEqual(expect.arrayContaining(['floor', 'bookings', 'door']));
    for (const p of ['orders', 'events']) expect(perms).not.toContain(p);
  });
  it('reservations only: seating opens no bill, and staff free the table by hand', async () => {
    const { o } = await screens(['reservations']);
    const date = nightOf(), slotId = (await o.get(`${v()}/slots`)).body.find((s: any) => !s.name).id;
    const make = () => o.post(`${v()}/reservations`, { date, slotId, tableId: t1, partySize: 2, booker: booker('Hana Sami'), depositMode: 'none' });
    const a = await make();
    expect(a.status).toBe(201);
    const seated = (await o.post(`${v()}/reservations/${a.body.id}/seat`)).body;
    expect(seated.tab).toBeNull();
    expect(seated.reservation.seatedAt).toBeTruthy();
    expect((await make()).body.error).toBe('table_taken');
    expect((await o.post(`${v()}/reservations/${a.body.id}/complete`)).status).toBe(200);
    expect((await make()).status).toBe(201);
  });
  it('invitations only: an invited guest is let in at the door once', async () => {
    const { o } = await screens(['ticketing']);
    const e = (await o.post(`${v()}/events`, { title: 'Company iftar', startsAt: new Date(Date.now() + 36e5).toISOString(), endsAt: new Date(Date.now() + 6 * 36e5).toISOString() })).body;
    const map = await o.put(`${v()}/events/${e.id}/map`, { zones: [{ name: 'Guests', kind: 'standing', price: 0, capacity: 100, x: 0, y: 0, w: 10, h: 10 }] });
    await o.patch(`${v()}/events/${e.id}`, { status: 'published' });
    const zoneId = map.body.zones[0].id;
    expect((await o.post(`${v()}/events/${e.id}/invites`, { zoneId, firstName: 'Tarek', lastName: 'Aly', phone: '01055555555', channels: ['whatsapp'] })).status).toBe(201);
    const [t] = await db.select().from(schema.tickets);
    expect((await o.post(`${v()}/checkin`, { token: t.qrToken })).body.ok).toBe(true);
    expect((await o.post(`${v()}/checkin`, { token: t.qrToken })).body.ok).toBe(false);
  });
});
