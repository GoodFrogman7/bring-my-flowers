import * as XLSX from 'xlsx';
import { BusinessDb } from './db';
import {
  serialToDate,
  normalizePhones,
  classifyActiveValue,
  mapPaymentStatus,
  frequencyFromRevenue,
  parseRestrictions,
  isOneTimeId,
  normalizeCustomerId
} from './parse';
import { addDays, todayIST, weekdayLabel, weekdayOf, weekdaysMentioned } from './dates';
import logger from '../utils/logger';

/**
 * Imports the owner's Master workbook (MASTER tab) into the datastore. This is a
 * migration tool, not a sync: every run wipes and reloads. Unparseable rows go
 * into the report instead of throwing.
 *
 * Master facts (docs/BUSINESS.md):
 *  - One row = one customer-CYCLE. Renewals append rows; 'Active 1' marks the
 *    current cycle and 'Renewed' rows are history.
 *  - Weekly cycles: 4 date-pairs (planned + changed/rescheduled).
 *  - Biweekly cycles: the same pairs hold TWO deliveries each (the week's
 *    first and second visit), 8 deliveries total.
 *  - 'Bouquet' rows are one-time orders with their own B-prefix ID scheme.
 */

// MASTER tab column indexes (0-based), from the real Apr-2026 workbook.
const COL = {
  ACTIVE: 0,
  DATE: 1,
  ID: 6,
  NAME: 7,
  EMAIL: 8,
  PHONE: 9,
  ADDRESS: 10,
  ZONE: 11,
  DAY: 13,
  TIME_SLOT: 14,
  PACK: 15,
  REVENUE: 16,
  TYPE: 17,
  PAYMENT_TYPE: 18,
  PAYMENT_STATUS: 19,
  COLLECT: 20,
  CYCLES_PENDING: 21,
  PAYMENT_DATE: 23,
  REMARKS: 25,
  FLOWER_RESTRICTION: 26,
  EXTRA_INSTRUCTION: 27,
  DELIVERY_DATES_START: 32 // 4 pairs: (1st del, 1st chngd), … (4th del, 4th chngd)
} as const;

const DATE_PAIRS = 4;

export interface ImportReport {
  totalRows: number;
  subscriptionRows: number;
  oneTimeOrders: number;
  skippedRows: number;
  customers: number;
  subscriptions: number;
  cycles: number;
  deliveries: number;
  warnings: string[];
}

interface MasterRow {
  /** 1-based sheet row, header included, for warnings. */
  rowNumber: number;
  cells: unknown[];
}

function cell(row: MasterRow, col: number): unknown {
  return row.cells[col];
}

function text(row: MasterRow, col: number): string {
  return String(row.cells[col] ?? '').trim();
}

function num(row: MasterRow, col: number): number {
  const n = Number(row.cells[col]);
  return Number.isFinite(n) ? n : 0;
}

/** The (planned, changed) date pair at index `pair` as YYYY-MM-DD, or '' when blank. */
function datePair(row: MasterRow, pair: number): [string, string] {
  const start = COL.DELIVERY_DATES_START + pair * 2;
  return [serialToDate(cell(row, start)), serialToDate(cell(row, start + 1))];
}

/**
 * A biweekly customer's other visit weekday. The Master has no column for it.
 * Each date pair holds a week's two visits in either order, and the Day cell
 * names one of them, so the answer is the visit weekday that isn't the Day
 * cell's. If the Day cell matches neither (it went stale), use the first pair's
 * second visit; with no dates, the other weekday named in the Day cell
 * ("Thursday n Sunday").
 */
function secondWeekday(row: MasterRow): string {
  const mentioned = weekdaysMentioned(text(row, COL.DAY));
  const primary = mentioned[0] ?? -1;
  const counts = new Map<number, number>();
  let pairSecond: number | undefined;
  for (let pair = 0; pair < DATE_PAIRS; pair++) {
    const [first, second] = datePair(row, pair);
    if (pairSecond === undefined && first && second && second !== first) pairSecond = weekdayOf(second);
    for (const date of [first, second]) {
      if (date) counts.set(weekdayOf(date), (counts.get(weekdayOf(date)) ?? 0) + 1);
    }
  }
  const fromDates = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([weekday]) => weekday);
  const other = counts.has(primary)
    ? fromDates.find(weekday => weekday !== primary)
    : pairSecond ?? mentioned.find(weekday => weekday !== primary);
  return other === undefined ? '' : weekdayLabel(other);
}

