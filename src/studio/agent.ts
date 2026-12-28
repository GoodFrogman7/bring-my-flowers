import { analyze, InputError, Ledger } from './ledger';

// A named account or an unknown filter must never silently fall back to the shop total.
const balanceWords = new Set([
  'who', 'how', 'much', 'what', 'is', 'the', 'our', 'my', 'us', 'me', 'we', 'are', 'do', 'can', 'a',
  'have', 'has', 'total', 'remaining', 'current', 'in', 'all', 'still', 'customers', 'jobs', 'balance',
  'balances', 'owe', 'owed', 'owes', 'unpaid', 'collect', 'outstanding', 'money', 'show', 'please'
]);

export function ask(ledger: Ledger, text: string, today?: string) {
  if (typeof text !== 'string' || !text.trim() || text.length > 300) throw new InputError('Ask a question in up to 300 characters.');
  const { records, gaps, summary, stages, today: todayLocal } = analyze(ledger, today);
  const q = text.trim().toLowerCase();
  const reply = (message: string, rows: typeof records = [], scope = 'Source records') => ({
    message, scope, count: rows.length, rows: rows.map(r => r.row), source: ledger.name, digest: ledger.digest
  });
  const review = records.filter(r => r.issues.length);
  const matches = records.filter(r => [r.id, r.customer, r.item].some(s => s && s.toLowerCase() === q));
  if (matches.length) return reply(matches.length === 1 ?
    'One matching record.' + (matches[0].step ? ' Owner instruction → ' + matches[0].step : '') :
    'I found ' + matches.length + ' matching records.', matches);
  if (/\b(send|email|charge|refund|update|pay|delete|cancel|text|call|change)\b/.test(q)) {
    return reply('This desk is read-only. No action was taken. Look up a customer or job ID to review the source.');
  }
  if (/\b(profit|income|revenue|forecast|margin|earnings|sales|earned|paid|overdue payments?|overdue invoices?)\b/.test(q)) {
    return reply('I cannot establish that from job deadlines and remaining balances. You would need a separate ledger of payments, invoice deadlines and costs.');
  }
  if (/\b(review|gap[s]?|missing|fix|quality|incomplete|errors?|duplicates?)\b/.test(q)) {
    return reply(gaps.join('\n') || 'No mapping or row issues detected. Check the owner rules against your actual process.', review, 'Needs review');
  }
  if (/\b(owe\w*|outstanding|unpaid|balance[s]?|collect\w*|money)\b/.test(q)) {
    if (/\b(yesterday|tomorrow|today|last|week|month|year|late|past due|overdue|before|after)\b/.test(q)) {
      return reply('Only current balances are recorded. I need payment dates and a transaction ledger to filter by time.');
    }
    if (!ledger.rules.map.balance) return reply('Which column contains the remaining unpaid amount? Map it under Review setup and choose its currency.');
    const clean = q.replace(/[?.!]+$/, '').trim();
    const target = clean.match(/^(?:how much (?:does|do)|what (?:does|do)) (.+?) owe(?: us| me)?$/)?.[1]
      ?? clean.match(/\b(?:balance|outstanding|unpaid|owed|money) (?:for|from|on) (.+)$/)?.[1]
      ?? clean.match(/^(?:(?:what is|what's|show) )?(.+?)['’]s (?:remaining )?balance$/)?.[1];
    if (!target && !clean.split(/\s+/).every(word => balanceWords.has(word))) {
      return reply('For one customer ask “How much does [name] owe?” or type a job ID. For all jobs ask “Who owes money?”');
    }
    const scope = target ? records.filter(r => [r.customer, r.id].some(s => s.toLowerCase() === target)) : records;
    if (!scope.length) return reply('No exact match for “' + target + '”. Check the name or job ID.');
    const valid = scope.filter(r => r.balance !== null);
    if (!valid.length) return reply('No reliable balance is available for these records. Review the flagged amounts or IDs.', scope, 'Needs review');
    const total = valid.reduce((sum, r) => sum + r.balance!, 0);
    const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: summary.currency }).format(total / 100);
    const context = target ? ' for ' + (scope[0].customer || scope[0].id) : ' across all recorded balances';
    return reply(amount + ' outstanding' + context + ', including finished jobs. ' +
      (scope.length - valid.length) + ' excluded. This is not a payment deadline.',
      valid.filter(r => r.balance! > 0), 'Positive balances');
  }
  if (/\b(workflow|flow|stage[s]?|process|operate|status)\b/.test(q)) {
    if (!stages.length) return reply('Add a stage for each job so I can describe your workflow.');
    const list = stages.map(s => s.stage + ' (' + s.count + ') ' + (s.closed ? 'closed' : 'active') + (s.step ? ' → ' + s.step : ''));
    return reply('Observed stages under your rules, without assuming their sequence.\n' + list.join('\n'),
      records.filter(r => r.stage && !r.blocked), 'Jobs by stage');
  }
  if (/\b(late|overdue|due|next|today|tomorrow|priority|first|open|active|pending)\b/.test(q)) {
    if (/\b(week|month|year|yesterday|friday|saturday|sunday|monday|tuesday|wednesday|thursday|before|after)\b|\d/.test(q)) {
      return reply('I can list open jobs in date order or filter for today, tomorrow or past due.');
    }
    const openOnly = /\b(open|active|pending)\b/.test(q) && !/\b(late|overdue|due|next|today|tomorrow)\b/.test(q);
    if (summary.open === null) return reply('Which column tells me a job is still open? Map its stage and confirm which values finish the job.');
    const active = records.filter(r => r.open);
    if (openOnly) return reply('These jobs are active under your rules.', active, 'Open jobs');
    if (summary.late === null) return reply('When must each job be completed? Add a job due date in YYYY-MM-DD.');
    const due = active.filter(r => r.day).sort((a, b) => a.day!.localeCompare(b.day!));
    const late = /\b(overdue|late)\b/.test(q);
    const now = /\btoday\b/.test(q);
    const tomorrow = /\btomorrow\b/.test(q);
    const nextDay = new Date(Date.parse(todayLocal) + 86400000).toISOString().slice(0, 10);
    const selected = due.filter(r => late ? r.late : now ? r.day === todayLocal : tomorrow ? r.day === nextDay : true);
    const scope = late ? 'Past due' : now ? 'Due today' : tomorrow ? 'Due tomorrow' : 'Next jobs';
    const missing = active.length - due.length;
    const note = missing === 1 ? 'One active job lacks a valid date. ' : missing + ' active jobs lack valid dates. ';
    const first = selected[0];
    const action = first?.step ? 'Your rule for ' + (first.id || 'record #' + first.row) + ' → ' + first.step + '. ' : '';
    return reply(scope + ' in deadline order. ' + action + (missing ? note : '') +
      (review.length ? 'Review flagged records before acting.' : 'Finished work is excluded.'), selected, scope);
  }
  return reply('I can check deadlines, active jobs, balances, stages or missing data. For a lookup, type an exact customer name, item or job ID.');
}
