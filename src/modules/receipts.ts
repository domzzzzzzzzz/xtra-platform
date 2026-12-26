/**
 * Receipts: one shape for every table bill, used by the 80mm print in the
 * staff app, the guest's e-receipt page (/r/:token) and the receipt email.
 *
 * The e-receipt link is signed, so nobody can guess another table's bill:
 * /r/<tab id>.<signature>. It is printed as a QR on the paper receipt.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, eq, lte, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';
import { venueAccess, SERVICE } from '../lib/http.js';
import { forbidden, notFound } from '../lib/errors.js';
import { billFor } from './tabs.js';

type Tab = typeof schema.tabs.$inferSelect;
type Venue = typeof schema.venues.$inferSelect;

const sign = (tabId: string) => createHmac('sha256', config.jwtSecret).update(`receipt:${tabId}`).digest('base64url').slice(0, 16);

export const receiptToken = (tabId: string) => `${tabId}.${sign(tabId)}`;
export const receiptUrl = (tabId: string) => `${config.publicAppUrl}/r/${receiptToken(tabId)}`;

/** The tab id inside a valid token, or null. */
export function readReceiptToken(token: string): string | null {
  const [id, sig] = token.split('.');
  if (!id || !sig || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const want = Buffer.from(sign(id)), got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

const METHOD: Record<string, string> = { card: 'Card', cash: 'Cash', instapay: 'InstaPay', wallet: 'Mobile wallet', paymob: 'Online', free: 'Free', mixed: 'Mixed' };

export type ReceiptLine = { qty: number; name: string; extras: string; note: string; unit: number; total: number };
export type Receipt = Awaited<ReturnType<typeof buildReceipt>>;

/** Everything a receipt shows, money in piastres, dates already written out in the venue's time zone. */
export async function buildReceipt(tab: Tab, venue?: Venue) {
  const v = venue ?? (await db.select().from(schema.venues).where(eq(schema.venues.id, tab.venueId)))[0];
  const tz = v.timezone || 'Africa/Cairo';
  const { items, payments, bill } = await billFor(tab);
  const [table] = tab.tableId ? await db.select({ label: schema.floorItems.label }).from(schema.floorItems).where(eq(schema.floorItems.id, tab.tableId)) : [];
  const [guest] = tab.guestId ? await db.select({ firstName: schema.guests.firstName, lastName: schema.guests.lastName }).from(schema.guests).where(eq(schema.guests.id, tab.guestId)) : [];
  const [waiter] = tab.openedBy ? await db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, tab.openedBy)) : [];
  const [res] = tab.reservationId ? await db.select({ code: schema.reservations.code }).from(schema.reservations).where(eq(schema.reservations.id, tab.reservationId)) : [];

  // Same item, extras and price on one line ("3 × Mojito").
  const lines: ReceiptLine[] = [];
  for (const i of items) {
    if (i.status === 'void') continue;
    const extras = (i.options ?? []).map((o) => o.name).join(', ');
    const same = lines.find((l) => l.name === i.name && l.extras === extras && l.unit === i.unitPrice && l.note === i.note);
    if (same) { same.qty += i.qty; same.total += i.qty * i.unitPrice; } else lines.push({ qty: i.qty, name: i.name, extras, note: i.note, unit: i.unitPrice, total: i.qty * i.unitPrice });
  }

  // A plain running number per venue: the nth bill this venue closed.
  let number: number | null = null;
  if (tab.status === 'paid' && tab.paidAt) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.tabs)
      .where(and(eq(schema.tabs.venueId, tab.venueId), eq(schema.tabs.status, 'paid'), lte(schema.tabs.paidAt, tab.paidAt)));
    number = n;
  }
  const at = (d: Date) => ({
    date: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz }),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }),
  });
  const r = v.settings.receipt ?? {};
  return {
    venue: { name: v.name, logoUrl: v.logoUrl, address: v.address, phone: v.phone, where: v.settings.where ?? '', instagram: v.instagram, taxId: r.taxId ?? '', crNo: r.crNo ?? '', footer: r.footer ?? '' },
    id: tab.id,
    paid: tab.status === 'paid',
    number,
    ref: tab.id.slice(0, 8).toUpperCase(),
    bookingCode: res?.code ?? null,
    table: table?.label ?? null,
    guest: guest ? [guest.firstName, guest.lastName].filter(Boolean).join(' ') : tab.guestName ?? null,
    party: tab.partySize || null,
    waiter: waiter?.name ?? null,
    opened: at(tab.createdAt),
    closed: tab.paidAt ? at(tab.paidAt) : null,
    printed: at(new Date()),
    lines,
    serviceRate: v.serviceBps / 100,
    vatRate: v.vatBps / 100,
    subtotal: bill.subtotal,
    minSpend: bill.minSpend,
    minSpendTopUp: bill.minSpendTopUp,
    discount: bill.discount,
    discountPercent: bill.discountPercent,
    service: bill.service,
    vat: bill.vat,
    depositCredit: bill.depositCredit,
    total: bill.total,
    paidSoFar: bill.paid,
    remaining: bill.remaining,
    payments: payments.map((p) => ({ method: METHOD[p.method] ?? p.method, label: p.label, amount: p.amount })),
    method: tab.payMethod ? METHOD[tab.payMethod] ?? tab.payMethod : null,
    url: receiptUrl(tab.id),
  };
}

export default async function receipts(app: FastifyInstance) {
  /* Staff: the bill or receipt of a table, for the 80mm print. */
  app.get<{ Params: { venueId: string; tabId: string } }>('/venues/:venueId/tabs/:tabId/receipt', async (req) => {
    const { user, perms } = await venueAccess(req, req.params.venueId, SERVICE);
    const [t] = await db.select().from(schema.tabs).where(and(eq(schema.tabs.id, req.params.tabId), eq(schema.tabs.venueId, req.params.venueId)));
    if (!t) throw notFound('Bill not found');
    // A waiter without "All tables" prints only their own tables' bills.
    const owner = t.waiterId ?? (t.status === 'paid' ? t.openedBy : null);
    if (!perms.includes('alltables') && owner && owner !== user.sub) throw forbidden('This is another waiter\'s bill');
    return buildReceipt(t);
  });

  /* Guest: the e-receipt behind the QR on the paper receipt and the email button. */
  app.get<{ Params: { token: string } }>('/public/receipts/:token', async (req) => {
    const id = readReceiptToken(req.params.token);
    const [t] = id ? await db.select().from(schema.tabs).where(eq(schema.tabs.id, id)) : [];
    if (!t) throw notFound('Receipt not found');
    return buildReceipt(t);
  });
}

