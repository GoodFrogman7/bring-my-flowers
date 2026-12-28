import type { Order } from '../types';

type Paid = { action: 'confirm'; order: Order; receipt: string };
type Close = { action: 'cancel'; order: Order; reason: 'expired' | 'cancelled' };
type Review = { action: 'review' | 'ignore'; reason: string };
type Decision = Paid | Close | Review;

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0;
}

// Use only after checking the signature on the original HTTP body.
// A link ID is stored in payment_id while pending, then replaced by the receipt ID.
export function reviewLink(orders: Order[], event: string, payload: any): Decision {
  const review = (reason: string): Review => ({action: 'review', reason});
  const ignore = (reason: string): Review => ({action: 'ignore', reason});
  if (!['payment_link.paid', 'payment_link.expired', 'payment_link.cancelled'].includes(event)) {
    return ignore('Unrelated event');
  }
  const link = payload?.payment_link?.entity;
  const ref = link?.notes?.order_id;
  if (!validId(ref) || !validId(link.id)) return review('Missing link or local order reference');
  const matches = orders.filter(o => o.order_id === ref);
  if (matches.length !== 1) return review('Expected exactly one order');
  const order = matches[0];
  if (order.status !== 'PENDING_PAYMENT') return ignore('Order already closed or fulfilled');
  if (order.payment_status !== 'PENDING' || order.payment_id !== link.id ||
      orders.filter(o=>o.payment_id === link.id).length !== 1) return review('Unmatched pending link');
  const paise = Math.round(order.amount * 100);
  if (!Number.isSafeInteger(paise) || paise <= 0 || paise / 100 !== order.amount ||
      link.currency !== 'INR' || link.amount !== paise) return review('Incorrect order amount or currency');

  if (event !== 'payment_link.paid') {
    const reason = event === 'payment_link.expired' ? 'expired' : 'cancelled';
    if (link.status !== reason || link.amount_paid !== 0 || payload?.payment?.entity?.captured === true) {
      return review('A partially paid or inconsistent link cannot release stock');
    }
    return { action: 'cancel', order, reason };
  }
  const receipt = payload?.payment?.entity;
  if (link.status !== 'paid' || link.amount_paid !== paise ||
      !validId(receipt?.id) || receipt.currency !== 'INR' || receipt.amount !== paise ||
      !validId(link.order_id) || receipt.order_id !== link.order_id ||
      receipt.status !== 'captured' || receipt.captured !== true || receipt.amount_refunded !== 0 ||
      receipt.refund_status != null || receipt.id === link.id) return review('Require a full, captured, unrefunded payment for this link');
  if (orders.some(o=>o.payment_id === receipt.id)) return review('Receipt already recorded');
  return { action: 'confirm', order, receipt: receipt.id };
}

// Serialize the read/decision/write sequence inside one process. A production
// service with multiple workers needs a durable transactional store and outbox.
export function serialPayments() {
  let tail = Promise.resolve();
  return (task: () => Promise<void>) => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
}

/** Recheck the current storage snapshot immediately before a single write. */
export function pendingRow(orders: Order[], expected: Order, receipt: string): number {
  if (!validId(expected.payment_id) || !validId(receipt) || !validId(expected.order_id) ||
      expected.payment_id === receipt || !Number.isFinite(expected.amount) || expected.amount <= 0 ||
      orders.some(row => row.payment_id === receipt)) return -1;
  const index = orders.findIndex(row => row.order_id === expected.order_id);
  if (index < 0 || orders.some((row, i) => i !== index &&
      (row.order_id === expected.order_id || row.payment_id === expected.payment_id))) return -1;
  const row = orders[index];
  return row.status === 'PENDING_PAYMENT' && row.payment_status === 'PENDING' &&
    row.payment_id === expected.payment_id && row.amount === expected.amount &&
    row.customer_phone === expected.customer_phone && row.date === expected.date ? index : -1;
}
