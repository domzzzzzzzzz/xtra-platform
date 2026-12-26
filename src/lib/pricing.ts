/**
 * All money maths in one place. Amounts are integer piastres, rates are
 * basis points. Rounding is half-up to the nearest piastre at each step,
 * the same way a printed bill is read.
 */

export const pct = (amount: number, bps: number) => Math.round((amount * bps) / 10000);

export type BillInput = {
  items: { unitPrice: number; qty: number }[];
  minSpend: number;
  serviceBps: number;
  vatBps: number;
  depositPaid: number;
  /** Given by a manager: a percent (1..100) or an amount, off the bill before service and VAT. */
  off?: { percent?: number | null; amount?: number | null } | null;
};

export type Bill = {
  subtotal: number;
  minSpend: number;
  minSpendTopUp: number;
  discount: number;
  /** Set when the discount is a percent. */
  discountPercent: number | null;
  service: number;
  vat: number;
  depositCredit: number;
  total: number;
};

/**
 * Table bill. If the table ordered less than the area's minimum spend the
 * difference is added as a top-up. A discount comes off that base, service is
 * charged on what is left, VAT on that + service, and a paid deposit is taken off the end.
 */
export function computeBill(i: BillInput): Bill {
  const subtotal = i.items.reduce((s, it) => s + it.unitPrice * it.qty, 0);
  const minSpendTopUp = Math.max(0, i.minSpend - subtotal);
  const full = subtotal + minSpendTopUp;
  const discountPercent = i.off?.percent ?? null;
  const discount = Math.min(full, discountPercent != null ? pct(full, discountPercent * 100) : i.off?.amount ?? 0);
  const base = full - discount;
  const service = pct(base, i.serviceBps);
  const vat = pct(base + service, i.vatBps);
  const gross = base + service + vat;
  const depositCredit = Math.min(i.depositPaid, gross);
  return { subtotal, minSpend: i.minSpend, minSpendTopUp, discount, discountPercent, service, vat, depositCredit, total: gross - depositCredit };
}

export type TicketTotalsInput = {
  lines: { unitPrice: number; qty: number }[];
  /** Add-ons of the order, in total. A promo code does not touch them. */
  addons?: number;
  percentOff: number; // 0..100
  feeBps: number;
  feeVatBps: number;
};

export type TicketTotals = {
  subtotal: number;
  discount: number;
  fee: number;
  feeVat: number;
  total: number;
};

/**
 * Ticket checkout. The promo discount applies to the ticket price. The
 * booking fee is a % of the discounted price, and VAT is charged on the fee
 * only. A 100% code makes the tickets free (no fee either). Add-ons are part of
 * the subtotal and carry the booking fee, but no promo discount.
 */
export function computeTicketTotals(i: TicketTotalsInput): TicketTotals {
  const tickets = i.lines.reduce((s, l) => s + l.unitPrice * l.qty, 0);
  const subtotal = tickets + (i.addons ?? 0);
  const discount = pct(tickets, Math.max(0, Math.min(100, i.percentOff)) * 100);
  const net = subtotal - discount;
  const fee = pct(net, i.feeBps);
  const feeVat = pct(fee, i.feeVatBps);
  return { subtotal, discount, fee, feeVat, total: net + fee + feeVat };
}

type Priced = { price: number; phases?: { name: string; price: number; until: string | null; qty: number | null }[] | null };

/**
 * The price of a ticket type right now. A step is over once its date passed or
 * its number of tickets is sold; after the last one the regular price applies.
 * `sold` counts tickets bought or being paid for, not invitations.
 */
export function priceNow(z: Priced, sold: number, now = new Date()) {
  const open = (z.phases ?? []).filter((p) => (!p.until || new Date(p.until) > now) && (p.qty == null || sold < p.qty));
  const cur = open[0];
  if (!cur) return { price: z.price, phase: null };
  return { price: cur.price, phase: { name: cur.name, until: cur.until, left: cur.qty == null ? null : cur.qty - sold, next: open[1]?.price ?? z.price } };
}

/** Prices `qty` tickets one after another, so an order that crosses a step pays each part at its own price. */
export function priceRuns(z: Priced, sold: number, qty: number, now = new Date()) {
  const runs: { qty: number; unitPrice: number }[] = [];
  for (let n = 0; n < qty;) {
    const { price, phase } = priceNow(z, sold + n, now);
    const take = Math.min(qty - n, phase?.left ?? qty);
    const last = runs[runs.length - 1];
    if (last?.unitPrice === price) last.qty += take; else runs.push({ qty: take, unitPrice: price });
    n += take;
  }
  return runs;
}

/** Points earned for a spend, e.g. 1 point per EGP 100 (10000 piastres). */
export const pointsFor = (spend: number, pointsPerAmount: number) =>
  pointsPerAmount > 0 ? Math.floor(spend / pointsPerAmount) : 0;
