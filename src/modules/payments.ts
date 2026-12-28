import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { createCheckout, verifyPaymobHmac, paymobEnabled, txnFromReturn, type CheckoutRequest } from '../integrations/paymob.js';
import { config } from '../config.js';
import { parse } from '../lib/http.js';
import { AppError, notFound } from '../lib/errors.js';
import { onDepositPaid } from './reservations.js';
import { onTicketsPaid, type AddonLine } from './ticketing-service.js';
import { onTabPaid, onTabPart } from './tabs.js';
import { onSaasPaid } from './billing.js';
import { onFoodPaid } from './event-food.js';

type Purpose = (typeof schema.paymentPurpose.enumValues)[number];

export async function startPayment(p: {
  venueId: string; purpose: Purpose; refId: string; amount: number; billAmount?: number;
  description: string; customer: CheckoutRequest['customer']; redirectUrl: string;
  /** What the amount covers, kept until the payment comes back (then `raw` holds the provider's answer). */
  covers?: object;
}) {
  const [pay] = await db.insert(schema.payments).values({
    venueId: p.venueId, purpose: p.purpose, refId: p.refId, amount: p.amount, billAmount: p.billAmount ?? null, provider: paymobEnabled() ? 'paymob' : 'test', raw: p.covers ?? null,
  }).returning();
  const c = await createCheckout({ paymentId: pay.id, amount: p.amount, description: p.description, customer: p.customer, redirectUrl: p.redirectUrl });
  await db.update(schema.payments).set({ providerRef: c.providerRef, checkoutUrl: c.checkoutUrl, provider: c.provider }).where(eq(schema.payments.id, pay.id));
  return { paymentId: pay.id, checkoutUrl: c.checkoutUrl };
}

/** Still waiting for money. A failed try stays open: the guest can pay again on the same page. */
const OPEN: (typeof schema.paymentStatus.enumValues)[number][] = ['pending', 'failed'];

/** Mark a payment paid exactly once and run what follows (pass, tickets, bill). */
export async function markPaid(paymentId: string, txnId: string | null, raw: unknown) {
  const done = await db.transaction(async (tx) => {
    const [pay] = await tx.select().from(schema.payments).where(eq(schema.payments.id, paymentId)).for('update');
    if (!pay) throw notFound('Payment not found');
    // Refunded counts as done too: Paymob calls again about the same payment after a refund.
    if (!OPEN.includes(pay.status)) return null;
    if (txnId) {
      // One transaction pays for one thing. Paymob's signature leaves out our payment id, so a signed answer could be sent again for another payment of the same amount.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${txnId}))`);
      const [used] = await tx.select({ id: schema.payments.id }).from(schema.payments).where(and(eq(schema.payments.providerTxnId, txnId), ne(schema.payments.id, pay.id))).limit(1);
      if (used) { console.error(`[paymob] transaction ${txnId} already paid for ${used.id}, refused for ${pay.id}`); return null; }
    }
    await tx.update(schema.payments).set({ status: 'paid', providerTxnId: txnId, raw: raw as object, paidAt: new Date() }).where(eq(schema.payments.id, pay.id));
    return pay;
  });
  if (!done) return false;
  if (done.purpose === 'deposit') await onDepositPaid(done.refId);
  if (done.purpose === 'tickets') {
    const addons = (done.raw as { addons?: AddonLine[] } | null)?.addons;
    await onTicketsPaid(done.refId, addons ? { amount: done.amount, addons } : undefined);
  }
  if (done.purpose === 'tab') {
    if (done.billAmount != null) await onTabPart(done.refId, done.billAmount, done.amount - done.billAmount);
    else await onTabPaid(done.refId, 'paymob', { paidAmount: done.amount });
  }
  if (done.purpose === 'food') await onFoodPaid(done.refId, done.amount);
  if (done.purpose === 'saas') await onSaasPaid(done.refId);
  return true;
}

export async function markFailed(paymentId: string, raw: unknown) {
  // The guest may try again on the same page: keep what the amount covers.
  const [was] = await db.select({ raw: schema.payments.raw }).from(schema.payments).where(eq(schema.payments.id, paymentId));
  const addons = (was?.raw as { addons?: AddonLine[] } | null)?.addons;
  await db.update(schema.payments).set({ status: 'failed', raw: { ...(raw as object), ...(addons ? { addons } : {}) } }).where(and(eq(schema.payments.id, paymentId), inArray(schema.payments.status, OPEN)));
}

