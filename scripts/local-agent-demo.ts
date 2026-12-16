import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, cycleDates, todayIST, weekdayLabel, weekdayOf } from '../src/business/dates';
import { BusinessDb, openDb } from '../src/business/db';
import type { OwnerAnswer } from '../src/business/localAgent';

function seedDemo(db: BusinessDb, today: string): void {
  const customer = db.prepare('INSERT INTO customers (id, name, zone) VALUES (?, ?, ?)');
  const subscription = db.prepare(`INSERT INTO subscriptions (customer_id, package_name, pack_amount, day)
                                    VALUES (?, 'Bliss', 1450, ?)`);
  const cycle = db.prepare(`INSERT INTO cycles (subscription_id, pack_amount, per_delivery_revenue,
                                               payment_status, collect, amount_received)
                             VALUES (?, 1450, 362.50, ?, ?, ?)`);
  const delivery = db.prepare('INSERT INTO deliveries (cycle_id, seq, planned_date) VALUES (?, ?, ?)');

  const tomorrow = addDays(today, 1);
  const subscribers = [
    { id: '90001', name: 'Mira Petal', zone: 'Demo North', first: today, owed: 1450 },
    { id: '90002', name: 'Noor Fern', zone: 'Demo North', first: tomorrow, owed: 0 },
    { id: '90003', name: 'Ravi Bloom', zone: 'Demo South', first: tomorrow, owed: 250 }
  ];
  for (const entry of subscribers) {
    customer.run(entry.id, entry.name, entry.zone);
    const sub = subscription.run(entry.id, weekdayLabel(weekdayOf(entry.first)));
    const bill = cycle.run(sub.lastInsertRowid, entry.owed ? 'PENDING' : 'COMPLETED', entry.owed, 1450 - entry.owed);
    cycleDates(entry.first, 'WEEKLY', '').forEach((date, i) => delivery.run(bill.lastInsertRowid, i + 1, date));
  }
  db.exec(`INSERT INTO flowers (name, class, sticks_per_bunch, cost_per_bunch)
           VALUES ('Rose', 'SEASONAL', 20, 240), ('Sunflower', 'PREMIUM', 5, 120);
           INSERT INTO pack_recipes (package_name, seasonal_stems, premium_spec)
           VALUES ('bliss', 16, '{"mode":"pick_one","groups":[{"flowers":["Sunflower"],"stems":3}]}')`);
}

async function runSmoke(base: string, db: BusinessDb, today: string, model: string): Promise<void> {
  async function ask(question: string, history: string[] = []): Promise<OwnerAnswer> {
    const response = await fetch(base + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, history }),
      signal: AbortSignal.timeout(180_000)
    });
    assert.equal(response.status, 200, 'Owner chat returned HTTP ' + response.status);
    return await response.json() as OwnerAnswer;
  }

  async function lookup(question: string, history?: string[]): Promise<OwnerAnswer> {
    const reply = await ask(question, history);
    assert.equal(reply.mode, 'ollama',
      `Expected a model-backed lookup, got ${reply.mode}. Start local Ollama and run ollama pull ${model}.\n${reply.answer}`);
    assert.ok(reply.sources?.length, `Expected evidence for “${question}”. Agent answered “${reply.answer}”.`);
    console.log(`${question}\n${reply.answer}\n${reply.sources.join(', ')}\n`);
    return reply;
  }

  const before = db.prepare('SELECT total_changes() AS writes').get();
  const question = 'How many deliveries are due today?';
  const day = await lookup(question);
  assert.ok(day.answer.includes(`1 delivery on ${today}`), 'Expected one delivery today.');
  assert.ok(day.sources?.includes(`Delivery sheet · ${today}`), 'Expected today’s delivery sheet.');
  const next = await lookup('And tomorrow?', [question]);
  const tomorrow = addDays(today, 1);
  assert.ok(next.answer.includes(`2 deliveries on ${tomorrow}`), 'Expected two deliveries tomorrow.');
  assert.ok(next.sources?.includes(`Delivery sheet · ${tomorrow}`), 'Expected tomorrow’s delivery sheet.');
  const balance = await lookup('How much does Mira Petal owe?');
  assert.ok(balance.answer.includes('Mira Petal') && balance.answer.includes('Pending balance ₹1,450'), 'Expected Mira’s ₹1,450 balance.');
  assert.ok(balance.sources?.includes('Customer register · #90001'), 'Expected Mira’s customer record.');

  const draft = 'Hold Mira Petal';
  const preview = await ask('Preview: ' + draft);
  assert.equal(preview.draft, draft, 'Expected the original staff update in the preview.');
  assert.match(preview.answer, /indefinitely/i, 'Expected the preview to explain the hold duration.');
  assert.deepEqual(db.prepare('SELECT total_changes() AS writes').get(), before, 'Chat or preview wrote to the demo database.');
  console.log('Passed local model lookups, a follow-up, and a read-only staff update preview.');
}

