import { BusinessDb } from './db';
import { addDays, cycleDates, daysBetween, nextWeekdayAfter, weekdayIndex, weekdayOf } from './dates';
import { appendRemark } from './remarks';
import logger from '../utils/logger';

/**
 * Creates a customer's next cycle: 4 weekly deliveries on the fixed day, or 8
 * biweekly (fixed day plus the second day each week). Payment starts PENDING
 * with the full pack to collect. Renewal is the business's main revenue leak,
 * so saying "renew" alone locks the next cycle in.
 *
 * The new cycle continues from the previous cycle's last delivery rather than
 * from today. If the nightly sweep missed a few days, the customer's usual day
 * this week is still kept instead of jumping a week.
 */

export interface RenewalResult {
  ok: boolean;
  message: string;
  firstDelivery?: string;
}

interface SubscriptionRow {
  id: number;
  package_name: string;
  pack_amount: number;
  frequency: string;
  day: string;
  day2: string;
}

export function createNextCycle(db: BusinessDb, customerId: string, today: string): RenewalResult {
  const subscription = db.prepare(`
    SELECT id, package_name, pack_amount, frequency, day, day2
    FROM subscriptions WHERE customer_id = ? ORDER BY status = 'CLOSED', id DESC LIMIT 1
  `).get(customerId) as SubscriptionRow | undefined;
  if (!subscription) {
    return { ok: false, message: `No subscription found for #${customerId}.` };
  }

  // Don't stack a cycle on top of one that still has deliveries ahead.
  const { n: planned } = db.prepare(`
    SELECT COUNT(*) AS n FROM deliveries d
    JOIN cycles cy ON d.cycle_id = cy.id
    WHERE cy.subscription_id = ? AND d.status = 'PLANNED'
      AND COALESCE(NULLIF(d.changed_date, ''), d.planned_date) >= ?
  `).get(subscription.id, today) as { n: number };
  if (planned > 0) {
    return { ok: false, message: `#${customerId} still has ${planned} planned deliveries — no new cycle created.` };
  }

  const biweekly = subscription.frequency === 'BIWEEKLY';
  const deliveriesPlanned = biweekly ? 8 : 4;
  const perDelivery = subscription.pack_amount / deliveriesPlanned;

  const lastDelivery = (db.prepare(`
    SELECT MAX(COALESCE(NULLIF(d.changed_date, ''), d.planned_date)) AS last_date
    FROM deliveries d JOIN cycles cy ON d.cycle_id = cy.id
    WHERE cy.subscription_id = ?
  `).get(subscription.id) as { last_date: string | null }).last_date;

  // Day cells like "Thursday n Sunday" don't parse, so fall back to the cadence actually delivered.
  let fixedDay = weekdayIndex(subscription.day);
  if (fixedDay < 0 && lastDelivery) fixedDay = weekdayOf(lastDelivery);

  let firstDate = fixedDay >= 0 ? nextWeekdayAfter(lastDelivery ?? today, fixedDay) : addDays(today, 1);
  // Today's sheet has already gone out, so never plan today or earlier.
  while (firstDate <= today) firstDate = addDays(firstDate, 7);

  db.transaction(() => {
    const cycleId = db.prepare(`
      INSERT INTO cycles (subscription_id, renewal_date, deliveries_planned, pack_amount,
                          per_delivery_revenue, payment_status, collect, remarks)
      VALUES (?, ?, ?, ?, ?, 'PENDING', ?, 'Auto-created on renewal')
    `).run(subscription.id, today, deliveriesPlanned, subscription.pack_amount, perDelivery, subscription.pack_amount)
      .lastInsertRowid as number;

    const insertDelivery = db.prepare(`
      INSERT INTO deliveries (cycle_id, seq, planned_date, status) VALUES (?, ?, ?, 'PLANNED')`);
    cycleDates(firstDate, subscription.frequency, subscription.day2).forEach((date, index) => {
      insertDelivery.run(cycleId, index + 1, date);
    });

    db.prepare(`UPDATE subscriptions SET status = 'ACTIVE' WHERE id = ?`).run(subscription.id);
  })();

  appendRemark(db, customerId, `Renewed - ${deliveriesPlanned} del from ${firstDate}`, today);
  logger.info({ customer: customerId, firstDate, deliveriesPlanned }, 'Renewal cycle created');

  return {
    ok: true,
    firstDelivery: firstDate,
    message: `${subscription.package_name} ₹${subscription.pack_amount} renewed: ${deliveriesPlanned} deliveries starting ${firstDate}${biweekly ? ' (biweekly — check the second weekday!)' : ''}. Payment pending ₹${subscription.pack_amount}.`
  };
}

