import * as XLSX from 'xlsx';
import { BusinessDb } from './db';
import { normalizeCustomerId } from './parse';
import logger from '../utils/logger';

/**
 * Imports a Feedback workbook (one tab per delivery date) into delivery_log: which
 * flowers each customer actually received, plus driver, feedback and cash
 * collected. This feeds the last-5-flowers no-repeat rule.
 *
 * Tab widths vary, so columns are found by header name, not position. Tab names
 * are dd-mm-yy and may carry spaces or single-digit parts ("01-06-26", " 07-6-26").
 */

export interface FeedbackImportReport {
  tabs: number;
  tabsSkipped: string[];
  rows: number;
  rowsWithoutId: number;
}

/** "01-06-26" / " 07-6-26" → "2026-06-01"; null when not a date tab. */
export function tabNameToDate(name: string): string | null {
  const match = name.trim().match(/^(\d{1,2})-(\d{1,2})-(\d{2,4})$/);
  if (!match) return null;
  const [, dd, mm, yy] = match;
  const month = Number(mm);
  const day = Number(dd);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const year = yy.length === 2 ? `20${yy}` : yy;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function findColumn(headers: string[], name: string): number {
  const target = name.toLowerCase();
  return headers.findIndex(header => header.trim().toLowerCase() === target);
}

/** The trimmed text at `col`, or '' when the column is missing. */
function textAt(cells: unknown[], col: number): string {
  return col >= 0 ? String(cells[col] ?? '').trim() : '';
}

/**
 * The flowers-sent string for one row, in the owner's own format ("Rajni ( 14 Inch ) 16     Grass").
 * Some tabs have a pre-combined "Flower 1 Stick … Consumables" column, used verbatim when
 * present since it is exactly what his Pre-Flowers lookups display. Otherwise the
 * flower/stick pairs are composed from the individual columns.
 */
export function combineFlowers(cells: unknown[], headers: string[]): string {
  for (let i = 0; i < headers.length; i++) {
    if (/^flower\s*1\s+stick/i.test(headers[i].trim())) {
      const combined = String(cells[i] ?? '').trim();
      if (combined) return combined;
    }
  }
  const parts: string[] = [];
  let consumables = '';
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i].trim();
    if (/^flower\s*\d+$/i.test(header)) {
      const flower = String(cells[i] ?? '').trim();
      if (!flower) continue;
      // The stick count sits in the next column.
      const stick = String(cells[i + 1] ?? '').trim();
      parts.push(stick ? `${flower} ${stick}` : flower);
    } else if (/^consumables$/i.test(header)) {
      consumables = String(cells[i] ?? '').trim();
    }
  }
  if (parts.length === 0) return '';
  return consumables ? `${parts.join(' ')}     ${consumables}` : parts.join(' ');
}

export function importFeedback(db: BusinessDb, workbookPath: string): FeedbackImportReport {
  const workbook = XLSX.readFile(workbookPath);
  const report: FeedbackImportReport = { tabs: 0, tabsSkipped: [], rows: 0, rowsWithoutId: 0 };
  const source = workbookPath.split(/[\\/]/).pop() ?? workbookPath;

  const insert = db.prepare(`
    INSERT OR REPLACE INTO delivery_log
      (customer_id, date, flowers, consumables, delivered_by, feedback, cash_collected, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

  // One transaction, so a failed import leaves delivery_log untouched.
  const run = db.transaction(() => {
    for (const tabName of workbook.SheetNames) {
      const date = tabNameToDate(tabName);
      const grid: unknown[][] = date
        ? XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[tabName], { header: 1, defval: '' })
        : [];
      if (!date || grid.length < 2) {
        report.tabsSkipped.push(tabName);
        continue;
      }
      const headers = grid[0].map(h => String(h ?? ''));
      const idCol = findColumn(headers, 'ID');
      const consumablesCol = findColumn(headers, 'Consumables');
      const deliveredByCol = findColumn(headers, 'Delivered By');
      const feedbackCol = findColumn(headers, 'Feedback');
      const paymentCol = findColumn(headers, 'Payment');
      report.tabs++;

      for (const cells of grid.slice(1)) {
        // Reviewed orders and replacements have their own IDs. Accept only
        // their exact generated format here, not as new Master subscribers.
        const rawId = textAt(cells,idCol);
        const customerId = /^R[VP]-[0-9A-F]{24}$/i.test(rawId) ? rawId.toUpperCase() : normalizeCustomerId(rawId);
        if (!customerId) {
          report.rowsWithoutId++;
          continue;
        }
        const cash = paymentCol >= 0 ? Number(cells[paymentCol]) : 0;
        insert.run(
          customerId,
          date,
          combineFlowers(cells, headers),
          textAt(cells, consumablesCol),
          textAt(cells, deliveredByCol),
          textAt(cells, feedbackCol),
          Number.isFinite(cash) ? cash : 0,
          `${source}#${tabName.trim()}`
        );
        report.rows++;
      }
    }
  });

  run();
  logger.info({ tabs: report.tabs, rows: report.rows, skippedTabs: report.tabsSkipped.length }, 'Feedback import complete');
  return report;
}
