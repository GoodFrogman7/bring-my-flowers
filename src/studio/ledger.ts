import { createHash } from 'node:crypto';

export class InputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InputError(message);
}

const aliases = {
  id: ['id', 'job id', 'order id', 'invoice id', 'ticket', 'reference', 'order number', 'booking id', 'invoice number', 'work order'],
  customer: ['customer', 'customer name', 'client', 'client name', 'account', 'company', 'name'],
  item: ['item', 'product', 'service', 'task', 'description', 'job', 'product name', 'order details'],
  stage: ['status', 'stage', 'workflow', 'job status', 'order status', 'delivery status', 'fulfillment status'],
  due: ['due', 'due date', 'deliver by', 'delivery date', 'deadline', 'scheduled date', 'service date', 'appointment date'],
  balance: ['balance', 'balance due', 'outstanding', 'amount due', 'remaining', 'unpaid amount', 'open balance', 'outstanding balance'],
};
export type Field = keyof typeof aliases;
type Mapping = Record<Field, string>;
const fields = Object.keys(aliases) as Field[];
const currencies = ['USD', 'INR', 'EUR', 'GBP', 'CAD', 'AUD'];
export interface Step { stage: string; action: string }
export interface Rules { map: Mapping; closed: string[]; currency: string; steps?: Step[] }
interface RecordRow { number: number; cells: string[] }
export interface Ledger {
  name: string; digest: string; headers: string[]; rows: RecordRow[]; rules: Rules;
  dueOverrides?: Record<string, string>;
}
function clean(value: string) { return value.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' '); }

// Preserve quoted line breaks and count logical records, including blank ones.
function readCSV(text: string) {
  const rows: RecordRow[] = [];
  let row: string[] = [], cell = '', quoted = false, ended = false, number = 1;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; ended = true; }
    } else if (c === ',' || c === '\n' || c === '\r') {
      row.push(cell.trim());
      cell = ''; ended = false;
      requireValid(row.length <= 60, 'Use at most 60 columns.');
      if (c === ',') continue;
      if (c === '\r' && text[i + 1] === '\n') i++;
      if (row.some(Boolean)) rows.push({ number, cells: row });
      row = []; number++;
      requireValid(rows.length <= 5001, 'Use at most 5,000 data rows.');
    } else if (c === '"' && !cell && !ended) quoted = true;
    else {
      requireValid(!ended && c !== '"', 'Check the quotes in CSV record ' + number + '.');
      cell += c;
    }
    requireValid(cell.length <= 2000, 'A cell exceeds 2,000 characters.');
  }
  requireValid(!quoted, 'A quoted cell has no closing quote.');
  return rows;
}

