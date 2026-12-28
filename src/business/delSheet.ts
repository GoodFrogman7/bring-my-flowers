import { sheetWarnings } from './sheetWarnings';
import * as fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { BusinessDb, restrictionsByCustomer } from './db';
import { deliveryStatusString, displayPhones, PaymentStatus } from './parse';
import { assignFlowers, buildProcurement, loadRecipes, loadFlowers, AssignedItem, FlowerRow, PackRecipe } from './assignment';
import logger from '../utils/logger';
import { deliveryFollowUps } from './deliveryFollowUps';

/**
 * The daily delivery sheet in the owner's exact 30-column format, including the
 * five "Pre Flowers" columns: what the customer got on each of their last five
 * deliveries, from delivery_log. Flower/Stick pairs are filled where a pack
 * recipe applies. Anything else is left empty for the team to assign by hand.
 */

export const DEL_SHEET_HEADERS = [
  'ID', 'Name', 'Ph. Number', 'Address', 'Zone', 'Day', 'Time Slot', 'Pack', 'Revenue',
  ' Type', 'Remarks', 'Flower Restriction', 'Extra Instruction', 'Final Number of Delivery',
  'Pre Flowers 4', 'Pre Flowers 3', 'Pre Flowers 2', 'Pre Flowers 1', 'Pre Flowers ',
  'Flower 1', 'Stick', 'Flower 2', 'Stick', 'Flower 3', 'Stick',
  'Consumables', 'Delivered By', 'Priority', 'Feedback', 'Payment'
] as const;

export interface DelSheetRow {
  id: string;
  name: string;
  phones: string;
  address: string;
  zone: string;
  day: string;
  timeSlot: string;
  pack: number;
  revenue: number;
  packageName: string;
  remarks: string;
  restriction: string;
  extraInstruction: string;
  statusString: string;
  /** Oldest → newest, up to 5 entries. */
  preFlowers: string[];
  collect: number | '';
  /** Empty when the row needs manual assignment. */
  assigned: AssignedItem[];
  manualReason?: string;
}

export function dueRows(db: BusinessDb, date: string): DelSheetRow[] {
  return buildDueRows(db, date, loadRecipes(db), loadFlowers(db));
}

/** Daylist needs the same eligibility, holds and cancellations without replaying
 * completed visits or copying the contact/packing fields into a portable file. */
export function plannedRows(db: BusinessDb, date: string) {
  return buildDueRows(db,date,new Map(),[],true);
}

/**
 * Reconstruct old calendar entries from an imported Master in a scratch DB.
 * Past cells are tagged DELIVERED on import, which does not prove fulfilment.
 * A later HOLD or closure must not erase those cells from historical comparisons.
 * Never use this view for dispatch or to authorize a payment.
 */
export function importedHistory(db: BusinessDb, date: string, asOf: string): DelSheetRow[] {
  if (date >= asOf) throw new Error('History requires a date before the snapshot cutoff.');
  return buildDueRows(db, date, new Map(), [], false, true);
}

