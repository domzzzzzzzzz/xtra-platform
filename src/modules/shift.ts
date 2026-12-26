import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, venueAccess } from '../lib/http.js';
import { nightOf } from '../lib/dates.js';

/**
 * End of night. What every bill brought in by method (a night runs to 6 AM),
 * bills still open, items voided after they were sent, discounts given, and the cash count.
 */
type P = { venueId: string };
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const night = (col: unknown) => sql`((${col} at time zone 'Africa/Cairo') - interval '6 hours')::date`;

export async function shiftSummary(venueId: string, day: string) {
  const [methods, bills, open, voids, discounts, closes] = await Promise.all([
    db.execute(sql`select p.method, count(*)::int as n, coalesce(sum(p.amount),0)::int as total, coalesce(sum(p.tip),0)::int as tips from tab_payments p
      where p.venue_id = ${venueId} and ${night(sql`p.created_at`)} = ${day} group by p.method`),
    db.execute(sql`select count(*)::int as n, coalesce(sum(total),0)::int as total, coalesce(sum(service),0)::int as service, coalesce(sum(vat),0)::int as vat
      from tabs where venue_id = ${venueId} and status = 'paid' and ${night(sql`paid_at`)} = ${day}`),
    db.select({ id: schema.tabs.id, tableId: schema.tabs.tableId, guestName: schema.tabs.guestName, createdAt: schema.tabs.createdAt })
      .from(schema.tabs).where(and(eq(schema.tabs.venueId, venueId), eq(schema.tabs.status, 'open'))),
    db.execute(sql`select i.name, i.qty, i.qty * i.unit_price as total, i.voided_at as at, u.name as by, f.label as table, t.guest_name as guest
      from tab_items i join tabs t on t.id = i.tab_id left join users u on u.id = i.voided_by left join floor_items f on f.id = t.table_id
      where t.venue_id = ${venueId} and i.status = 'void' and i.sent_at is not null and ${night(sql`coalesce(i.voided_at, i.created_at)`)} = ${day} order by coalesce(i.voided_at, i.created_at)`),
    db.execute(sql`select t.discount as total, t.discount_percent as percent, t.discount_reason as reason, t.discount_at as at, u.name as by, f.label as table, t.guest_name as guest
      from tabs t left join users u on u.id = t.discount_by left join floor_items f on f.id = t.table_id
      where t.venue_id = ${venueId} and t.status = 'paid' and t.discount > 0 and ${night(sql`t.paid_at`)} = ${day} order by t.discount_at`),
    db.select().from(schema.shiftCloses).where(and(eq(schema.shiftCloses.venueId, venueId), eq(schema.shiftCloses.night, day)))
      .orderBy(desc(schema.shiftCloses.createdAt)),
  ]);
  const byMethod: Record<string, number> = {};
  const tipsByMethod: Record<string, number> = {};
  for (const r of methods.rows as any[]) {
    if (Number(r.total)) byMethod[r.method] = Number(r.total);
    if (Number(r.tips)) tipsByMethod[r.method] = Number(r.tips);
  }
  const tables = open.length
    ? await db.select({ id: schema.floorItems.id, label: schema.floorItems.label }).from(schema.floorItems).where(eq(schema.floorItems.venueId, venueId))
    : [];
  const b = (bills.rows[0] ?? {}) as any;
  const removed = (voids.rows as any[]).map((r) => ({ name: r.name as string, qty: Number(r.qty), total: Number(r.total), by: r.by as string | null, at: r.at ? new Date(r.at).toISOString() : null, table: r.table as string | null, guest: r.guest as string | null }));
  const given = (discounts.rows as any[]).map((r) => ({ total: Number(r.total), percent: r.percent == null ? null : Number(r.percent), reason: (r.reason ?? '') as string, by: r.by as string | null, at: new Date(r.at).toISOString(), table: r.table as string | null, guest: r.guest as string | null }));
  return {
    night: day,
    byMethod,
    taken: Object.values(byMethod).reduce((s, n) => s + n, 0),
    bills: Number(b.n ?? 0), billsTotal: Number(b.total ?? 0), service: Number(b.service ?? 0), vat: Number(b.vat ?? 0),
    /** Tips on top of the bills, by method. Cash tips are in the till too. */
    tips: { total: Object.values(tipsByMethod).reduce((s, n) => s + n, 0), byMethod: tipsByMethod },
    /** Taken off a bill after they went to the kitchen or bar, with who did it. */
    voids: { items: removed.reduce((s, r) => s + r.qty, 0), total: removed.reduce((s, r) => s + r.total, 0), list: removed },
    /** Taken off bills paid tonight, before service and VAT, with who gave it and why. */
    discounts: { bills: given.length, total: given.reduce((s, r) => s + r.total, 0), list: given },
    open: open.map((t) => ({ id: t.id, table: tables.find((x) => x.id === t.tableId)?.label ?? null, guest: t.guestName, openedAt: t.createdAt })),
    closes,
  };
}

export default async function shift(app: FastifyInstance) {
  app.get<{ Params: P; Querystring: { night?: string } }>('/venues/:venueId/shift', async (req) => {
    await venueAccess(req, req.params.venueId);
    return shiftSummary(req.params.venueId, parse(ymd.optional(), req.query.night) ?? nightOf());
  });

  /* Close the night: save what was expected and what the cash count found. Can be done again (a recount). */
  app.post<{ Params: P }>('/venues/:venueId/shift/close', async (req, reply) => {
    const { user } = await venueAccess(req, req.params.venueId);
    const b = parse(z.object({ night: ymd.optional(), countedCash: z.number().int().min(0), note: z.string().trim().max(300).default('') }), req.body);
    const s = await shiftSummary(req.params.venueId, b.night ?? nightOf());
    const [row] = await db.insert(schema.shiftCloses).values({
      venueId: req.params.venueId, night: s.night, expected: { ...s.byMethod, ...(s.tips.byMethod.cash ? { cashTips: s.tips.byMethod.cash } : {}) }, bills: s.bills, countedCash: b.countedCash, note: b.note, closedBy: user.sub,
    }).returning();
    reply.code(201);
    return { ...row, cashDifference: b.countedCash - (s.byMethod.cash ?? 0) - (s.tips.byMethod.cash ?? 0), openBills: s.open.length };
  });

  app.get<{ Params: P }>('/venues/:venueId/shift/history', async (req) => {
    await venueAccess(req, req.params.venueId);
    return db.select({ c: schema.shiftCloses, by: schema.users.name }).from(schema.shiftCloses)
      .leftJoin(schema.users, eq(schema.users.id, schema.shiftCloses.closedBy))
      .where(eq(schema.shiftCloses.venueId, req.params.venueId)).orderBy(desc(schema.shiftCloses.createdAt)).limit(30)
      .then((rows) => rows.map((r) => ({ ...r.c, closedByName: r.by, cashDifference: r.c.countedCash - (r.c.expected.cash ?? 0) - (r.c.expected.cashTips ?? 0) })));
  });
}
