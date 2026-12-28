import type { BusinessDb } from './db';
import type { DelSheetRow } from './delSheet';
import { addDays } from './dates';

/** Blocking issues are visible on the draft. Corrections belong at the source. */
export function sheetWarnings(db: BusinessDb, date: string, rows: Pick<DelSheetRow,'id'|'manualReason'|'statusString'>[]): string[] {
  const warnings = new Set<string>();
  const ids = new Set<string>();
  for (const row of rows) {
    const key = row.id.trim().toUpperCase();
    if (!key) warnings.add('Missing delivery ID. Check the source rows.');
    else if (ids.has(key)) warnings.add(`Repeated ID ${key}. Check for a second order or a schedule collision.`);
    if (row.statusString.startsWith('Renewal estimate')) {
      warnings.add(`ID ${key} has an unconfirmed renewal. Verify the current subscription and payment manually.`);
    }
    if (row.manualReason === 'owner must check the flower restriction') {
      warnings.add(`ID ${key} has an unclear flower restriction. Check the original wording before packing.`);
    }
    ids.add(key);
  }
  const has = (table:string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (has('master_review')) {
    const reviews = db.prepare("SELECT source_row, reason FROM master_review WHERE plan_date IN (?, '') ORDER BY source_row")
      .all(date) as Array<{source_row:number;reason:string}>;
    for (const row of reviews) warnings.add(`Master row ${row.source_row}: ${row.reason}.`);
  }
  const orders = db.prepare(`SELECT id FROM one_time_orders
    WHERE delivery_date = '' AND date IN (?,?) AND payment_status <> 'CANCELLED' ORDER BY id`)
    .all(date,addDays(date,-1)) as Array<{id:string}>;
  for (const order of orders) warnings.add(`Order ${order.id} has only a booking date. Confirm the delivery date.`);
  // Payment state alone cannot decide whether a delivery was cancelled.
  const finance = db.prepare(`SELECT id FROM one_time_orders
    WHERE COALESCE(NULLIF(delivery_date,''),date)=? AND payment_status='CANCELLED'`)
    .all(date) as Array<{id:string}>;
  for (const order of finance) {
    if (ids.has(order.id.toUpperCase())) warnings.add(`Order ${order.id} has a cancelled payment. Verify dispatch separately.`);
  }
  return [...warnings];
}
