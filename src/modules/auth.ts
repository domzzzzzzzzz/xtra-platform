import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { and, asc, eq, gt, isNull, desc, sql } from 'drizzle-orm';
import { blocked, clientIp, forgive, limit, miss } from '../lib/rate.js';
import { permsOf, visiblePerms } from '../lib/access.js';
import { db, schema } from '../db/index.js';
import { parse, staffUser } from '../lib/http.js';
import { AppError } from '../lib/errors.js';
import { normalizePhone, otpCode, sha256 } from '../lib/codes.js';
import { send } from '../integrations/notify.js';
import { upsertGuest } from './guests-service.js';
import { config } from '../config.js';

/** Guests of an open food event sign in all at once, many behind the event's one Wi-Fi address. */
async function crowd(slug?: string) {
  if (!slug) return false;
  const [e] = await db.select({ open: schema.foodEvents.open }).from(schema.foodEvents).where(eq(schema.foodEvents.slug, slug));
  return !!e?.open;
}

export default async function auth(app: FastifyInstance) {
  /* Staff sign in (venue owners, managers, door, waiters, XTRA admins). */
  app.post('/auth/login', async (req) => {
    const b = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
    // Only wrong passwords count: 10 for one account and 60 for one address (a venue's staff share its Wi-Fi) in 15 minutes.
    const ip = clientIp(req), mine = `login:${ip}:${b.email.toLowerCase()}`, all = `login:${ip}`, window = 15 * 60_000;
    const wait = 'Too many wrong passwords. Wait 15 minutes, or ask your manager for a new one.';
    blocked(mine, 10, window, wait); blocked(all, 60, window, wait);
    // Counted before the check, so many tries at once don't slip through.
    miss(mine); miss(all);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, b.email.toLowerCase()));
    if (!u || !(await bcrypt.compare(b.password, u.passwordHash))) throw new AppError(401, 'bad_login', 'Wrong email or password');
    forgive(mine, true); forgive(all);
    const token = app.jwt.sign({ kind: 'staff', sub: u.id, sa: u.isSuperAdmin }, { expiresIn: '30d' });
    return { token, user: { id: u.id, name: u.name, email: u.email, isSuperAdmin: u.isSuperAdmin } };
  });

  app.get('/auth/me', async (req) => {
    const t = await staffUser(req);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, t.sub));
    if (!u) throw new AppError(401, 'unauthorized', 'Please sign in');
    // XTRA admins see every venue; staff see the venues they work at, with what they may open there.
    const rows = u.isSuperAdmin
      ? (await db.select().from(schema.venues).orderBy(asc(schema.venues.name))).map((v) => ({ v, role: 'owner' as const, roleId: null, roleName: null, custom: null }))
      : (await db.select({ v: schema.venues, role: schema.venueStaff.role, roleId: schema.venueStaff.roleId, roleName: schema.venueRoles.name, custom: schema.venueRoles.permissions })
        .from(schema.venueStaff).innerJoin(schema.venues, eq(schema.venues.id, schema.venueStaff.venueId))
        .leftJoin(schema.venueRoles, eq(schema.venueRoles.id, schema.venueStaff.roleId))
        .where(and(eq(schema.venueStaff.userId, u.id), eq(schema.venues.active, true))).orderBy(asc(schema.venues.name)));
    const venues = rows.map((r) => ({
      id: r.v.id, name: r.v.name, slug: r.v.slug, active: r.v.active, role: r.role, roleName: r.roleName, features: r.v.features,
      perms: visiblePerms(permsOf({ role: r.role }, r.roleId ? r.custom : null), r.v.features),
    }));
    return { user: { id: u.id, name: u.name, email: u.email, isSuperAdmin: u.isSuperAdmin }, venues };
  });

  /* Guest sign in with a one-time code sent by WhatsApp. */
  app.post('/guest/otp', async (req) => {
    const b = parse(z.object({ phone: z.string().min(8), food: z.string().max(80).optional() }), req.body);
    const phone = normalizePhone(b.phone);
    // At most 5 codes a phone and 60 an address (many guests share one at a venue or on mobile data) in 10 minutes.
    limit(`otp:${clientIp(req)}`, await crowd(b.food) ? 1500 : 60, 10 * 60_000);
    const [recent] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.guestOtps)
      .where(and(eq(schema.guestOtps.phone, phone), gt(schema.guestOtps.createdAt, new Date(Date.now() - 10 * 60_000))));
    if (recent.n >= 5) throw new AppError(429, 'too_many', 'Too many codes. Try again in a few minutes.');
    const code = otpCode();
    await db.insert(schema.guestOtps).values({ phone, codeHash: sha256(`${phone}:${code}`), expiresAt: new Date(Date.now() + 10 * 60_000) });
    await send({ channel: 'whatsapp', to: phone, kind: 'otp', body: `Your XTRA code is ${code}. It expires in 10 minutes.`,
      whatsappTemplate: { name: 'xtra_login_code', params: [code], button: code } });
    // Until WhatsApp is connected the code cannot reach the guest, so it is
    // returned to the page (test mode only, never once WHATSAPP_TOKEN is set).
    const testMode = process.env.NODE_ENV === 'test' || !config.whatsapp.token;
    return { sent: true, ...(testMode ? { code, testMode: true } : {}) };
  });

  app.post('/guest/verify', async (req) => {
    const b = parse(z.object({ phone: z.string().min(8), code: z.string().length(6), firstName: z.string().optional(), food: z.string().max(80).optional() }), req.body);
    const phone = normalizePhone(b.phone);
    limit(`verify:${clientIp(req)}`, await crowd(b.food) ? 3000 : 120, 10 * 60_000);
    const [otp] = await db.select().from(schema.guestOtps)
      .where(and(eq(schema.guestOtps.phone, phone), isNull(schema.guestOtps.usedAt), gt(schema.guestOtps.expiresAt, new Date())))
      .orderBy(desc(schema.guestOtps.createdAt)).limit(1);
    if (!otp || otp.attempts >= 5) throw new AppError(400, 'bad_code', 'Code expired. Ask for a new one.');
    if (otp.codeHash !== sha256(`${phone}:${b.code}`)) {
      await db.update(schema.guestOtps).set({ attempts: otp.attempts + 1 }).where(eq(schema.guestOtps.id, otp.id));
      throw new AppError(400, 'bad_code', 'Wrong code');
    }
    await db.update(schema.guestOtps).set({ usedAt: new Date() }).where(eq(schema.guestOtps.id, otp.id));
    const guest = await upsertGuest(db, { phone, firstName: b.firstName ?? 'Guest' });
    return { token: app.jwt.sign({ kind: 'guest', sub: guest.id }, { expiresIn: '90d' }), guest };
  });
}