export function parseLedger(name: string, input: Buffer): Ledger {
  requireValid(/^[^\\/\u0000-\u001f]{1,150}\.csv$/i.test(name), 'Choose a UTF-8 CSV file.');
  requireValid(input.length <= 2 * 1024 * 1024, 'Choose a CSV smaller than 2 MB.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(input); }
  catch { throw new InputError('Export the file as UTF-8 CSV.'); }
  requireValid(!text.includes('\0'), 'This looks like a binary file. Export as UTF-8 CSV.');
  const [header, ...rows] = readCSV(text);
  requireValid(header && header.cells.length > 1 && rows.length, 'Include a header, two or more columns and at least one row.');
  const headers = header.cells;
  requireValid(headers.every(h => h && h.length <= 100) && new Set(headers.map(clean)).size === headers.length,
    'Give every column a short, unique name.');
  const mismatch = rows.find(row => row.cells.length !== headers.length);
  requireValid(!mismatch, 'Check the column count in record ' + mismatch?.number + '.');
  const map = {} as Mapping;
  for (const field of fields) {
    const matches = headers.filter(h => aliases[field].includes(clean(h)));
    map[field] = matches.length === 1 ? matches[0] : '';
  }
  if (map.stage && distinctStages(headers, rows, map.stage).length > 60) map.stage = '';
  const stages = distinctStages(headers, rows, map.stage);
  const closed = stages.filter(s => /^(done|completed?|delivered|closed|cancelled|canceled|fulfilled|finished|picked up)$/i.test(s));
  const digest = createHash('sha256').update(text).digest('hex');
  return { name, digest, headers, rows, rules: { map, closed, currency: '' } };
}

function distinctStages(headers: string[], rows: RecordRow[], stage: string) {
  if (!stage) return [];
  const index = headers.indexOf(stage);
  return [...new Set(rows.map(r => r.cells[index]).filter(Boolean))];
}
export function configure(ledger: Ledger, rules: Rules) {
  requireValid(rules?.map && Array.isArray(rules.closed), 'Review the column assignments.');
  const map = {} as Mapping;
  for (const field of fields) {
    const h = rules.map[field];
    requireValid(h === '' || ledger.headers.includes(h), 'Choose a valid column for ' + field + '.');
    map[field] = h;
  }
  const selected = Object.values(map).filter(Boolean);
  requireValid(selected.length && new Set(selected).size === selected.length, 'Choose at least one field. Assign each column once.');
  requireValid(!map.balance || currencies.includes(rules.currency), 'Confirm the currency of the remaining balances.');
  const stages = distinctStages(ledger.headers, ledger.rows, map.stage);
  requireValid(stages.length <= 60 && stages.every(s => s.length <= 100), 'Use a stage column with up to 60 short labels.');
  requireValid(rules.closed.every(s => stages.includes(s)), 'Choose closed stages from the selected column.');
  const steps = rules.steps ?? [];
  requireValid(Array.isArray(steps) && steps.length <= 60 && steps.every(step =>
    step && stages.includes(step.stage) && typeof step.action === 'string' && step.action.trim() && step.action.length <= 180)
    && new Set(steps.map(s => s.stage)).size === steps.length, 'Give each stage a single next step under 180 characters.');
  if (ledger.rules.map.due !== map.due) delete ledger.dueOverrides;
  ledger.rules = { map, closed: stages.filter(s => rules.closed.includes(s)), currency: map.balance ? rules.currency : '',
    steps: steps.map(s => ({ stage: s.stage, action: s.action.trim() })) };
  return ledger;
}
export function supplyDeadline(ledger: Ledger, row: number, day: string) {
  requireValid(typeof day === 'string' && validDay(day), 'Use a real date in YYYY-MM-DD.');
  const record = analyze(ledger).records.find(r => r.row === row);
  requireValid(record && !record.blocked && record.issues.includes('Check due date'), 'Choose an unambiguous job with a missing or invalid deadline.');
  ledger.dueOverrides = { ...ledger.dueOverrides, [row]: day };
  return ledger;
}

function validDay(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}
export function localDay(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function cents(s: string): number | null {
  if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ''] = s.replace(/,/g, '').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function preview(ledger: Ledger) {
  const { name, digest, headers, rules, rows } = ledger;
  const choices = headers.map(h => {
    const values = distinctStages(headers, rows, h);
    return values.length <= 60 && values.every(s => s.length <= 100) ? values : null;
  });
  return { name, digest, headers, rules, choices, sample: rows.slice(0, 3), count: rows.length };
}

export function analyze(ledger: Ledger, today = localDay()) {
  const { headers, rows, rules: { map, currency, closed } } = ledger;
  const indices = Object.fromEntries(fields.map(f => [f, headers.indexOf(map[f])]));
  const get = (r: RecordRow, f: Field) => r.cells[indices[f]] || '';
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = (get(row, 'id') || (!map.id && JSON.stringify(row.cells)) || '').toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const records = rows.map(r => {
    const id = get(r, 'id'), stage = get(r, 'stage');
    const supplied = ledger.dueOverrides?.[r.number];
    const due = supplied || get(r, 'due');
    const step = ledger.rules.steps?.find(s => s.stage === stage)?.action || '';
    const issues: string[] = [];
    const duplicate = (counts.get((id || JSON.stringify(r.cells)).toLowerCase()) || 0) > 1;
    const blocked = duplicate || (!!map.id && !id);
    if (duplicate) issues.push('Duplicate record');
    else if (map.id && !id) issues.push('Missing ID');
    if (map.customer && !get(r, 'customer')) issues.push('Missing customer');
    if (map.stage && !stage) issues.push('Missing stage');
    const closedJob = !!stage && closed.includes(stage);
    const day = validDay(due) ? due : null;
    if (map.due && !day && !closedJob) issues.push('Check due date');
    const balance = cents(get(r, 'balance'));
    if (map.balance && balance === null) issues.push('Check balance');
    const open = !!stage && !closedJob && !blocked;
    return { row: r.number, id, step, supplied: !!supplied, customer: get(r, 'customer'), item: get(r, 'item'), stage, day,
      open, late: open && !!day && day < today, balance: blocked ? null : balance, issues, blocked };
  });
  const gaps: string[] = [];
  if (!map.id) gaps.push('Which column uniquely identifies each job? Only exact duplicate rows are flagged without an ID.');
  if (!map.stage) gaps.push('Which column tracks progress? Add a status per job to separate active and finished work.');
  if (map.stage && !closed.length) gaps.push('Are all jobs active? Mark the stages that finish a job. All named stages currently count as open.');
  if (!map.due) gaps.push('When is each job due? Add a due date in YYYY-MM-DD to prioritize work.');
  if (!map.balance) gaps.push('What is still owed on each job? Add remaining balances in a single currency. Invoice totals cannot establish debt.');
  if (!map.customer) gaps.push('Who is each job for? Map a customer or account column.');
  if (!map.item) gaps.push('What was ordered? Add a service or item to explain the work.');
  const reviews = records.filter(r => r.issues.length);
  if (reviews.length) {
    const first = reviews[0];
    const question = first.issues.includes('Check due date') ?
      'When is ' + (first.id || 'record #' + first.row) + ' due? Supply a date in YYYY-MM-DD.' :
      'Check record #' + first.row + ' for ' + first.issues.join(', ').toLowerCase() + '.';
    gaps.unshift(question + (reviews.length > 1 ? ' Also review ' + (reviews.length - 1) + ' more.' : ''));
  }
  const open = records.filter(r => r.open);
  const owing = records.filter(r => (r.balance || 0) > 0);
  const stages = distinctStages(headers, rows, map.stage).map(stage => ({
    stage, step: ledger.rules.steps?.find(s => s.stage === stage)?.action || '',
    closed: closed.includes(stage), count: records.filter(r => !r.blocked && r.stage === stage).length
  }));
  const unknown = stages.find(s => !s.closed && !s.step && s.count);
  if (unknown) gaps.push('What should staff do when a job reaches “' + unknown.stage + '”? Add a next step under Review setup.');
  return { today, gaps, stages, records, summary: { total: rows.length, reviews: reviews.length,
    open: map.stage ? open.length : null, late: map.stage && map.due ? open.filter(r => r.late).length : null,
    outstanding: map.balance && records.some(r => r.balance !== null) ? owing.reduce((sum, r) => sum + r.balance!, 0) : null, currency,
    missingBalance: records.filter(r => r.balance === null).length } };
}
