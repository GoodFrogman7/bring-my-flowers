import * as fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { BusinessDb, restrictionsByCustomer } from './db';
import { displayPhones } from './parse';
import logger from '../utils/logger';
import { appendReviewedChangeSheets } from './reviewedChangeSheets';

/**
 * Exports the datastore as a Master-view workbook: one row per customer-cycle, in
 * the owner's column vocabulary, status words and biweekly date-pair encoding.
 * It is the pilot's verification artifact. After the bot applies a customer's
 * instruction, regenerating this file shows the change where the owner would look
 * for it in his own Master. The DB stays the source of truth.
 */

const HEADERS = [
  'Active', 'Date', 'ID', 'Name', 'Mail Id', 'Ph. Number', 'Address', 'Zone',
  'Day', 'Time Slot', 'Pack', 'Revenue', 'Type', 'Payment Type', 'Payment status',
  'Collect', 'Remarks', 'Flower Restriction', 'Extra Instruction',
  '1st del Date', '1st del Chngd date', '2nd Delivery', '2nd del Chngd Date',
  '3rd Delivery', '3rd del Chngd Date', '4th Delivery', '4th del Chngd Date'
] as const;

const PAYMENT_WORDS: Record<string, string> = {
  COMPLETED: 'Completed',
  PENDING: 'Pending',
  IN_PROCESS: 'In Process',
  COMPLIMENTARY: 'Complimentary',
  CANCELLED: 'Cancel'
};

const STATUS_WORDS: Record<string, string> = {
  ACTIVE: 'Active 1',
  HOLD: 'Hold',
  CLOSED: 'Closed'
};

interface DeliveryRow {
  planned_date: string;
  changed_date: string;
}

export function writeMasterView(db: BusinessDb, outPath: string): number {
  interface CycleRow {
    cycle_id: number; renewal_date: string; pack_amount: number; per_delivery_revenue: number;
    payment_status: string; payment_mode: string; collect: number;
    customer_id: string; name: string; email: string; phones: string; address: string;
    zone: string; remarks: string; extra_instruction: string;
    package_name: string; frequency: string; day: string; time_slot: string;
    sub_status: string; subscription_id: number;
  }
  const cycles = db.prepare(`
    SELECT cy.id AS cycle_id, cy.renewal_date, cy.pack_amount, cy.per_delivery_revenue,
           cy.payment_status, cy.payment_mode, cy.collect,
           c.id AS customer_id, c.name, c.email, c.phones, c.address, c.zone,
           c.remarks, c.extra_instruction,
           s.package_name, s.frequency, s.day, s.time_slot, s.status AS sub_status,
           s.id AS subscription_id
    FROM cycles cy
    JOIN subscriptions s ON cy.subscription_id = s.id
    JOIN customers c ON s.customer_id = c.id
    ORDER BY CAST(c.id AS INTEGER), c.id, cy.renewal_date, cy.id
  `).all() as CycleRow[];

  // Cycles come back in renewal order, so the last one per subscription is current.
  const latestCycle = new Map<number, number>();
  for (const cycle of cycles) {
    latestCycle.set(cycle.subscription_id, cycle.cycle_id);
  }

  const deliveriesByCycle = new Map<number, DeliveryRow[]>();
  for (const row of db.prepare(`
    SELECT cycle_id, planned_date, changed_date FROM deliveries ORDER BY cycle_id, seq, id
  `).all() as Array<DeliveryRow & { cycle_id: number }>) {
    const deliveries = deliveriesByCycle.get(row.cycle_id) ?? [];
    deliveries.push(row);
    deliveriesByCycle.set(row.cycle_id, deliveries);
  }

  const restrictions = restrictionsByCustomer(db);
  const grid: unknown[][] = [[...HEADERS]];

  for (const cycle of cycles) {
    const isCurrent = latestCycle.get(cycle.subscription_id) === cycle.cycle_id;
    const active = isCurrent ? (STATUS_WORDS[cycle.sub_status] ?? cycle.sub_status) : 'Renewed';

    // Four date-pair columns. Weekly: (planned, changed) per visit. Biweekly: one
    // delivery per cell, so each pair holds two deliveries, as in the Master.
    const deliveries = deliveriesByCycle.get(cycle.cycle_id) ?? [];
    const pairs = new Array<string>(8).fill('');
    if (cycle.frequency === 'BIWEEKLY') {
      deliveries.slice(0, 8).forEach((delivery, i) => {
        pairs[i] = delivery.changed_date || delivery.planned_date;
      });
    } else {
      deliveries.slice(0, 4).forEach((delivery, i) => {
        pairs[i * 2] = delivery.planned_date;
        pairs[i * 2 + 1] = delivery.changed_date;
      });
    }

    grid.push([
      active, cycle.renewal_date, cycle.customer_id, cycle.name, cycle.email,
      displayPhones(cycle.phones), cycle.address, cycle.zone,
      cycle.day, cycle.time_slot, cycle.pack_amount, cycle.per_delivery_revenue,
      cycle.package_name, cycle.payment_mode, PAYMENT_WORDS[cycle.payment_status] ?? cycle.payment_status,
      cycle.collect, cycle.remarks, restrictions.get(cycle.customer_id) ?? '', cycle.extra_instruction,
      ...pairs
    ]);
  }

  // One-time bouquets, the Master's 'Bouquet' rows.
  const bouquets = db.prepare(`
    SELECT id, date, customer_name, phone, address, zone, time_slot, amount, description, payment_status, remarks
    FROM one_time_orders ORDER BY date, id
  `).all() as Array<{
    id: string; date: string; customer_name: string; phone: string; address: string; zone: string;
    time_slot: string; amount: number; description: string; payment_status: string; remarks: string;
  }>;
  for (const order of bouquets) {
    grid.push([
      'Bouquet', order.date, order.id, order.customer_name, '', order.phone, order.address, order.zone,
      '', order.time_slot, order.amount, order.amount, order.description || 'Bouquet', '',
      PAYMENT_WORDS[order.payment_status] ?? order.payment_status, '', order.remarks,
      '', '', ...new Array<string>(8).fill('')
    ]);
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(grid), 'MASTER');
  appendReviewedChangeSheets(db,workbook);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  XLSX.writeFile(workbook, outPath);

  const rows = grid.length - 1;
  logger.info({ rows, outPath }, 'Master view exported');
  return rows;
}