export function importMaster(db: BusinessDb, workbookPath: string, options: { asOf?: string } = {}): ImportReport {
  const asOf = options.asOf ?? todayIST();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || serialToDate(asOf) !== asOf) throw new Error('Invalid Master cutoff');
  const workbook = XLSX.readFile(workbookPath, { sheets: ['MASTER'] });
  const sheet = workbook.Sheets['MASTER'];
  if (!sheet) throw new Error(`No MASTER tab in ${workbookPath}`);

  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  const rows: MasterRow[] = grid.slice(1).map((cells, i) => ({ rowNumber: i + 2, cells }));

  const report: ImportReport = {
    totalRows: rows.length,
    subscriptionRows: 0,
    oneTimeOrders: 0,
    skippedRows: 0,
    customers: 0,
    subscriptions: 0,
    cycles: 0,
    deliveries: 0,
    warnings: []
  };
  // Capped so one bad sheet can't flood the report.
  const warn = (msg: string) => {
    if (report.warnings.length < 200) report.warnings.push(msg);
  };

  const byCustomer = new Map<string, MasterRow[]>();
  const oneTimeRows: MasterRow[] = [];

  for (const row of rows) {
    const activeInfo = classifyActiveValue(cell(row, COL.ACTIVE));
    const rawId = normalizeCustomerId(cell(row, COL.ID));

    if (activeInfo.kind === 'ONE_TIME' || (rawId && isOneTimeId(rawId))) {
      oneTimeRows.push(row);
      continue;
    }
    if (!rawId) {
      // A SKIP-status row without an ID is junk and dropped quietly.
      report.skippedRows++;
      if (activeInfo.kind !== 'SKIP') {
        warn(`row ${row.rowNumber}: subscription row without usable ID (name="${text(row, COL.NAME)}")`);
      }
      continue;
    }

    const group = byCustomer.get(rawId) ?? [];
    group.push(row);
    byCustomer.set(rawId, group);
    report.subscriptionRows++;
  }

  const insertCustomer = db.prepare(`
    INSERT OR REPLACE INTO customers (id, name, phones, email, address, zone, remarks, extra_instruction)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertSubscription = db.prepare(`
    INSERT INTO subscriptions (customer_id, package_name, pack_amount, frequency, day, day2, time_slot, status, is_corporate, is_gift)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertRestriction = db.prepare(`INSERT OR IGNORE INTO restrictions (customer_id, flower) VALUES (?, ?)`);
  const insertCycle = db.prepare(`
    INSERT INTO cycles (subscription_id, renewal_date, deliveries_planned, pack_amount, per_delivery_revenue,
                        payment_status, payment_mode, payment_date, collect, remarks, source_row)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertDelivery = db.prepare(`
    INSERT INTO deliveries (cycle_id, one_time_order_id, seq, planned_date, changed_date, status)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const insertOneTime = db.prepare(`
    INSERT INTO one_time_orders (id, customer_name, phone, address, zone, date, delivery_date, time_slot, amount, description, payment_status, remarks)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const orderCounts = new Map<string, number>();
  for (const row of oneTimeRows) {
    const key = normalizeCustomerId(cell(row, COL.ID));
    orderCounts.set(key, (orderCounts.get(key) ?? 0) + 1);
  }
  const insertReview = db.prepare('INSERT OR IGNORE INTO master_review(source_row,plan_date,reason) VALUES(?,?,?)');
  function review(row: MasterRow, days: string[], reason: string) {
    const targets = days.filter(Boolean);
    for (const date of new Set(targets.length ? targets : [''])) {
      insertReview.run(row.rowNumber, date, reason);
    }
    warn(`Master row ${row.rowNumber}: ${reason}`);
  }

  const run = db.transaction(() => {
    // This importer rebuilds identities and schedules. Reviewed changes refer
    // to those exact records, so a later baseline must be reconciled separately.
    const protectedTables = ['assisted_operations','delivery_proposals','group_corrections','sheet_versions'];
    if (protectedTables.some(table => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)
        && db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get())) {
      throw new Error('Master replacement is blocked because reviewed operations exist or preparation decisions, audit history or saved finals must be preserved. Import into a separate candidate database and reconcile its baseline before adopting it.');
    }
    // Children before parents, for the foreign keys.
    for (const table of ['master_review', 'deliveries', 'cycles', 'restrictions', 'subscriptions', 'one_time_orders', 'customers']) {
      db.prepare(`DELETE FROM ${table}`).run();
    }

    for (const [customerId, group] of byCustomer) {
      // The newest row (by renewal date, then sheet order) supplies the current customer and subscription.
      const sorted = [...group].sort((a, b) =>
        serialToDate(cell(a, COL.DATE)).localeCompare(serialToDate(cell(b, COL.DATE))) || a.rowNumber - b.rowNumber
      );
      const latest = sorted[sorted.length - 1];
      // A closed subscription is an explicit state, not a historical renewal.
      // Respect renewal chronology even if someone reorders the source rows.
      const current = [...sorted].reverse().map(row=>classifyActiveValue(cell(row,COL.ACTIVE))).find(s=>s.isCurrent);

      insertCustomer.run(
        customerId,
        text(latest, COL.NAME),
        normalizePhones(cell(latest, COL.PHONE)),
        text(latest, COL.EMAIL),
        text(latest, COL.ADDRESS),
        text(latest, COL.ZONE),
        text(latest, COL.REMARKS),
        text(latest, COL.EXTRA_INSTRUCTION)
      );
      report.customers++;

      for (const flower of parseRestrictions(cell(latest, COL.FLOWER_RESTRICTION))) {
        insertRestriction.run(customerId, flower);
      }

      const { frequency } = frequencyFromRevenue(cell(latest, COL.PACK), cell(latest, COL.REVENUE));
      const packageName = text(latest, COL.TYPE);
      const isCorporate = text(latest, COL.ACTIVE).toLowerCase() === 'corporate' || /corporate/i.test(packageName);
      // Gift subscriptions carry G- IDs.
      const isGift = customerId.startsWith('G');
      const subscriptionId = insertSubscription.run(
        customerId,
        packageName,
        num(latest, COL.PACK),
        frequency,
        text(latest, COL.DAY),
        frequency === 'BIWEEKLY' ? secondWeekday(latest) : '',
        text(latest, COL.TIME_SLOT),
        current?.status ?? 'ACTIVE',
        isCorporate ? 1 : 0,
        isGift ? 1 : 0
      ).lastInsertRowid as number;
      report.subscriptions++;

      for (const row of sorted) {
        const { frequency: rowFrequency, deliveriesPerCycle } = frequencyFromRevenue(cell(row, COL.PACK), cell(row, COL.REVENUE));
        const cycleId = insertCycle.run(
          subscriptionId,
          serialToDate(cell(row, COL.DATE)),
          deliveriesPerCycle,
          num(row, COL.PACK),
          num(row, COL.REVENUE),
          mapPaymentStatus(cell(row, COL.PAYMENT_STATUS)),
          text(row, COL.PAYMENT_TYPE),
          serialToDate(cell(row, COL.PAYMENT_DATE)),
          num(row, COL.COLLECT),
          text(row, COL.REMARKS),
          row.rowNumber
        ).lastInsertRowid as number;
        report.cycles++;

        // Weekly: each pair is (planned, changed). Biweekly: each date is its own
        // delivery, the week's first and second visit.
        let seq = 1;
        for (let pair = 0; pair < DATE_PAIRS; pair++) {
          const [first, second] = datePair(row, pair);
          if (rowFrequency === 'BIWEEKLY') {
            for (const date of [first, second]) {
              if (!date) continue;
              insertDelivery.run(cycleId, null, seq++, date, '', date < asOf ? 'DELIVERED' : 'PLANNED');
              report.deliveries++;
            }
          } else if (first || second) {
            const effective = second || first;
            insertDelivery.run(cycleId, null, seq++, first || second, first && second ? second : '', effective < asOf ? 'DELIVERED' : 'PLANNED');
            report.deliveries++;
          }
        }
      }
    }

    for (const row of oneTimeRows) {
      const rawId = normalizeCustomerId(cell(row, COL.ID));
      const orderDate = serialToDate(cell(row, COL.DATE));
      // The Master's Date on a bouquet row is when it was ordered. The flowers
      // usually go out the next day (91 of 100 rows in the owner's real sheets),
      // unless a delivery date is filled in.
      const [scheduledDate, scheduledAlt] = datePair(row, 0);
      const deliveryDate = scheduledDate || scheduledAlt || (orderDate ? addDays(orderDate, 1) : '');
      // Do not let INSERT OR REPLACE silently turn two purchases into one.
      // Without a distinct ID, do not assign either customer's address to the other.
      const invalidDateCell = [COL.DELIVERY_DATES_START, COL.DELIVERY_DATES_START + 1]
        .some(col => text(row, col) && !serialToDate(cell(row, col)));
      const days = [deliveryDate, scheduledAlt];
      let reason = '';
      if (!rawId) reason = 'Missing or invalid one-time order ID';
      else if (orderCounts.get(rawId)! > 1) reason = 'Repeated one-time order ID. Confirm separate IDs in the Master';
      else if (invalidDateCell || !deliveryDate) reason = 'Missing or invalid order date';
      else if (scheduledDate && scheduledAlt && scheduledDate !== scheduledAlt) reason = 'Conflicting delivery dates';
      else if (deliveryDate < orderDate) reason = 'Delivery precedes booking';
      if (reason) {
        review(row, days, reason);
        report.skippedRows++;
        continue;
      }
      if (!scheduledDate && !scheduledAlt) {
        review(row, [orderDate, deliveryDate], 'Next-day delivery inferred from booking. Supply an explicit date');
      }
      insertOneTime.run(
        rawId,
        text(row, COL.NAME),
        normalizePhones(cell(row, COL.PHONE)),
        text(row, COL.ADDRESS),
        text(row, COL.ZONE),
        orderDate,
        deliveryDate,
        text(row, COL.TIME_SLOT),
        num(row, COL.PACK),
        text(row, COL.TYPE),
        mapPaymentStatus(cell(row, COL.PAYMENT_STATUS)),
        text(row, COL.REMARKS)
      );
      report.oneTimeOrders++;
    }
  });

  run();
  logger.info({
    customers: report.customers,
    cycles: report.cycles,
    deliveries: report.deliveries,
    oneTime: report.oneTimeOrders,
    skipped: report.skippedRows
  }, 'Master import complete');
  return report;
}
