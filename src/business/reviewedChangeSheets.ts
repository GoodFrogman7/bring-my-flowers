import * as XLSX from 'xlsx';
import { BusinessDb } from './db';

/** Human-readable companions to the immutable plan. The ledger in the database
 * retains full before/after/source evidence; these tabs identify approved changes. */
export function appendReviewedChangeSheets(db: BusinessDb, workbook: XLSX.WorkBook): void {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assisted_operations'").get()) return;
  const operations = db.prepare('SELECT * FROM assisted_operations ORDER BY id').all() as Record<string, unknown>[];
  if (!operations.length) return;
  const changes: unknown[][] = [
    ['Reviewed changes at export time — includes future changes; not delivery or payment proof'],
    ['Operation ID','Kind','Target ID','Source reference','Reviewer','Decision reason','Applied at','Approved inputs'],
    ...operations.map(row => [row.id,row.kind,row.target_id,row.source_ref,row.reviewer,row.reason,row.created_at,row.payload_json])
  ];
  append(workbook,'Reviewed changes',changes,[14,20,24,42,24,65,28,90]);

  const holds = db.prepare(`SELECT h.*,c.id customer_id,c.name customer_name FROM assisted_date_holds h
    JOIN subscriptions s ON s.id=h.subscription_id JOIN customers c ON c.id=s.customer_id ORDER BY h.id`).all() as any[];
  if (holds.length) append(workbook,'Dated holds',[
    ['Inclusive intervals only. Global holds still apply. No automatic renewal, extension, credit or catch-up.'],
    ['Hold ID','Subscription ID','Customer ID','Customer','Start (inclusive)','End (inclusive)','State','Approval operation','Revocation operation','Revoked from (inclusive)'],
    ...holds.map(row=>[row.id,row.subscription_id,row.customer_id,row.customer_name,row.start_date,row.end_date,
      row.revoked_by_operation_id == null?'NOT REVOKED':'REVOKED',row.operation_id,row.revoked_by_operation_id ?? '',row.revoked_effective_date ?? ''])
  ],[12,18,18,30,22,22,20,22,24,26]);

  const cancellations = db.prepare(`SELECT x.*,o.customer_name,o.payment_status,o.amount
    FROM assisted_order_cancellations x JOIN one_time_orders o ON o.id=x.order_id ORDER BY x.order_id`).all() as any[];
  if (cancellations.length) append(workbook,'Dispatch cancellations',[
    ['Dispatch cancelled. Original payment state retained; refunds and outstanding charges need separate evidence.'],
    ['Order ID','Customer','Original price','Payment state (unchanged)','Approval operation'],
    ...cancellations.map(row=>[row.order_id,row.customer_name,row.amount,row.payment_status,row.operation_id])
  ],[28,32,20,30,24]);
}

function append(workbook: XLSX.WorkBook, name: string, rows: unknown[][], widths: number[]): void {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = widths.map(wch=>({wch}));
  if (workbook.Sheets[name]) workbook.Sheets[name] = sheet;
  else XLSX.utils.book_append_sheet(workbook,sheet,name);
}
