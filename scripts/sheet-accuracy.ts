/**
 * Accuracy gate and chat evidence for the delivery sheet. Builds on the output
 * of compare-del-sheets.ts: for every row where the bot's sheet and the team's
 * sheet disagree, looks for what staff said about that customer in the Updates
 * group, and classifies the miss by the layer that dropped it. Read-only; point
 * it at a COPY of business.db.
 *
 *   npx ts-node scripts/compare-del-sheets.ts <db-copy> <compare-out>
 *   npx ts-node scripts/sheet-accuracy.ts <db-copy> <compare-out> [whatsapp-export.txt ...]
 *
 * The WhatsApp export ("Export chat" → Without media) is optional but needed
 * to see messages the bot never received (bot offline, chats before the bot).
 */
import * as fs from 'fs';
import * as path from 'path';
import { openDb } from '../src/business/db';
import {
  ChatMessage, CustomerRef, EvidenceCode, evidenceFor, loadStagedMessages, mergeChats,
  parseWhatsAppExport, rowSimilarity
} from '../src/business/chatEvidence';

const [dbPath, compareDir, ...exportFiles] = process.argv.slice(2);
if (!dbPath || !compareDir) {
  console.error('Usage: npx ts-node scripts/sheet-accuracy.ts <db-copy> <compare-out-dir> [whatsapp-export.txt ...]');
  process.exit(1);
}

const TARGET = 0.95;
const GATE_WINDOW = 14;

interface Miss { id: string; name: string; cause: { code: string; detail: string } }
interface Comparison { amitRows: number; botRows: number; common: number; amitOnly: Miss[]; botOnly: Miss[] }
interface DateResult { date: string; weekday: string; regen: Comparison; file: Comparison | null }

const details = JSON.parse(fs.readFileSync(path.join(compareDir, 'details.json'), 'utf8')) as { results: DateResult[] };
const results = [...details.results].sort((a, b) => a.date.localeCompare(b.date));
if (results.length === 0) {
  console.error('details.json has no dates; run compare-del-sheets.ts first.');
  process.exit(1);
}

const db = openDb(dbPath);
const exported = exportFiles.flatMap(file => parseWhatsAppExport(fs.readFileSync(file, 'utf8')));
const chats: ChatMessage[] = mergeChats(loadStagedMessages(db), exported);

const customerById = db.prepare(`SELECT id, name, phones FROM customers WHERE upper(id) = upper(?)`);
function customerRef(miss: Miss): CustomerRef {
  const row = customerById.get(miss.id) as { id: string; name: string; phones: string } | undefined;
  return row
    ? { id: row.id, name: row.name || miss.name, phones: row.phones.split('//').filter(Boolean) }
    : { id: miss.id, name: miss.name, phones: [] };
}

/** The sheet the bot actually emitted that night when we have it; otherwise today's regeneration. */
const measured = (result: DateResult) => result.file ?? result.regen;
const similarity = (c: Comparison) => rowSimilarity(c.amitRows, c.botRows, c.common);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);

type Side = 'team-only' | 'bot-only';
interface Finding { date: string; side: Side; id: string; name: string; symptom: string; evidence: EvidenceCode; messages: ChatMessage[] }
const findings: Finding[] = [];
for (const result of results) {
  const comparison = measured(result);
  const sides: Array<[Side, Miss[]]> = [['team-only', comparison.amitOnly], ['bot-only', comparison.botOnly]];
  for (const [side, misses] of sides) {
    for (const miss of misses) {
      const evidence = evidenceFor(chats, customerRef(miss), result.date);
      findings.push({
        date: result.date, side, id: miss.id, name: miss.name, symptom: miss.cause.code,
        evidence: evidence.code, messages: evidence.messages
      });
    }
  }
}

const LAYER: Record<EvidenceCode, string> = {
  APPLIED_TO_CUSTOMER: 'Bot logic: instruction applied but the schedule still disagrees',
  LOGGED_AS_NEW_ORDER: 'Bot logic: one-off order created; check its delivery date',
  APPLIED_ELSEWHERE: 'Name matching: applied to a different customer',
  IN_REVIEW_QUEUE: 'Human backlog: escalated, still in the Review queue',
  REVIEWED_NOT_APPLIED: 'Human backlog: marked reviewed, but the schedule was never changed',
  TREATED_AS_NOTE: 'Parser: message mentions the customer but was filed as a note',
  NOT_PROCESSED: 'Pipeline: staged, nightly job has not processed it',
  NOT_STAGED: 'Transport: in the WhatsApp export, never reached the bot',
  NO_CHAT: 'Process: nothing about this customer in the group (instruction lives elsewhere)'
};

const L: string[] = [];
L.push('# Delivery sheet accuracy and chat evidence', '');
L.push(`Generated ${new Date().toISOString()}. ${results.length} dates (${results[0].date} → ${results[results.length - 1].date}). ` +
  `Chats: ${chats.filter(c => c.staged).length} staged in the bot, ${chats.filter(c => !c.staged).length} more from ${exportFiles.length} export file(s).`, '');
L.push('Similarity per date = 2 × rows on both sheets ÷ (team rows + bot rows): 100% means the same customers on both sheets. ' +
  'It uses the sheet the bot actually emitted that night when one exists, else a regeneration from the DB copy.', '');

