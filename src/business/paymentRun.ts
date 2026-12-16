import { BusinessDb } from './db';
import { addDays, daysBetween, ordinal, todayIST } from './dates';
import { PaymentStatus, primaryPhone } from './parse';

/**
 * The daily payment-message run, the job the owner's team otherwise does by hand
 * from the sheet. For each delivery that went out on `date`, produce the owner's
 * fixed "received" or "not received" template. A delivery that completes the
 * cycle also gets the renewal line, the revenue moment the owner chases from memory.
 */

export interface PaymentMessage {
  customerId: string;
  name: string;
  phone: string;
  kind: 'RECEIVED' | 'PAYMENT_DUE' | 'CYCLE_COMPLETE';
  message: string;
}

interface DueDelivery {
  customer_id: string;
  name: string;
  phones: string;
  seq: number;
  deliveries_planned: number;
  payment_status: PaymentStatus;
  collect: number;
  pack_amount: number;
  package_name: string;
}

/** Complimentary, in-process and cancelled payments (corporates, gifts) are never chased. */
const NOT_CHASED = new Set<PaymentStatus>(['COMPLIMENTARY', 'IN_PROCESS', 'CANCELLED']);

/** The first number of a '//'-separated phone list. */
export function buildPaymentMessages(db: BusinessDb, date: string): PaymentMessage[] {
  const rows = db.prepare(`
    SELECT c.id AS customer_id, c.name, c.phones,
           d.seq, cy.deliveries_planned, cy.payment_status, cy.collect,
           cy.pack_amount, s.package_name
    FROM deliveries d
    JOIN cycles cy ON d.cycle_id = cy.id
    JOIN subscriptions s ON cy.subscription_id = s.id
    JOIN customers c ON s.customer_id = c.id
    WHERE s.status != 'CLOSED'
      AND d.status IN ('PLANNED', 'DELIVERED')
      AND COALESCE(NULLIF(d.changed_date, ''), d.planned_date) = ?
    ORDER BY c.zone, c.name
  `).all(date) as DueDelivery[];

  const messages: PaymentMessage[] = [];

  for (const row of rows) {
    if (NOT_CHASED.has(row.payment_status)) continue;

    const delivery = `${ordinal(row.seq)} of your ${row.deliveries_planned} deliveries`;
    const received = row.payment_status === 'COMPLETED';
    let message = received
      ? `Dear ${row.name}, yesterday we had sent the ${delivery} and we have received the payment. Thank you! 🌸`
      : `Dear ${row.name}, yesterday we had sent the ${delivery} and we have not received the payment. Kindly pay ₹${row.collect > 0 ? row.collect : row.pack_amount} on this number. 🙏`;
    let kind: PaymentMessage['kind'] = received ? 'RECEIVED' : 'PAYMENT_DUE';

    if (row.seq >= row.deliveries_planned) {
      message += ` This completes your current ${row.package_name} cycle — shall we continue with your next cycle? Just reply "renew". 🌸`;
      kind = 'CYCLE_COMPLETE';
    }

    messages.push({
      customerId: row.customer_id,
      name: row.name,
      phone: primaryPhone(row.phones),
      kind,
      message
    });
  }

  return messages;
}

export interface RenewalDue {
  customerId: string;
  name: string;
  phone: string;
  packageName: string;
  packAmount: number;
  lastDelivery: string;
  daysSince: number;
}

/**
 * The renewal chase list: active subscriptions whose last delivery fell within
 * `withinDays` before `asOf`. Freshest first, since they are most likely to renew.
 */
export function renewalRecords(db: BusinessDb, asOf: string, withinDays: number) {
  const rows = db.prepare(`
    SELECT c.id AS customer_id, c.name, c.phones, s.package_name, s.pack_amount, s.id AS subscription_id,
           MAX(COALESCE(NULLIF(d.changed_date, ''), d.planned_date)) AS last_delivery
    FROM subscriptions s
    JOIN customers c ON s.customer_id = c.id
    JOIN cycles cy ON cy.subscription_id = s.id
    JOIN deliveries d ON d.cycle_id = cy.id
    WHERE s.status = 'ACTIVE'
    GROUP BY s.id
    HAVING last_delivery < ? AND last_delivery >= ?
    ORDER BY last_delivery DESC
  `).all(asOf, addDays(asOf, -withinDays)) as Array<{
    customer_id: string; name: string; phones: string; package_name: string;
    pack_amount: number; last_delivery: string; subscription_id:number;
  }>;

  return rows.map(row => ({
    subscriptionId: row.subscription_id,
    customerId: row.customer_id,
    name: row.name,
    phone: primaryPhone(row.phones),
    packageName: row.package_name,
    packAmount: row.pack_amount,
    lastDelivery: row.last_delivery,
    daysSince: daysBetween(row.last_delivery, asOf)
  }));
}

export function renewalsDue(db: BusinessDb, asOf: string = todayIST(), withinDays: number = 21): RenewalDue[] {
  return renewalRecords(db,asOf,withinDays).map(({subscriptionId,...record})=>record);
}