/** Exercise the same HTTP edges the operator clicks. No provider or shop DB. */
async function checkReviewWorkflow(base: string, today: string): Promise<void> {
  const date = addDays(today, 1);
  const request = async (route: string, body?: object, expected = 200) => {
    const res = await fetch(base + '/api/' + route, {
      ...(body ? {method: 'POST', headers: {'content-type': 'application/json', origin: base},
        body: JSON.stringify(body)} : {}),
      signal: AbortSignal.timeout(15000)
    });
    const result = await res.json() as any;
    assert.equal(res.status, expected, route + ': ' + (result.error || res.status));
    return result;
  };
  const snapshot = () => request('preparation?date=' + date);
  const finalize = (token: string, code = 200) => request('preparation/finalize', {date, token}, code);
  const initial = await snapshot();
  assert.equal(initial.enabled, true);
  assert.equal(initial.rows.length, 2);
  await request('updates', {text:'Skip one week for Noor Fern'}, 201);
  assert.match((await finalize(initial.token, 409)).error, /draft changed/i);
  await request('preparation/stage', {date});
  assert.equal((await request('preparation/stage', {date})).staged, 0);
  const draft = await snapshot();
  assert.deepEqual(draft.rows, initial.rows);
  assert.equal(draft.pending, 1);
  assert.match((await finalize(draft.token, 409)).error, /pending/i);
  const proposal = draft.proposals[0];
  assert.equal(proposal.customer_id, '90002');
  assert.equal(proposal.action, 'SKIP');
  const decision = {decision:'APPLY', reason:'Fictional operator verified one week for #90002'};
  await request('preparation/proposals/' + proposal.id, decision);
  await request('preparation/proposals/' + proposal.id, decision, 409);
  const reviewed = await snapshot();
  assert.deepEqual(reviewed.rows.map((r: {id:string}) => r.id), ['90003']);
  const final = await finalize(reviewed.token);
  assert.equal((await finalize(reviewed.token)).id, final.id);
  const download = async () => {
    const res = await fetch(base + '/api/preparation/final/' + final.id);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition') || '', /PREVIEW-/);
    return Buffer.from(await res.arrayBuffer());
  };
  const bytes = await download();
  const xlsx = await import('xlsx');
  // SheetJS attaches cursor helpers to its input; preserve the original bytes.
  const book = xlsx.read(Buffer.from(bytes), {type: 'buffer'});
  const rows = xlsx.utils.sheet_to_json<unknown[]>(book.Sheets.Sheet1, {header: 1});
  assert.deepEqual(rows.slice(1).map(r => String(r[0])), ['90003']);
  await request('updates', {text:'Hold Ravi Bloom'}, 201);
  assert.match((await finalize(reviewed.token, 409)).error, /draft changed/i);
  assert.deepEqual(await download(), bytes);
  console.log('Fictional pilot passed: 2 stops → pending skip blocked → 1 stop after review. Duplicate decision rejected, retry kept one version, late update preserved original download.');
}

async function main(): Promise<void> {
  const pilotCheck = process.argv.includes('--pilot-check');
  const smoke = pilotCheck || process.argv.includes('--smoke');
  // Keep the disposable demo separate from the private preview on 8789.
  const port = smoke ? 0 : Number(process.env.DEMO_PORT ?? 8791);
  assert.ok(Number.isInteger(port) && port >= 0 && port <= 65535, 'DEMO_PORT must be an integer from 0 to 65535.');
  const previousDir = process.cwd();
  const demoDir = mkdtempSync(join(tmpdir(), 'bmf-local-agent-'));
  const sheetDir = join(demoDir, 'sheets');
  mkdirSync(sheetDir);
  // The application reads .env, logs and WhatsApp session status relative to its working directory.
  process.chdir(demoDir);
  process.env.CONSOLE_PASSWORD = ''; // Always bind this disposable demo to loopback.
  process.env.LOG_LEVEL ??= 'warn';
  function discardDemo(): void {
    try {
      process.chdir(previousDir);
      // Remove the workbooks first. Windows may still be releasing a log handle.
      rmSync(sheetDir, { recursive: true, force: true });
      rmSync(demoDir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      console.warn(`Temporary files awaiting cleanup at ${demoDir}.`);
    }
  }
  process.once('exit', discardDemo);
  const stopped = smoke ? undefined : new Promise<void>(resolve => {
    // Both the terminal and npm can forward a signal. Keep handling it until cleanup finishes.
    const stop = () => resolve();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });

  const { GroupAssistant } = await import('../src/business/groupAssistant');
  const { LocalOllama } = await import('../src/llm/localOllama');
  const { startDashboard } = await import('../src/dashboard/dashboard');
  const { GroupUpdatesScheduler } = await import('../src/scheduler/groupUpdates');
  const { insertGroupMessage } = await import('../src/business/groupUpdates');
  const { enableAssistedReview } = await import('../src/business/preparation');
  const { DashboardMessageSender } = await import('../src/bot/dashboardSender');
  const model = process.env.OLLAMA_MODEL || 'llama3.2:3b';
  const localModel = new LocalOllama(process.env.OLLAMA_ENDPOINT || 'http://127.0.0.1:11434', model);
  const today = todayIST();
  const db = openDb(':memory:');
  let server: Server | undefined;
  try {
    seedDemo(db, today);
    enableAssistedReview(db);
    const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo', localModel });
    const scheduler = new GroupUpdatesScheduler({ db, delSheetDir: sheetDir, today: () => today });
    server = startDashboard({
      db, port, inputMode: 'dashboard', previewMode: true, today: () => today, delSheetDir: sheetDir,
      qaMode: `Local Ollama (${model}) · demo`,
      answer: (question, date) => assistant.answer(question, date),
      answerDetailed: (question, date, history) => assistant.answerDetailed(question, date, history),
      manualUpdates: {
        stage: text => insertGroupMessage(db, 'demo-console', text, new Date().toISOString()),
        apply: () => scheduler.runOnce()
      }
    });
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (pilotCheck) {
      await checkReviewWorkflow(base, today);
    } else if (smoke) {
      await runSmoke(base, db, today, model);
    } else {
      console.log(`Demo console with fictional records • ${base}\nOpen “Ask the bot” and try “How much does Mira Petal owe?” or “Preview: Hold Mira Petal”.\nPress Ctrl+C to discard the demo.`);
      await stopped;
    }
  } finally {
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      await closed;
    }
    db.close();
    discardDemo();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