const recent = results.slice(-GATE_WINDOW);
const recentMean = mean(recent.map(r => similarity(measured(r))));
L.push(`## 95% gate: ${recentMean >= TARGET ? 'PASS' : 'NOT YET'}`, '');
L.push(`Mean similarity over the last ${recent.length} dates: **${pct(recentMean)}** (target ${pct(TARGET)}). All dates: ${pct(mean(results.map(r => similarity(measured(r)))))}.`,
  'While this is below target, GROUP_SHEETS_PAUSED stays true in src/business/delSheet.ts.', '');

L.push('## Per date', '', '| date | day | team rows | bot rows | both | team-only | bot-only | similarity | source |', '|---|---|---|---|---|---|---|---|---|');
for (const r of results) {
  const c = measured(r);
  L.push(`| ${r.date} | ${r.weekday.slice(0, 3)} | ${c.amitRows} | ${c.botRows} | ${c.common} | ${c.amitOnly.length} | ${c.botOnly.length} | ${pct(similarity(c))} | ${r.file ? 'emitted' : 'regen'} |`);
}
L.push('');

const tally = new Map<string, number>();
for (const f of findings) tally.set(`${f.evidence}|${f.side}`, (tally.get(`${f.evidence}|${f.side}`) ?? 0) + 1);
L.push('## Which layer dropped each mismatched row', '', '| layer | team-only rows | bot-only rows | total |', '|---|---|---|---|');
const codes = (Object.keys(LAYER) as EvidenceCode[])
  .map(code => ({ code, team: tally.get(`${code}|team-only`) ?? 0, bot: tally.get(`${code}|bot-only`) ?? 0 }))
  .sort((a, b) => (b.team + b.bot) - (a.team + a.bot));
for (const { code, team, bot } of codes) {
  if (team + bot > 0) L.push(`| ${LAYER[code]} (\`${code}\`) | ${team} | ${bot} | ${team + bot} |`);
}
L.push('', 'team-only = the team delivered, the bot did not list the customer. bot-only = the bot listed a customer the team did not deliver.', '');

const cross = new Map<string, Map<EvidenceCode, number>>();
for (const f of findings) {
  const key = `${f.side} · ${f.symptom}`;
  const row = cross.get(key) ?? new Map<EvidenceCode, number>();
  row.set(f.evidence, (row.get(f.evidence) ?? 0) + 1);
  cross.set(key, row);
}
L.push('## Symptom (from compare-del-sheets) × chat evidence', '', '| side · symptom | rows | breakdown |', '|---|---|---|');
for (const [key, row] of [...cross.entries()].sort((a, b) => sum(b[1]) - sum(a[1]))) {
  L.push(`| ${key} | ${sum(row)} | ${[...row.entries()].sort((a, b) => b[1] - a[1]).map(([code, n]) => `${code} ${n}`).join(', ')} |`);
}
L.push('');

const withChat = findings.filter(f => f.evidence !== 'NO_CHAT');
L.push(`## Examples with chat evidence (${withChat.length} rows; first 60)`, '');
for (const f of withChat.slice(0, 60)) {
  const quote = f.messages.slice(-2).map(m => `${m.date} ${who(m.sender)}: "${m.text.replace(/\s+/g, ' ').slice(0, 140)}"` +
    (m.staged ? ` → ${m.staged.classification ?? 'unprocessed'}${m.staged.actionTaken ? `, ${m.staged.actionTaken.slice(0, 60)}` : ''}` : ' → never staged')).join(' / ');
  L.push(`- ${f.date} ${f.side} #${f.id} ${f.name} [${f.symptom}] **${f.evidence}** — ${quote}`);
}
L.push('');

const repeat = new Map<string, { name: string; dates: string[]; evidence: Set<EvidenceCode> }>();
for (const f of findings) {
  const entry = repeat.get(f.id) ?? { name: f.name, dates: [], evidence: new Set<EvidenceCode>() };
  entry.dates.push(f.date);
  entry.evidence.add(f.evidence);
  repeat.set(f.id, entry);
}
L.push('## Customers mismatched on 3+ dates', '', '| ID | name | dates | evidence |', '|---|---|---|---|');
for (const [id, e] of [...repeat.entries()].filter(([, e]) => e.dates.length >= 3).sort((a, b) => b[1].dates.length - a[1].dates.length)) {
  L.push(`| ${id} | ${e.name} | ${e.dates.length} (${e.dates[0]}…${e.dates[e.dates.length - 1]}) | ${[...e.evidence].join(', ')} |`);
}

/** Staged senders are phone JIDs (show the last 4 digits); export senders are contact names. */
function who(sender: string): string {
  return /^\d+$/.test(sender) ? `…${sender.slice(-4)}` : sender;
}

function sum(row: Map<EvidenceCode, number>): number {
  return [...row.values()].reduce((s, n) => s + n, 0);
}

fs.writeFileSync(path.join(compareDir, 'accuracy.md'), L.join('\n'));
const csv = [['date', 'side', 'id', 'name', 'symptom', 'evidence', 'messages'].join(',')];
for (const f of findings) {
  const messages = f.messages.map(m => `${m.date} ${m.text.replace(/\s+/g, ' ').slice(0, 200)}`).join(' | ');
  csv.push([f.date, f.side, f.id, f.name, f.symptom, f.evidence, messages].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
}
fs.writeFileSync(path.join(compareDir, 'accuracy-findings.csv'), csv.join('\n'));

console.log(`Last ${recent.length} dates: ${pct(recentMean)} similarity (target ${pct(TARGET)}) — ${recentMean >= TARGET ? 'PASS' : 'NOT YET'}.`);
console.log(`Mismatched rows: ${findings.length}; with chat evidence: ${withChat.length}.`);
console.log(`Report: ${path.join(compareDir, 'accuracy.md')}`);
db.close();
