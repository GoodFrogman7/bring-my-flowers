/**
 * Backfill delivery_log from the owner's daily "<date> Del Sheet" archive
 * (one YYYY-MM-DD.xlsx per delivery date).
 *
 * Each file holds one delivery date, but its tab name is not the dd-mm-yy form
 * importFeedback() expects. The data tab is copied into a temp workbook under
 * the expected name and passed through the unmodified importFeedback(). Source
 * files are never changed. Safe to re-run: delivery_log is UNIQUE(customer_id,
 * date, source).
 *
 *   npx ts-node scripts/backfill-delivery-log-from-emails.ts <dir-of-YYYY-MM-DD.xlsx> [db-path]
 */
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as XLSX from 'xlsx';
import { openDb } from '../src/business/db';
import { importFeedback } from '../src/business/importFeedback';

const [sourceDir, dbPath = './data/business.db'] = process.argv.slice(2);
if (!sourceDir) {
  console.error('Usage: npx ts-node scripts/backfill-delivery-log-from-emails.ts <dir-of-YYYY-MM-DD.xlsx> [db-path]');
  process.exit(1);
}

/** "2026-07-16" -> "16-7-26" (tabNameToDate's expected dd-mm-yy shape). */
function toTabName(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${Number(day)}-${Number(month)}-${year.slice(2)}`;
}

const db = openDb(dbPath);
const files = fs.readdirSync(sourceDir).filter(f => /^\d{4}-\d{2}-\d{2}\.xlsx$/.test(f));
files.sort();

let totalRows = 0;
let totalTabs = 0;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmf-feedback-backfill-'));

for (const file of files) {
  const isoDate = file.replace('.xlsx', '');
  const srcPath = path.join(sourceDir, file);
  const workbook = XLSX.readFile(srcPath);
  // Sheet order varies between files, so pick the tab whose header row has an
  // "ID" column (the per-customer delivery rows), not just the first tab.
  const dataSheetName = workbook.SheetNames.find(name => {
    const firstRow = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, range: 0 })[0] as unknown[] | undefined;
    return firstRow?.some(cell => String(cell ?? '').trim().toLowerCase() === 'id');
  }) ?? workbook.SheetNames[0];

  const renamed = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(renamed, workbook.Sheets[dataSheetName], toTabName(isoDate));
  const tmpPath = path.join(tmpDir, file);
  XLSX.writeFile(renamed, tmpPath);

  const report = importFeedback(db, tmpPath);
  totalRows += report.rows;
  totalTabs += report.tabs;
  console.log(`${isoDate}: ${report.rows} rows imported (source tab "${dataSheetName}")`);
}

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(`\nDone: ${files.length} files, ${totalTabs} tabs, ${totalRows} delivery_log rows upserted.`);
