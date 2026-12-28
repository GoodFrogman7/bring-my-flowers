/**
 * Replays the bot night by night from a Master import and scores each sheet it
 * would have produced against the team's real sheet for that date. This is the
 * measurement behind the 95% gate (GROUP_SHEETS_PAUSED): it shows how accurate
 * the bot is N days after its last Master sync, and why each row differs.
 * Read-only on the Master; writes a scratch database in <out-dir>.
 *
 *   npx ts-node scripts/replay-accuracy.ts <Master.xlsx> <as-of YYYY-MM-DD> <out-dir> <team-sheet-dir> [...]
 *
 * as-of is the day after the Master was saved. Team sheets are the emailed
 * "<date> Del Sheet.xlsx" files (or YYYY-MM-DD.xlsx); a "Corrected" sheet wins.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { openDb } from '../src/business/db';
import { importMaster } from '../src/business/importMaster';
import { dueRows } from '../src/business/delSheet';
import { autoRenewDueSubscriptions } from '../src/business/renewal';
import { addDays, daysBetween } from '../src/business/dates';
import { rowSimilarity } from '../src/business/chatEvidence';

const [masterPath, asOf, outDir, ...sheetDirs] = process.argv.slice(2);
if (!masterPath || !/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? '') || !outDir || sheetDirs.length === 0) {
  console.error('Usage: npx ts-node scripts/replay-accuracy.ts <Master.xlsx> <as-of YYYY-MM-DD> <out-dir> <team-sheet-dir> [...]');
  process.exit(1);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function dateFromName(file: string): string | null {
  const iso = file.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const m = file.match(/(\d{1,2})(?:st|nd|rd|th)?\s*([A-Za-z]{3,9})\s*-?\s*'?(\d{2,4})/i);
  const month = m ? MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1 : 0;
  if (!m || month === 0) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${year}-${String(month).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
}

function normId(value: unknown): string {
  const s = String(value ?? '').trim().replace(/\s+/g, '');
  return /^\d+(\.0+)?$/.test(s) ? String(Number(s)) : s.toUpperCase();
}

/** Customer IDs on a team sheet: the tab whose header row has an ID column. */
function teamIds(file: string): Set<string> {
  const workbook = XLSX.readFile(file);
  for (const name of workbook.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, defval: '' });
    const idCol = ((grid[0] ?? []) as unknown[]).findIndex(h => String(h).trim().toLowerCase() === 'id');
    if (idCol < 0) continue;
    return new Set(grid.slice(1).map(row => normId((row as unknown[])[idCol])).filter(id => /\d/.test(id)));
  }
  return new Set();
}