export interface AutoRenewSummary {
  renewed: Array<{ customerId: string; name: string; firstDelivery: string }>;
  /** Dormant longer than `withinDays`: left alone, surfaced for a human to check before resuming. */
  flagged: Array<{ customerId: string; name: string; lastDelivery: string; daysSince: number }>;
}

/**
 * Nightly safety net. Customers almost never text "renew", so without this every
 * subscription silently drops off the delivery sheet once its cycle runs out.
 * It mirrors renewalsDue in paymentRun.ts but acts instead of only reporting.
 *
 * Gift subscriptions (G- IDs) are excluded: they are bounded by design and wait
 * for an explicit renew. A subscription dormant longer than `withinDays` is
 * flagged rather than renewed, so a lapsed one isn't silently resurrected.
 */
export function autoRenewDueSubscriptions(db: BusinessDb, today: string, withinDays: number = 21): AutoRenewSummary {
  const rows = db.prepare(`
    SELECT c.id AS customer_id, c.name,
           MAX(COALESCE(NULLIF(d.changed_date, ''), d.planned_date)) AS last_delivery
    FROM subscriptions s
    JOIN customers c ON s.customer_id = c.id
    JOIN cycles cy ON cy.subscription_id = s.id
    JOIN deliveries d ON d.cycle_id = cy.id
    WHERE s.status = 'ACTIVE' AND s.is_gift = 0
    GROUP BY s.id
    HAVING last_delivery < ?
    ORDER BY last_delivery DESC
  `).all(today) as Array<{ customer_id: string; name: string; last_delivery: string }>;

  const summary: AutoRenewSummary = { renewed: [], flagged: [] };

  for (const row of rows) {
    const daysSince = daysBetween(row.last_delivery, today);
    if (daysSince > withinDays) {
      summary.flagged.push({ customerId: row.customer_id, name: row.name, lastDelivery: row.last_delivery, daysSince });
      continue;
    }
    const result = createNextCycle(db, row.customer_id, today);
    if (result.firstDelivery) {
      summary.renewed.push({ customerId: row.customer_id, name: row.name, firstDelivery: result.firstDelivery });
    }
  }

  if (summary.renewed.length > 0 || summary.flagged.length > 0) {
    logger.info(
      { renewed: summary.renewed.length, flagged: summary.flagged.length, withinDays },
      'Auto-renewal sweep complete'
    );
  }

  return summary;
}

const DORMANT_TAG = 'auto_renew_dormant';

/**
 * Puts dormant customers on the owner dashboard's Review queue (group_update_log
 * with escalated=1), not just in the server log. group_update_log needs a
 * message row, so each flag gets a synthetic "system" message. Customers who
 * already have an open flag are skipped, so a permanently dormant subscriber
 * doesn't reappear every night.
 */
export function flagDormantForReview(db: BusinessDb, flagged: AutoRenewSummary['flagged'], now: string): number {
  const alreadyOpen = db.prepare(`
    SELECT 1 FROM group_update_log
    WHERE matched_customer_id = ? AND action_taken = ? AND resolved_at IS NULL
  `);
  const insertMessage = db.prepare(`
    INSERT INTO group_messages (participant, message_text, received_at, processed_at)
    VALUES ('system', ?, ?, ?)
  `);
  const insertLog = db.prepare(`
    INSERT INTO group_update_log (message_id, classification, matched_customer_id, action_taken, escalated, escalation_reason, created_at)
    VALUES (?, 'NOTE', ?, ?, 1, ?, ?)
  `);

  let created = 0;
  for (const item of flagged) {
    if (alreadyOpen.get(item.customerId, DORMANT_TAG)) continue;
    const text = `#${item.customerId} ${item.name} has had no delivery in ${item.daysSince} days (last: ${item.lastDelivery}) and wasn't auto-renewed.`;
    const messageId = insertMessage.run(text, now, now).lastInsertRowid as number;
    insertLog.run(
      messageId,
      item.customerId,
      DORMANT_TAG,
      `Subscription dormant ${item.daysSince}d — confirm still active (renew #${item.customerId}) or mark it closed.`,
      now
    );
    created++;
  }
  return created;
}
