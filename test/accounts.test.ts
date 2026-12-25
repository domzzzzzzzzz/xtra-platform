import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, freshApp } from './helpers.js';
import { resetLimits } from '../src/lib/rate.js';

let app: FastifyInstance;
beforeAll(async () => { app = await freshApp(); });
afterAll(async () => { await app.close(); });

describe('Admin accounts', () => {
  it('changes my email and password, and signs out other devices', async () => {
    const a = client(app), other = client(app);
    await a.login('admin@xtra.eg', 'admin1234');
    await other.login('admin@xtra.eg', 'admin1234');
    expect((await a.put('/api/auth/account', { currentPassword: 'nope', newPassword: 'longer-pass' })).status).toBe(400);
    expect((await a.put('/api/auth/account', { currentPassword: 'admin1234', newPassword: 'short' })).status).toBe(400);
    await new Promise((r) => setTimeout(r, 1100)); // the other device signed in a moment before the change
    const r = await a.put('/api/auth/account', { currentPassword: 'admin1234', email: 'Boss@XTRA.eg', name: 'Boss', newPassword: 'new-pass-123' });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ email: 'boss@xtra.eg', name: 'Boss', isSuperAdmin: true });
    a.setToken(r.body.token);
    expect((await a.get('/api/admin/admins')).status).toBe(200);
    expect((await other.get('/api/admin/admins')).status).toBe(401);
    expect((await client(app).login('admin@xtra.eg', 'admin1234')).status).toBe(401);
    expect((await client(app).login('boss@xtra.eg', 'new-pass-123')).status).toBe(200);
  });

  it('adds and removes admins, never yourself or the last one', async () => {
    const a = client(app);
    await a.login('boss@xtra.eg', 'new-pass-123');
    const add = await a.post('/api/admin/admins', { name: 'Sara', email: 'sara@xtra.eg', password: 'sara-pass-1' });
    expect(add.status).toBe(200);
    expect((await a.post('/api/admin/admins', { name: 'Sara', email: 'sara@xtra.eg', password: 'sara-pass-1' })).status).toBe(409);
    const list = await a.get('/api/admin/admins');
    expect(list.body.map((x: any) => x.email)).toEqual(['boss@xtra.eg', 'sara@xtra.eg']);
    const me = list.body.find((x: any) => x.me);
    expect((await a.del(`/api/admin/admins/${me.id}`)).status).toBe(400);

    const sara = client(app);
    await sara.login('sara@xtra.eg', 'sara-pass-1');
    expect((await sara.get('/api/admin/admins')).status).toBe(200);
    expect((await a.del(`/api/admin/admins/${add.body.id}`)).status).toBe(200);
    // Her old sign-in loses admin rights at once.
    expect((await sara.get('/api/admin/admins')).status).toBe(401);
    expect((await a.get('/api/admin/admins')).body).toHaveLength(1);
  });

  it('lets only an admin set a new password for someone else', async () => {
    const a = client(app);
    await a.login('boss@xtra.eg', 'new-pass-123');
    const v = await a.post('/api/admin/venues', { name: 'Saba', owner: { name: 'Omar', email: 'omar@saba.eg', password: 'omar-pass-1' } });
    const vid = v.body.id ?? v.body.venue.id;
    const omar = client(app);
    await omar.login('omar@saba.eg', 'omar-pass-1');
    const waiter = await omar.post(`/api/venues/${vid}/staff`, { name: 'Ali', email: 'ali@saba.eg', password: 'ali-pass-12', role: 'waiter' });
    const id = waiter.body.userId, url = `/api/admin/users/${id}/password`;

    expect((await client(app).put(url, { password: 'stolen-pass' })).status).toBe(401);
    expect((await omar.put(url, { password: 'stolen-pass' })).status).toBe(403); // venue owners cannot
    expect((await a.put(url, { password: 'short' })).status).toBe(400);
    expect((await a.put('/api/admin/users/00000000-0000-4000-8000-000000000000/password', { password: 'long-enough' })).status).toBe(404);
    const me = (await a.get('/api/admin/admins')).body.find((x: any) => x.me);
    expect((await a.put(`/api/admin/users/${me.id}/password`, { password: 'long-enough' })).status).toBe(400);

    const ali = client(app);
    await ali.login('ali@saba.eg', 'ali-pass-12');
    await new Promise((r) => setTimeout(r, 2100));
    const ok = await a.put(url, { password: 'fresh-pass-1' });
    expect(ok.status).toBe(200);
    expect(Object.keys(ok.body).sort()).toEqual(['email', 'id', 'name']);
    expect((await ali.get('/api/auth/me')).status).toBe(401);
    expect((await client(app).login('ali@saba.eg', 'ali-pass-12')).status).toBe(401);
    expect((await client(app).login('ali@saba.eg', 'fresh-pass-1')).status).toBe(200);
  });

  it('stops guessing a password, without locking out the rest of the venue', async () => {
    resetLimits();
    const g = client(app);
    for (let i = 0; i < 10; i++) expect((await g.login('sara@xtra.eg', 'wrong')).status).toBe(401);
    expect((await g.login('sara@xtra.eg', 'wrong')).status).toBe(429);
    expect((await g.login('boss@xtra.eg', 'wrong')).status).toBe(401);
    for (let i = 0; i < 48; i++) await g.login(`nobody${i}@xtra.eg`, 'wrong');
    // 59 wrong ones: right passwords are not counted, the 60th wrong one closes the address.
    for (let i = 0; i < 3; i++) expect((await g.login('boss@xtra.eg', 'new-pass-123')).status).toBe(200);
    expect((await g.login('nobody@xtra.eg', 'wrong')).status).toBe(401);
    expect((await g.login('boss@xtra.eg', 'new-pass-123')).status).toBe(429);
  });
});