const team = new Map<string, { file: string; ids: Set<string> }>();
for (const dir of sheetDirs) {
  for (const file of fs.readdirSync(dir).sort()) {
    const date = /\.xlsx$/i.test(file) ? dateFromName(file) : null;
    if (!date || date < asOf || (team.has(date) && !/correct/i.test(file))) continue;
    team.set(date, { file, ids: teamIds(path.join(dir, file)) });
  }
}
const dates = [...team.keys()].sort();
if (dates.length === 0) {
  console.error(`No team sheets dated on or after ${asOf} in ${sheetDirs.join(', ')}`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const dbPath = path.join(outDir, 'replay.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
const db = openDb(dbPath);
importMaster(db, masterPath, { asOf });

const oneTime = db.prepare(`SELECT 1 FROM one_time_orders WHERE upper(id) = ?`);
const customer = db.prepare(`SELECT 1 FROM customers WHERE upper(id) = ?`);
const status = db.prepare(`SELECT status FROM subscriptions WHERE customer_id = ? ORDER BY status = 'CLOSED', id DESC LIMIT 1`);
const near = db.prepare(`
  SELECT 1 FROM deliveries d JOIN cycles cy ON cy.id = d.cycle_id JOIN subscriptions s ON s.id = cy.subscription_id
  WHERE upper(s.customer_id) = ? AND COALESCE(NULLIF(d.changed_date, ''), d.planned_date) BETWEEN ? AND ? LIMIT 1`);
const autoCycle = db.prepare(`
  SELECT 1 FROM deliveries d JOIN cycles cy ON cy.id = d.cycle_id JOIN subscriptions s ON s.id = cy.subscription_id
  WHERE upper(s.customer_id) = ? AND COALESCE(NULLIF(d.changed_date, ''), d.planned_date) = ?
    AND cy.remarks = 'Auto-created on renewal' LIMIT 1`);

/** Why the team delivered a row the bot did not list. */
function teamOnlyReason(id: string, date: string): string {
  if (!customer.get(id)) return oneTime.get(id) ? 'bouquet on another date' : 'customer or bouquet newer than the Master';
  const sub = status.get(id) as { status: string } | undefined;
  if (sub && sub.status !== 'ACTIVE') return `on ${sub.status} in the bot (resumed since)`;
  return near.get(id, addDays(date, -3), addDays(date, 3)) ? 'bot has it on a nearby day' : 'bot has no delivery that week';
}

/** Why the bot listed a row the team did not deliver. */
function botOnlyReason(id: string, date: string): string {
  const nearby = dates.some(d => d !== date && Math.abs(daysBetween(date, d)) <= 3 && team.get(d)!.ids.has(id));
  if (nearby) return 'team delivered on a nearby day';
  if (!customer.get(id)) return 'bouquet the team did not send that day';
  return autoCycle.get(id, date) ? 'auto-renewed cycle the team did not continue' : 'hold or skip the bot never heard about';
}

const reasons = new Map<string, number>();
const perDate: Array<{ date: string; daysSinceMaster: number; team: number; bot: number; both: number; similarity: number }> = [];
const details: Array<{ date: string; side: string; id: string; reason: string }> = [];
for (let date = asOf; date <= dates[dates.length - 1]; date = addDays(date, 1)) {
  // The nightly job renews as of the evening before, then writes this date's sheet.
  autoRenewDueSubscriptions(db, addDays(date, -1));
  const sheet = team.get(date);
  if (!sheet) continue;
  const bot = new Set(dueRows(db, date).map(row => normId(row.id)));
  const both = [...sheet.ids].filter(id => bot.has(id)).length;
  perDate.push({
    date, daysSinceMaster: daysBetween(asOf, date) + 1, team: sheet.ids.size, bot: bot.size, both,
    similarity: rowSimilarity(sheet.ids.size, bot.size, both)
  });
  for (const id of sheet.ids) if (!bot.has(id)) details.push({ date, side: 'team-only', id, reason: teamOnlyReason(id, date) });
  for (const id of bot) if (!sheet.ids.has(id)) details.push({ date, side: 'bot-only', id, reason: botOnlyReason(id, date) });
}
for (const d of details) reasons.set(`${d.side}: ${d.reason}`, (reasons.get(`${d.side}: ${d.reason}`) ?? 0) + 1);
db.close();

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const total = perDate.reduce((s, r) => ({ team: s.team + r.team, bot: s.bot + r.bot, both: s.both + r.both }), { team: 0, bot: 0, both: 0 });
console.log('date        day  team  bot  both  similarity');
for (const r of perDate) {
  console.log(`${r.date}  ${String(r.daysSinceMaster).padStart(3)}  ${String(r.team).padStart(4)} ${String(r.bot).padStart(4)} ${String(r.both).padStart(5)}  ${pct(r.similarity)}`);
}
console.log(`\nAll dates: ${pct(rowSimilarity(total.team, total.bot, total.both))} (${total.both} rows on both, ${total.team} team, ${total.bot} bot)`);
for (const horizon of [3, 7, 14]) {
  const within = perDate.filter(r => r.daysSinceMaster <= horizon);
  const t = within.reduce((s, r) => ({ team: s.team + r.team, bot: s.bot + r.bot, both: s.both + r.both }), { team: 0, bot: 0, both: 0 });
  if (within.length) console.log(`Within ${horizon} days of the Master: ${pct(rowSimilarity(t.team, t.bot, t.both))} over ${within.length} sheets`);
}
console.log('\nMismatched rows by reason:');
for (const [reason, n] of [...reasons.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${reason}`);

fs.writeFileSync(path.join(outDir, 'replay.json'), JSON.stringify({ masterPath, asOf, perDate, details }, null, 1));
console.log(`\nDetails: ${path.join(outDir, 'replay.json')}`);
