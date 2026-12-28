/**
 * Paymob (accept.paymob.com) using the Intention API + Unified Checkout.
 * With no PAYMOB_SECRET_KEY set, a built-in test checkout is used so the
 * whole flow can be tried without an account.
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';

export type CheckoutRequest = {
  paymentId: string;
  amount: number; // piastres
  description: string;
  customer: { firstName: string; lastName: string; email?: string | null; phone: string };
  redirectUrl: string;
};

export type CheckoutResult = { provider: 'paymob' | 'test'; providerRef: string; checkoutUrl: string };

/** A secret key turns Paymob on, and the test checkout off for good: a half-filled setup must never let guests in for free. */
export const paymobEnabled = () => Boolean(config.paymob.secretKey);

/** The settings Paymob still needs before a guest can pay. */
export function paymobMissing() {
  const c = config.paymob;
  return [
    !c.publicKey && 'PAYMOB_PUBLIC_KEY',
    !c.hmacSecret && 'PAYMOB_HMAC_SECRET',
    !(c.integrationIds.length && c.integrationIds.every((n) => Number.isInteger(n) && n > 0)) && 'PAYMOB_INTEGRATION_IDS',
  ].filter((x): x is string => Boolean(x));
}

/** Real money moves: everything is set and the keys are not Paymob's test ones. */
export const paymobLive = () => paymobEnabled() && !paymobMissing().length && !/_test_/.test(config.paymob.secretKey);

export async function createCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
  if (!paymobEnabled()) {
    return { provider: 'test', providerRef: `test_${req.paymentId}`, checkoutUrl: `${config.publicAppUrl}/dev/pay/${req.paymentId}` };
  }
  const missing = paymobMissing();
  if (missing.length) {
    console.error(`[paymob] cannot take payments, missing: ${missing.join(', ')}`);
    throw new AppError(503, 'payments_not_ready', 'Online payment is not ready yet. Please try again later.');
  }
  const res = await fetch('https://accept.paymob.com/v1/intention/', {
    method: 'POST',
    headers: { Authorization: `Token ${config.paymob.secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: req.amount,
      currency: 'EGP',
      payment_methods: config.paymob.integrationIds,
      items: [{ name: req.description.slice(0, 50), amount: req.amount, quantity: 1 }],
      billing_data: {
        first_name: req.customer.firstName || 'Guest',
        last_name: req.customer.lastName || 'Guest',
        email: req.customer.email || 'guest@xtra.eg',
        phone_number: req.customer.phone,
        country: 'EG',
      },
      special_reference: req.paymentId,
      notification_url: `${config.publicAppUrl}/webhooks/paymob`,
      redirection_url: returnUrl(req.paymentId, req.redirectUrl),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Paymob intention failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { id: string; client_secret: string };
  return {
    provider: 'paymob',
    providerRef: String(data.id),
    checkoutUrl: `https://accept.paymob.com/unifiedcheckout/?publicKey=${encodeURIComponent(config.paymob.publicKey)}&clientSecret=${encodeURIComponent(data.client_secret)}`,
  };
}

/** Where Paymob sends the guest back: our own address first, which reads the signed result, then their page. */
export const returnUrl = (paymentId: string, to: string) =>
  `${config.publicAppUrl}/pay/return/${paymentId}/${Buffer.from(to.replace(config.publicAppUrl, '') || '/').toString('base64url')}`;

/** The result in the guest's address bar has flat names; give it the callback's shape. Values stay text, as they were signed. */
export function txnFromReturn(q: Record<string, string | undefined>) {
  return {
    ...q,
    order: { id: q.order ?? q.order_id, merchant_order_id: q.merchant_order_id },
    source_data: { pan: q['source_data.pan'], sub_type: q['source_data.sub_type'], type: q['source_data.type'] },
  };
}

/** Field order Paymob uses for the transaction-processed callback HMAC. */
const HMAC_FIELDS = [
  'amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id',
  'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id',
  'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success',
];

const pick = (obj: any, p: string) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

export function paymobHmac(txn: Record<string, unknown>, secret = config.paymob.hmacSecret) {
  const concat = HMAC_FIELDS.map((f) => {
    const v = pick(txn, f);
    return v === undefined || v === null ? '' : String(v);
  }).join('');
  return crypto.createHmac('sha512', secret).update(concat).digest('hex');
}

export function verifyPaymobHmac(txn: Record<string, unknown>, hmac: string, secret = config.paymob.hmacSecret) {
  if (!secret || !hmac) return false;
  const expected = Buffer.from(paymobHmac(txn, secret));
  const given = Buffer.from(hmac.toLowerCase());
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/**
 * Give money back on a paid Paymob transaction (whole or part). With no keys
 * set (test checkout), nothing is sent and a test reference comes back.
 */
export async function refundTransaction(transactionId: string, amount: number): Promise<{ ref: string }> {
  if (!paymobEnabled() || transactionId.startsWith('test_')) return { ref: `test_refund_${Date.now()}` };
  const res = await fetch('https://accept.paymob.com/api/acceptance/void_refund/refund', {
    method: 'POST',
    headers: { Authorization: `Token ${config.paymob.secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction_id: transactionId, amount_cents: amount }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => { throw new Error('Paymob did not answer. Look at this payment in Paymob before you try again.'); });
  const text = await res.text();
  if (!res.ok) throw new Error(`Paymob refund failed: ${res.status} ${text.slice(0, 200)}`);
  let data: { id?: number | string; success?: boolean; data?: { message?: string } } = {};
  try { data = JSON.parse(text); } catch { /* keep empty */ }
  if (data.success === false) throw new Error(`Paymob refused the refund: ${data.data?.message ?? 'no reason given'}`);
  return { ref: String(data.id ?? '') };
}