function buildDueRows(db: BusinessDb, date: string, recipes: Map<string, PackRecipe>, flowers: FlowerRow[], plannedOnly=false, historical=false): DelSheetRow[] {
  // Read-only owner lookups can use a pre-migration database. New review tables
  // are optional here; the comparator/assistant must never migrate that source.
  const tableExists = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const hasHolds = tableExists('assisted_date_holds');
  const hasReviewedOrders = tableExists('assisted_order_details');
  const hasCancellations = tableExists('assisted_order_cancellations');
  const holdRevocationDate = hasHolds && (db.prepare('PRAGMA table_info(assisted_date_holds)').all() as Array<{name:string}>).some(c => c.name === 'revoked_effective_date');
  interface SubDue {
    id: string; name: string; phones: string; address: string; zone: string;
    day: string; time_slot: string; pack_amount: number; per_delivery_revenue: number;
    package_name: string; remarks: string; extra_instruction: string;
    seq: number; payment_status: PaymentStatus; collect: number; subscription_id: number; automatic: number;
  }
  const subscriptionRows = db.prepare(`
    SELECT c.id, c.name, c.phones, c.address, c.zone,
           s.day, s.time_slot, cy.pack_amount, cy.per_delivery_revenue,
           s.package_name, c.remarks, c.extra_instruction,
           d.seq, cy.payment_status, cy.collect, s.id AS subscription_id,
           (cy.remarks='Auto-created on renewal') AS automatic
    FROM deliveries d
    JOIN cycles cy ON d.cycle_id = cy.id
    JOIN subscriptions s ON cy.subscription_id = s.id
    JOIN customers c ON s.customer_id = c.id
    WHERE ${historical ? "d.status = 'DELIVERED' AND cy.source_row IS NOT NULL" : "s.status = 'ACTIVE'"}
      AND ${plannedOnly ? "d.status = 'PLANNED'" : "d.status IN ('PLANNED', 'DELIVERED')"}
      AND COALESCE(NULLIF(d.changed_date, ''), d.planned_date) = ?
      ${hasHolds ? `AND (d.status='DELIVERED' OR NOT EXISTS (
        SELECT 1 FROM assisted_date_holds h WHERE h.subscription_id=s.id
          AND COALESCE(NULLIF(d.changed_date,''),d.planned_date) BETWEEN h.start_date AND h.end_date
          AND (h.revoked_by_operation_id IS NULL ${holdRevocationDate ? "OR h.revoked_effective_date='' OR COALESCE(NULLIF(d.changed_date,''),d.planned_date)<h.revoked_effective_date" : ''})
      ))` : ''}
    ORDER BY c.zone, s.time_slot, c.name
  `).all(date) as SubDue[];

  const restrictions = plannedOnly ? new Map<string,string>() : restrictionsByCustomer(db);
  const pendingCycles = new Map<number, number>();
  for (const row of db.prepare(`
    SELECT subscription_id, COUNT(*) AS n FROM cycles WHERE payment_status = 'PENDING' GROUP BY subscription_id
  `).all() as Array<{ subscription_id: number; n: number }>) {
    pendingCycles.set(row.subscription_id, row.n);
  }
  // Queried per customer: a batched version could reorder same-day log entries.
  const lastFive = db.prepare(`
    SELECT flowers FROM delivery_log
    WHERE customer_id = ? AND date < ? AND flowers != ''
    ORDER BY date DESC LIMIT 5`);

  const rows: DelSheetRow[] = subscriptionRows.map(sub => {
    const restriction = restrictions.get(sub.id) ?? '';
    const pending = pendingCycles.get(sub.subscription_id) ?? 0;
    const preFlowers = plannedOnly ? [] : (lastFive.all(sub.id, date) as Array<{ flowers: string }>).map(r => r.flowers).reverse();
    const assignment = assignFlowers({ packageName: sub.package_name, restrictions: restriction, preFlowers }, recipes, flowers);
    return {
      id: sub.id,
      name: sub.name,
      phones: sub.phones,
      address: sub.address,
      zone: sub.zone,
      day: sub.day,
      timeSlot: sub.time_slot,
      pack: sub.pack_amount,
      revenue: sub.per_delivery_revenue,
      packageName: sub.package_name,
      remarks: sub.remarks,
      restriction,
      extraInstruction: sub.extra_instruction,
      statusString: sub.automatic && sub.payment_status === 'PENDING'
        ? 'Renewal estimate only. Verify payment with owner before dispatch.'
        : deliveryStatusString(sub.seq, pending, sub.payment_status, sub.collect),
      preFlowers,
      collect: !sub.automatic && sub.payment_status === 'PENDING' && sub.collect > 0 ? sub.collect : '',
      assigned: assignment.items,
      manualReason: assignment.manualReason
    };
  });

  interface OneTimeDue {
    id: string; customer_name: string; phone: string; address: string; zone: string;
    time_slot: string; amount: number; description: string; remarks: string;
    payment_status: PaymentStatus;
    pickup_instructions: string;
    original_order_id: string | null;
    original_delivery_id: number | null;
  }
  const oneTimeRows = db.prepare(`
    SELECT o.id, o.customer_name, o.phone, o.address, o.zone, o.time_slot, o.amount, o.description, o.remarks, o.payment_status,
      ${hasReviewedOrders ? 'r.pickup_instructions,r.original_order_id,r.original_delivery_id' : "'' AS pickup_instructions,NULL AS original_order_id,NULL AS original_delivery_id"}
    FROM one_time_orders o
    ${hasReviewedOrders ? 'LEFT JOIN assisted_order_details r ON r.order_id=o.id' : ''}
    WHERE COALESCE(NULLIF(o.delivery_date, ''), o.date) = ?
      ${plannedOnly ? "AND o.payment_status <> 'CANCELLED' AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.one_time_order_id=o.id AND d.status<>'PLANNED')" : ''}
      -- Booked and delivered the same day: it goes out ad hoc, never via the
      -- legacy sheet. Dated staff instructions and reviewed orders remain visible.
      AND (o.delivery_date = '' OR o.delivery_date <> o.date OR o.id LIKE 'GU-%' ${hasReviewedOrders ? 'OR r.order_id IS NOT NULL' : ''})
      ${hasCancellations ? 'AND NOT EXISTS (SELECT 1 FROM assisted_order_cancellations x WHERE x.order_id=o.id)' : ''}
    ORDER BY o.zone, o.customer_name
  `).all(date) as OneTimeDue[];

  for (const order of oneTimeRows) {
    const collect = order.payment_status === 'PENDING' && order.amount > 0 ? order.amount : 0;
    rows.push({
      id: order.id,
      name: order.customer_name,
      phones: order.phone,
      address: order.address,
      zone: order.zone,
      day: '',
      timeSlot: order.time_slot,
      pack: order.amount,
      revenue: order.amount,
      packageName: order.description || 'Bouquet',
      remarks: order.remarks,
      restriction: '',
      extraInstruction: [order.original_order_id ? `Replacement for order ${order.original_order_id}` : '',
        order.original_delivery_id ? `Replacement for delivery ${order.original_delivery_id}` : '',
        order.pickup_instructions ? `Pickup: ${order.pickup_instructions}` : ''].filter(Boolean).join(' | '),
      statusString: deliveryStatusString(1, 0, order.payment_status, collect),
      preFlowers: [],
      collect: collect || '',
      // Bouquets are bespoke, so they are always assigned by hand.
      assigned: [],
      manualReason: 'one-time bouquet (bespoke)'
    });
  }

  // Older read-only snapshots have no preparation tables until explicitly migrated.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='delivery_notes'").get()) {
    const instructions = db.prepare('SELECT customer_id,note FROM delivery_notes WHERE date=? ORDER BY proposal_id')
      .all(date) as Array<{ customer_id: string; note: string }>;
    for (const row of rows) {
      const notes = instructions.filter(note => note.customer_id === row.id).map(note => note.note);
      row.extraInstruction = [row.extraInstruction, ...notes].filter(Boolean).join(' | ');
    }
  }
  return rows;
}