const yes = (x: unknown) => String(x) === 'true';

/** Act on a transaction whose signature was checked. */
async function settle(txn: Record<string, any>) {
  const paymentId = txn.order?.merchant_order_id ?? txn.special_reference ?? txn.payment_key_claims?.extra?.special_reference;
  if (!paymentId || !z.string().uuid().safeParse(paymentId).success) return { ignored: true };
  // News about a refund or a void, not a payment.
  if ([txn.is_refunded, txn.is_voided, txn.is_refund, txn.is_void].some(yes)) return { ignored: true, reason: 'refund_or_void' };
  const [pay] = await db.select().from(schema.payments).where(eq(schema.payments.id, paymentId));
  if (!pay) return { ignored: true };
  if (Number(txn.amount_cents) !== pay.amount || (txn.currency && txn.currency !== 'EGP')) {
    console.error(`[paymob] transaction ${txn.id} is ${txn.amount_cents} ${txn.currency}, payment ${pay.id} expects ${pay.amount} EGP`);
    return { ignored: true, reason: 'amount_mismatch' };
  }
  if (yes(txn.pending)) return { ok: true };
  if (yes(txn.success)) await markPaid(pay.id, String(txn.id), txn);
  else await markFailed(pay.id, txn);
  return { ok: true };
}

export default async function payments(app: FastifyInstance) {
  /* Paymob "transaction processed" callback. */
  app.post<{ Querystring: { hmac?: string } }>('/webhooks/paymob', async (req) => {
    const body = req.body as { type?: string; obj?: Record<string, any> };
    const txn = body?.obj;
    if (!txn || !verifyPaymobHmac(txn, req.query.hmac ?? '')) throw new AppError(401, 'bad_signature', 'Bad signature');
    return settle(txn);
  });

  /* The guest comes back from Paymob. The signed result is in the address, so a late or lost callback does not leave them unpaid. */
  app.get<{ Params: { paymentId: string; to: string }; Querystring: Record<string, string> }>('/pay/return/:paymentId/:to', async (req, reply) => {
    const q = req.query, txn = txnFromReturn(q);
    if (q.merchant_order_id === req.params.paymentId && verifyPaymobHmac(txn, String(q.hmac ?? ''))) {
      await settle(txn).catch((e) => req.log.error(e));
    }
    // Only ever to a page of ours.
    const home = new URL(config.publicAppUrl);
    let to = home;
    try { to = new URL(Buffer.from(req.params.to, 'base64url').toString(), home); } catch { /* keep home */ }
    if (to.origin !== home.origin) to = home;
    if (q.success) to.searchParams.set('success', String(q.success));
    return reply.header('Cache-Control', 'no-store').redirect(to.toString(), 302);
  });

  /* Built-in test checkout, only when Paymob keys are not set. */
  app.get<{ Params: { paymentId: string } }>('/dev/pay/:paymentId', async (req, reply) => {
    if (paymobEnabled()) throw notFound();
    const id = parse(z.string().uuid(), req.params.paymentId);
    const [pay] = await db.select().from(schema.payments).where(eq(schema.payments.id, id));
    if (!pay) throw notFound();
    reply.type('text/html').send(`<!doctype html><meta name=viewport content="width=device-width"><title>Test checkout</title>
<body style="font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px">
<h2>Test checkout</h2><p>Amount: EGP ${(pay.amount / 100).toFixed(2)}</p><p>Status: ${pay.status}</p>
<form method=post><button name=result value=paid style="padding:12px 20px">Pay</button> <button name=result value=failed style="padding:12px 20px">Fail</button></form>
<script>document.querySelector('form').addEventListener('submit',async e=>{e.preventDefault();const r=e.submitter.value;await fetch(location.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({result:r})});document.body.innerHTML='<h2>'+(r==='paid'?'Paid':'Payment failed')+'</h2><p>You can close this tab and go back.</p>';if(window.opener)setTimeout(()=>window.close(),900)})</script></body>`);
  });

  app.post<{ Params: { paymentId: string } }>('/dev/pay/:paymentId', async (req) => {
    if (paymobEnabled()) throw notFound();
    const id = parse(z.string().uuid(), req.params.paymentId);
    const result = (req.body as any)?.result ?? 'paid';
    if (result === 'paid') await markPaid(id, `test_${Date.now()}`, { test: true });
    else await markFailed(id, { test: true });
    return { ok: true, result };
  });
}
