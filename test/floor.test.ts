import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { db, schema } from '../src/db/index.js';
import { client, freshApp, openPass, tomorrow } from './helpers.js';

/** The floor map editor: real-size rooms, ids that survive an undo, and tables in use that stay. */
describe('floor map', () => {
  let app: FastifyInstance;
  let api: ReturnType<typeof client>;
  let v = '';
  let other = '';
  const zone = randomUUID(), t1 = randomUUID(), t2 = randomUUID(), buffet = randomUUID();
  const Z = { id: zone, ref: zone, kind: 'zone', label: 'Main', x: 0, y: 0, w: 1800, h: 1200, color: '#0b8aa3' };
  const T = (id: string, label: string, x: number) => ({ id, ref: id, kind: 'table', shape: 'round', label, x, y: 300, w: 1, h: 1, seats: 8, zoneRef: zone });
  const B = { id: buffet, ref: buffet, kind: 'bar', shape: 'buffet', label: 'Buffet', x: 20, y: 900, w: 360, h: 60 };
  const put = (items: unknown[]) => api.put(`/api/venues/${v}/floor`, { items });
  const labels = async () => (await api.get(`/api/venues/${v}/floor`)).body.filter((i: any) => i.kind === 'table').map((i: any) => i.label).sort();

  beforeAll(async () => {
    app = await freshApp();
    api = client(app);
    await api.login('admin@xtra.eg', 'admin1234');
    const mk = async (name: string) => (await api.post('/api/admin/venues', { name, features: ['reservations', 'ordering'], owner: { name: 'Owner', email: `${name.toLowerCase()}@x.eg`, password: 'password1' } })).body.venue;
    const a = await mk('Tent');
    v = a.id;
    other = (await mk('Other')).id;
    await api.patch(`/api/venues/${v}`, { settings: { mapPick: true } });
  });
  afterAll(() => app.close());

  it('keeps the ids the editor gives new items', async () => {
    const r = await put([Z, T(t1, 'M1', 200), T(t2, 'M2', 400), B]);
    expect(r.status).toBe(200);
    expect(r.body.map((i: any) => i.id).sort()).toEqual([zone, t1, t2, buffet].sort());
    expect(r.body.find((i: any) => i.id === t1).zoneId).toBe(zone);
  });

  it('brings a deleted table back with the same id', async () => {
    expect((await put([Z, T(t1, 'M1', 200), B])).status).toBe(200);
    expect(await labels()).toEqual(['M1']);
    expect((await put([Z, T(t1, 'M1', 200), T(t2, 'M2', 400), B])).status).toBe(200);
    expect((await api.get(`/api/venues/${v}/floor`)).body.some((i: any) => i.id === t2)).toBe(true);
  });

  it('refuses an id that belongs to another venue', async () => {
    expect((await api.put(`/api/venues/${other}/floor`, { items: [T(t1, 'X1', 100)] })).status).toBe(400);
  });

  it('saves the room size and shows it to guests with the room pieces', async () => {
    expect((await api.patch(`/api/venues/${v}`, { settings: { room: { w: 30, h: 20, shape: 'oct' } } })).status).toBe(200);
    expect((await api.patch(`/api/venues/${v}`, { settings: { room: { w: 900, h: 20, shape: 'oct' } } })).status).toBe(400);
    const slug = (await api.get(`/api/venues/${v}`)).body.slug;
    const p = (await api.get(`/api/public/venues/${slug}`)).body;
    expect(p.room).toEqual({ w: 30, h: 20, shape: 'oct' });
    expect(p.layout.find((i: any) => i.id === buffet)).toMatchObject({ kind: 'bar', shape: 'buffet' });
    expect(p.areas[0].color).toBe('#0b8aa3');
  });

  it('never deletes a table with a coming booking or an open bill', async () => {
    const slots = await api.put(`/api/venues/${v}/slots`, { slots: [{ startsAt: '18:00', endsAt: '20:00' }] });
    const b = await api.post(`/api/venues/${v}/reservations`, { date: tomorrow(), slotId: slots.body[0].id, tableId: t1, partySize: 4, booker: { name: 'Mona Adel', phone: '+201012345678' }, depositMode: 'none', source: 'Phone' });
    expect(b.status).toBe(201);
    // The guest's pass carries the map in the room's real size, for the way to the table.
    const [guest] = await db.select().from(schema.reservationGuests);
    const pass = await openPass(app, guest.linkToken, '+201012345678');
    expect(pass.map).toMatchObject({ tableId: t1, table: 'M1', area: 'Main', room: { w: 30, h: 20, shape: 'oct' } });
    const tab = await api.post(`/api/venues/${v}/tabs`, { tableId: t2, guestName: 'Walk-in', partySize: 2 });
    expect(tab.status).toBe(201);
    const r = await put([Z, B]);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('table_in_use');
    expect(r.body.message).toContain('M1');
    expect(r.body.message).toContain('M2');
    expect(await labels()).toEqual(['M1', 'M2']);
    // Moving a table in use is fine.
    expect((await put([Z, T(t1, 'M1', 700), T(t2, 'M2', 400), B])).status).toBe(200);
  });
});