export interface DelSheetResult {
  rows: number;
  autoAssigned: number;
  manual: Array<{ id: string; name: string; reason: string }>;
}

export function writeDelSheet(db: BusinessDb, date: string, outPath: string): number {
  return writeDelSheetDetailed(db, date, outPath).rows;
}

export function writeDelSheetDetailed(db: BusinessDb, date: string, outPath: string): DelSheetResult {
  const { workbook, result } = deliveryWorkbook(db, date);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  XLSX.writeFile(workbook, outPath);
  logger.info({ date, rows: result.rows, autoAssigned: result.autoAssigned, manual: result.manual.length, outPath }, 'Delivery sheet generated');
  return result;
}

/** The same spreadsheet is used for export and isolated in-memory replays. */
export function deliveryWorkbook(db: BusinessDb, date: string): { workbook: XLSX.WorkBook; result: DelSheetResult } {
  const flowers = loadFlowers(db);
  const rows = buildDueRows(db, date, loadRecipes(db), flowers);

  const grid: unknown[][] = [[...DEL_SHEET_HEADERS]];
  const manual: DelSheetResult['manual'] = [];
  for (const row of rows) {
    if (row.assigned.length === 0 && row.manualReason) {
      manual.push({ id: row.id, name: row.name, reason: row.manualReason });
    }

    // Pre Flowers runs oldest (Pre Flowers 4) → newest (Pre Flowers).
    const recent = row.preFlowers.slice(-5);
    const pre = [...new Array<string>(5 - recent.length).fill(''), ...recent];

    // Flower/Stick pairs for the first three assigned flowers.
    const flowerCells = new Array<unknown>(6).fill('');
    row.assigned.slice(0, 3).forEach((item, i) => {
      flowerCells[i * 2] = item.flower;
      flowerCells[i * 2 + 1] = item.sticks;
    });

    grid.push([
      row.id, row.name, displayPhones(row.phones), row.address, row.zone,
      row.day, row.timeSlot, row.pack, row.revenue, row.packageName,
      row.remarks, row.restriction, row.extraInstruction, row.statusString,
      ...pre,
      ...flowerCells,
      '', '', '', '', row.collect
    ]);
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(grid), 'Sheet1');
  const blockers = sheetWarnings(db, date, rows);
  if (blockers.length || (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workflow_settings'").get() &&
      db.prepare("SELECT 1 FROM workflow_settings WHERE key='assisted_review' AND value='1'").get())) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['DRAFT — not finalized', date],
      ['Review outstanding instructions and finalize in Prepare sheet before dispatch.'],
      ...blockers.map(issue => ['Requires correction', issue])
    ]), 'Status');
  }

  // Procurement tab: the owner's Sheet2 "TO BUY" math over the auto-assigned rows.
  const procurement = buildProcurement(rows.map(row => row.assigned), flowers);
  const procurementGrid: unknown[][] = [
    ['Flower', 'Sticks needed', 'Bunches to buy (incl. wastage)', 'Est. cost ₹'],
    ...procurement.map(line => [line.flower, line.sticksNeeded, line.bunchesToBuy, line.estimatedCost]),
    [],
    ['TOTAL', '', '', procurement.reduce((sum, line) => sum + line.estimatedCost, 0)],
    [],
    ['Manual rows (assign by hand):'],
    ...manual.map(entry => [`#${entry.id}`, entry.name, entry.reason])
  ];
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(procurementGrid), 'Procurement');

  const followUps = deliveryFollowUps(db, date);
  const included = new Set(rows.map(row => row.id));
  const followUpGrid: unknown[][] = [
    ['Staff follow-ups for review', date],
    ['Messages from this and the preceding business date. Confirm applicability; earlier lists may be revised by later messages.'],
    ['HDTNP = hold: did not pay. Human confirmation is required before a hold. Collection requests do not confirm payment or completed delivery.'],
    ['Message ID', 'Sent (UTC)', 'Section', 'Customer ID', 'Customer', 'On this sheet', 'Instruction (verbatim)', 'Review'],
    ...followUps.map(entry => [entry.messageId, entry.receivedAt, entry.section, entry.customerId, entry.customerName,
      entry.customerId ? (included.has(entry.customerId) ? 'Yes' : 'No') : 'Unknown', entry.instruction, entry.matchStatus])
  ];
  const followUpSheet = XLSX.utils.aoa_to_sheet(followUpGrid);
  followUpSheet['!cols'] = [12, 26, 24, 14, 28, 18, 85, 42].map(wch => ({ wch }));
  XLSX.utils.book_append_sheet(workbook, followUpSheet, 'Staff follow-ups');

  return { workbook, result: { rows: rows.length, autoAssigned: rows.length - manual.length, manual } };
}
