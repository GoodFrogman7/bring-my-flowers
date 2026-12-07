import { createHash } from 'crypto';
import { BusinessDb } from './db';
import { todayIST } from './dates';

/** Limits apply to details, never to aggregate counts. All queries are read-only. */
const DETAIL_LIMIT = 50;
const TEXT_LIMIT = 240;
const DAY_MS = 86_400_000;

function validDate(value: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function requireDate(value: string, field: string): void {
  if (!validDate(value)) throw new Error(`${field} must be a real calendar date in YYYY-MM-DD format (0001–9999)`);
}

function clip(value: unknown): string {
  const text = String(value ?? '');
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}… [truncated]` : text;
}

/** Table names below are internal constants; no caller-provided SQL identifiers. */
function supports(db: BusinessDb, table: string, required: string[]): boolean {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) return false;
  const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as Array<{ name: string }>;
  return required.every(column => columns.some(candidate => candidate.name === column));
}

function count(db: BusinessDb, sql: string, ...params: string[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n;
}

function ageDays(date: string | null, asOf: string): number | null {
  return date && validDate(date) ? Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY_MS) : null;
}

export interface SourceFreshness {
  /** Reference day in Asia/Kolkata; this is not a historical database snapshot. */
  asOf: string;
  groupMessages: {
    available: boolean; count: number | null; pending: number | null;
    latestReceivedAt: string | null; latestRef: string | null; ageDays: number | null;
  };
  deliveryLog: { available: boolean; count: number | null; latestDate: string | null; ageDays: number | null };
  unresolvedReviews: number | null;
  preparation: { proposalsAvailable: boolean; pendingProposals: number | null; versionsAvailable: boolean; savedVersions: number | null };
  warnings: string[];
}

/** Source recency is observable; completeness and successful synchronization are not. */
export function getSourceFreshness(db: BusinessDb, asOf: string): SourceFreshness {
  requireDate(asOf, 'asOf');
  return db.inTransaction
    ? readSourceFreshness(db, asOf)
    : db.transaction(() => readSourceFreshness(db, asOf)).deferred();
}

function readSourceFreshness(db: BusinessDb, asOf: string): SourceFreshness {
  const warnings: string[] = [];
  const messagesAvailable = supports(db, 'group_messages', ['id', 'received_at', 'processed_at']);
  let latestReceivedAt: string | null = null;
  let latestRef: string | null = null;
  let messageAge: number | null = null;
  if (messagesAvailable) {
    const latest = db.prepare(`SELECT id, received_at FROM group_messages
      WHERE trim(received_at) <> '' ORDER BY julianday(received_at) DESC, id DESC LIMIT 1`)
      .get() as { id: number; received_at: string } | undefined;
    if (latest) {
      latestReceivedAt = clip(latest.received_at);
      latestRef = `group_messages:${latest.id}`;
      // Require an explicit offset: timezone-less strings must not inherit the host timezone.
      if (validDate(latest.received_at.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(latest.received_at)
        && Number.isFinite(Date.parse(latest.received_at))) {
        messageAge = ageDays(todayIST(new Date(latest.received_at)), asOf);
      } else warnings.push('Latest stored chat timestamp is invalid or has no timezone; chat freshness is unknown.');
    }
  }
  const logsAvailable = supports(db, 'delivery_log', ['date']);
  const latestDate = logsAvailable
    ? (db.prepare("SELECT MAX(NULLIF(trim(date), '')) AS latest FROM delivery_log").get() as { latest: string | null }).latest
    : null;
  const logAge = ageDays(latestDate, asOf);
  const reviewsAvailable = supports(db, 'group_update_log', ['escalated', 'resolved_at']);
  const proposalsAvailable = supports(db, 'delivery_proposals', ['status']);
  const versionsAvailable = supports(db, 'sheet_versions', ['id', 'date', 'version', 'created_at']);
  const result: SourceFreshness = {
    asOf,
    groupMessages: {
      available: messagesAvailable,
      count: messagesAvailable ? count(db, 'SELECT COUNT(*) n FROM group_messages') : null,
      pending: messagesAvailable ? count(db, "SELECT COUNT(*) n FROM group_messages WHERE processed_at IS NULL OR trim(processed_at) = ''") : null,
      latestReceivedAt, latestRef, ageDays: messageAge
    },
    deliveryLog: {
      available: logsAvailable,
      count: logsAvailable ? count(db, 'SELECT COUNT(*) n FROM delivery_log') : null,
      latestDate: latestDate === null ? null : clip(latestDate), ageDays: logAge
    },
    unresolvedReviews: reviewsAvailable ? count(db, "SELECT COUNT(*) n FROM group_update_log WHERE escalated=1 AND (resolved_at IS NULL OR trim(resolved_at)='')") : null,
    preparation: {
      proposalsAvailable, pendingProposals: proposalsAvailable ? count(db, "SELECT COUNT(*) n FROM delivery_proposals WHERE status='PENDING'") : null,
      versionsAvailable, savedVersions: versionsAvailable ? count(db, 'SELECT COUNT(*) n FROM sheet_versions') : null
    }, warnings
  };
  if (!messagesAvailable) warnings.push('Chat source table is unavailable; missing chat evidence is not a zero-message result.');
  else if (!latestReceivedAt) warnings.push('No dated chat messages are stored; current instructions cannot be verified.');
  if (!logsAvailable) warnings.push('Delivery log table is unavailable; actual outcomes cannot be established from it.');
  else if (!latestDate) warnings.push('No dated feedback/log rows are stored; missing outcomes do not mean no deliveries occurred.');
  else if (logAge === null) warnings.push('Latest delivery log date is invalid; feedback freshness is unknown.');
  for (const [source, age] of [['Chat', messageAge], ['Feedback/log', logAge]] as const) {
    if (age !== null && age > 1) warnings.push(`${source} source is ${age} calendar days old as of ${asOf}; it is stale for daily operations.`);
    if (age !== null && age < 0) warnings.push(`${source} source contains dates after ${asOf}; this result is not a historical snapshot.`);
  }
  if (result.groupMessages.pending) warnings.push(`${result.groupMessages.pending} stored chat messages are unprocessed; their instructions may not be reflected in schedules.`);
  if (result.unresolvedReviews) warnings.push(`${result.unresolvedReviews} escalated chat actions await review.`);
  if (!reviewsAvailable) warnings.push('Review queue table is unavailable; review status is unknown.');
  if (result.preparation.pendingProposals) warnings.push(`${result.preparation.pendingProposals} delivery proposals await a decision.`);
  warnings.push('Source dates describe stored records, not last import time or proof that all WhatsApp messages and final sheets were received.');
  return result;
}

interface EvidencePage<T> { available: boolean; count: number | null; rows: T[]; omitted: number }
export interface ScheduleEvidence {
  ref: string; deliveryId: number; customerId: string | null; oneTimeOrderId: string | null;
  plannedDate: string; effectiveDate: string; status: string; subscriptionStatus: string | null;
}
export interface RawFeedbackEvidence {
  ref: string; rowId: number; customerId: string; source: string; date: string;
  flowers: string; consumables: string; deliveredBy: string; feedback: string; cashReported: number;
  hasRecordedDetails: boolean; interpretation: 'raw_import_not_completion_proof';
}
export interface DeliveryEvidence {
  date: string; asOf: string;
  schedules: EvidencePage<ScheduleEvidence> & { byStatus: Record<string, number> };
  oneTimeOrders: EvidencePage<{ ref: string; orderId: string; scheduledDate: string; dateBasis: 'delivery_date' | 'booking_date_fallback'; paymentStatus: string }>;
  rawFeedback: EvidencePage<RawFeedbackEvidence> & { blankRows: number | null };
  preparation: { pendingForDate: number | null; savedVersions: number | null; latestVersion: { ref: string; version: number; createdAt: string } | null };
  freshness: SourceFreshness;
  warnings: string[];
}

/**
 * Separates schedule state from raw imported rows. importFeedback inserts every
 * ID-bearing row, even blank/planned rows, and does not verify completion.
 * No join on customer/date can safely turn those sources into a delivery claim.
 */
export function getDeliveryEvidence(db: BusinessDb, date: string, asOf: string = todayIST()): DeliveryEvidence {
  requireDate(date, 'date');
  requireDate(asOf, 'asOf');
  return db.inTransaction
    ? readDeliveryEvidence(db, date, asOf)
    : db.transaction(() => readDeliveryEvidence(db, date, asOf)).deferred();
}

function readDeliveryEvidence(db: BusinessDb, date: string, asOf: string): DeliveryEvidence {
  const freshness = getSourceFreshness(db, asOf);
  const warnings = [...freshness.warnings,
    'Schedule rows and counts are raw records, including HOLD/CLOSED subscriptions; they are not the operational due-delivery list. Check subscriptionStatus before assessing eligibility.',
    'PLANNED is a schedule; DELIVERED is a recorded database status, not independently verified proof of delivery.',
    'Feedback rows, flowers, driver names, payment fields, and saved sheet versions alone do not establish completed delivery. Do not add counts across these overlapping sources.'];
  const scheduleAvailable = supports(db, 'deliveries', ['id', 'cycle_id', 'one_time_order_id', 'planned_date', 'changed_date', 'status']);
  const linksAvailable = supports(db, 'cycles', ['id', 'subscription_id']) && supports(db, 'subscriptions', ['id', 'customer_id', 'status']);
  const effectiveDate = "COALESCE(NULLIF(trim(d.changed_date), ''), d.planned_date)";
  const schedules: DeliveryEvidence['schedules'] = { available: scheduleAvailable, count: null, byStatus: {}, rows: [], omitted: 0 };
  if (scheduleAvailable) {
    schedules.count = count(db, `SELECT COUNT(*) n FROM deliveries d WHERE ${effectiveDate}=?`, date);
    const statuses = db.prepare(`SELECT CASE WHEN d.status IN ('PLANNED','DELIVERED','HELD','SKIPPED','RETURNED') THEN d.status ELSE 'UNKNOWN' END status,
      COUNT(*) n FROM deliveries d WHERE ${effectiveDate}=? GROUP BY 1`).all(date) as Array<{ status: string; n: number }>;
    for (const status of statuses) schedules.byStatus[status.status] = status.n;
    const rows = db.prepare(`SELECT d.id, d.one_time_order_id, d.planned_date, ${effectiveDate} effective_date, d.status,
      ${linksAvailable ? 's.customer_id' : 'NULL'} customer_id,
      ${linksAvailable ? 's.status' : 'NULL'} subscription_status FROM deliveries d
      ${linksAvailable ? 'LEFT JOIN cycles cy ON cy.id=d.cycle_id LEFT JOIN subscriptions s ON s.id=cy.subscription_id' : ''}
      WHERE ${effectiveDate}=? ORDER BY d.id LIMIT ?`).all(date, DETAIL_LIMIT) as Array<{ id: number; customer_id: string | null; one_time_order_id: string | null; planned_date: string; effective_date: string; status: string; subscription_status: string | null }>;
    schedules.rows = rows.map(row => ({ ref: `deliveries:${row.id}`, deliveryId: row.id,
      customerId: row.customer_id === null ? null : clip(row.customer_id), oneTimeOrderId: row.one_time_order_id === null ? null : clip(row.one_time_order_id),
      plannedDate: clip(row.planned_date), effectiveDate: row.effective_date, status: clip(row.status),
      subscriptionStatus: row.subscription_status === null ? null : clip(row.subscription_status) }));
    schedules.omitted = schedules.count - schedules.rows.length;
    if (!linksAvailable) warnings.push('Subscription linkage is unavailable; schedule customer identities and subscription eligibility are unknown.');
  } else warnings.push('Delivery schedule table is unavailable or incompatible.');

  const oneTimeAvailable = supports(db, 'one_time_orders', ['id', 'date', 'delivery_date', 'payment_status']);
  const orderDate = "COALESCE(NULLIF(trim(delivery_date), ''), date)";
  const oneTimeOrders: DeliveryEvidence['oneTimeOrders'] = { available: oneTimeAvailable, count: null, rows: [], omitted: 0 };
  if (oneTimeAvailable) {
    oneTimeOrders.count = count(db, `SELECT COUNT(*) n FROM one_time_orders WHERE ${orderDate}=?`, date);
    const rows = db.prepare(`SELECT id, delivery_date, payment_status FROM one_time_orders WHERE ${orderDate}=? ORDER BY id LIMIT ?`)
      .all(date, DETAIL_LIMIT) as Array<{ id: string; delivery_date: string; payment_status: string }>;
    oneTimeOrders.rows = rows.map(row => ({ ref: `one_time_orders:${row.id.length <= TEXT_LIMIT ? row.id : createHash('sha256').update(row.id).digest('hex')}`, orderId: clip(row.id), scheduledDate: date,
      dateBasis: row.delivery_date.trim() ? 'delivery_date' : 'booking_date_fallback', paymentStatus: clip(row.payment_status) }));
    oneTimeOrders.omitted = oneTimeOrders.count - oneTimeOrders.rows.length;
    if (count(db, `SELECT COUNT(*) n FROM one_time_orders WHERE ${orderDate}=? AND trim(delivery_date)=''`, date)) {
      warnings.push('Some one-time orders have no delivery date; booking dates are shown as a fallback and require confirmation.');
    }
  } else warnings.push('One-time order table is unavailable or incompatible.');

  const logAvailable = supports(db, 'delivery_log', ['id', 'customer_id', 'date', 'source', 'flowers', 'consumables', 'delivered_by', 'feedback', 'cash_collected']);
  const blank = ['flowers', 'consumables', 'delivered_by', 'feedback']
    .map(column => `trim(COALESCE(${column},''), char(9)||char(10)||char(11)||char(12)||char(13)||' '||char(160))=''`)
    .join(' AND ') + ' AND COALESCE(cash_collected,0)=0';
  const rawFeedback: DeliveryEvidence['rawFeedback'] = { available: logAvailable, count: null, blankRows: null, rows: [], omitted: 0 };
  if (logAvailable) {
    rawFeedback.count = count(db, 'SELECT COUNT(*) n FROM delivery_log WHERE date=?', date);
    rawFeedback.blankRows = count(db, `SELECT COUNT(*) n FROM delivery_log WHERE date=? AND ${blank}`, date);
    const rows = db.prepare(`SELECT id, customer_id, date, source, flowers, consumables, delivered_by, feedback, cash_collected,
      CASE WHEN ${blank} THEN 0 ELSE 1 END has_details FROM delivery_log WHERE date=? ORDER BY customer_id,source,id LIMIT ?`)
      .all(date, DETAIL_LIMIT) as Array<{ id: number; customer_id: string; date: string; source: string; flowers: string; consumables: string; delivered_by: string; feedback: string; cash_collected: number; has_details: number }>;
    rawFeedback.rows = rows.map(row => ({
      // Import replaces numeric row IDs; this key follows the unique source record across reimports.
      ref: `delivery_log:${createHash('sha256').update(JSON.stringify([row.customer_id, row.date, row.source])).digest('hex')}`,
      rowId: row.id, customerId: clip(row.customer_id), date: row.date, source: clip(row.source), flowers: clip(row.flowers),
      consumables: clip(row.consumables), deliveredBy: clip(row.delivered_by), feedback: clip(row.feedback), cashReported: row.cash_collected,
      hasRecordedDetails: row.has_details === 1, interpretation: 'raw_import_not_completion_proof'
    }));
    rawFeedback.omitted = rawFeedback.count - rawFeedback.rows.length;
    if (rawFeedback.count === 0) warnings.push(`No raw feedback rows are stored for ${date}; completed delivery count is unknown.`);
    if (rawFeedback.blankRows) warnings.push(`${rawFeedback.blankRows} feedback rows for ${date} contain no recorded outcome details.`);
  } else warnings.push('Detailed feedback table is unavailable or incompatible; completed delivery count is unknown.');

  const preparation: DeliveryEvidence['preparation'] = { pendingForDate: null, savedVersions: null, latestVersion: null };
  if (supports(db, 'delivery_proposals', ['status', 'effective_date'])) {
    preparation.pendingForDate = count(db, "SELECT COUNT(*) n FROM delivery_proposals WHERE status='PENDING' AND effective_date<=?", date);
  }
  if (freshness.preparation.versionsAvailable) {
    preparation.savedVersions = count(db, 'SELECT COUNT(*) n FROM sheet_versions WHERE date=?', date);
    const row = db.prepare('SELECT id,version,created_at FROM sheet_versions WHERE date=? ORDER BY version DESC,id DESC LIMIT 1')
      .get(date) as { id: number; version: number; created_at: string } | undefined;
    if (row) preparation.latestVersion = { ref: `sheet_versions:${row.id}`, version: row.version, createdAt: clip(row.created_at) };
  }
  if (preparation.savedVersions === null) warnings.push('Saved sheet versions are unavailable; final-sheet comparison is not established.');
  else if (preparation.savedVersions === 0) warnings.push(`No saved sheet version exists for ${date}; final-sheet comparison is not established.`);
  for (const [label, page] of [['schedule', schedules], ['one-time order', oneTimeOrders], ['raw feedback', rawFeedback]] as const) {
    if (page.omitted) warnings.push(`${page.omitted} ${label} detail rows omitted; aggregate counts cover all rows. Text fields are limited to ${TEXT_LIMIT} characters.`);
  }
  return { date, asOf, schedules, oneTimeOrders, rawFeedback, preparation, freshness, warnings };
}
