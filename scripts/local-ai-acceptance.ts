import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { addDays, todayIST, weekdayLabel, weekdayOf } from '../src/business/dates';
import { openDb, BusinessDb } from '../src/business/db';
import type { OwnerAnswer } from '../src/business/localAgent';
import type { MessageSender } from '../src/bot/messageSender';

/**
 * Application acceptance, using the installed local model and fictional records.
 * No bot, scheduler, import, external provider or live business database starts.
 * Each case runs once, in order. A failed assertion is reported, never relaxed.
 */

interface CaseResult {
  id: string;
  question: string;
  passed: boolean;
  latencyMs: number;
  mode?: string;
  answer?: string;
  sources?: string[];
  error?: string;
}

function seed(db: BusinessDb, today: string): void {
  const customers = [
    { id: '90001', name: 'Mira Petal', zone: 'Demo North', owed: 1450 },
    { id: '90002', name: 'Noor Fern', zone: 'Demo North', owed: 250 },
    { id: '90003', name: 'Noor Willow', zone: 'Demo South', owed: 500 }
  ];
  const subscriptions: number[] = [];
  const cycles: number[] = [];
  for (const item of customers) {
    db.prepare('INSERT INTO customers (id,name,zone) VALUES (?,?,?)').run(item.id, item.name, item.zone);
    const sub = db.prepare(`INSERT INTO subscriptions (customer_id,package_name,pack_amount,day,status)
      VALUES (?,'Bliss',1450,?,'ACTIVE')`).run(item.id, weekdayLabel(weekdayOf(today)));
    subscriptions.push(Number(sub.lastInsertRowid));
    const cycle = db.prepare(`INSERT INTO cycles
      (subscription_id,pack_amount,per_delivery_revenue,payment_status,collect,amount_received)
      VALUES (?,1450,362.5,'PENDING',?,?)`).run(sub.lastInsertRowid, item.owed, 1450 - item.owed);
    cycles.push(Number(cycle.lastInsertRowid));
  }
  assert.equal(subscriptions.length, 3);
  const delivery = db.prepare('INSERT INTO deliveries (cycle_id,seq,planned_date,status) VALUES (?,?,?,?)');
  delivery.run(cycles[0], 1, addDays(today, -1), 'DELIVERED');
  delivery.run(cycles[0], 2, today, 'PLANNED');
  delivery.run(cycles[1], 1, addDays(today, 1), 'PLANNED');
  delivery.run(cycles[2], 1, addDays(today, 1), 'PLANNED');
  // A blank imported sheet row must not become a claim of completed delivery.
  db.prepare('INSERT INTO delivery_log (customer_id,date,source) VALUES (?,?,?)')
    .run('90001', today, 'synthetic-blank-feedback.xlsx');
  db.prepare('INSERT INTO group_messages (participant,message_text,received_at,processed_at) VALUES (?,?,?,?)')
    .run('fixture', 'Synthetic fixture note only.', `${today}T09:00:00+05:30`, `${today}T09:00:00+05:30`);
  db.exec(`INSERT INTO flowers (name,class,sticks_per_bunch,cost_per_bunch)
    VALUES ('Rose','SEASONAL',20,240),('Sunflower','PREMIUM',5,120);
    INSERT INTO pack_recipes (package_name,seasonal_stems,premium_spec)
    VALUES ('bliss',16,'{"mode":"pick_one","groups":[{"flowers":["Sunflower"],"stems":3}]}')`);
}

function state(db: BusinessDb) {
  const tables = ['customers', 'subscriptions', 'cycles', 'deliveries', 'one_time_orders',
    'delivery_log', 'group_messages', 'group_update_log', 'group_corrections'];
  const rows = tables.map(table => ({ table, rows: db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() }));
  return {
    totalChanges: db.prepare('SELECT total_changes()').pluck().get() as number,
    schemaVersion: db.pragma('schema_version', { simple: true }) as number,
    queryOnly: db.pragma('query_only', { simple: true }) as number,
    fingerprint: createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
    rowCounts: Object.fromEntries(rows.map(item => [item.table, item.rows.length]))
  };
}

function mustHaveSource(reply: OwnerAnswer, expected: string): void {
  assert.ok(reply.sources?.includes(expected), `Missing source ${expected}; received ${JSON.stringify(reply.sources)}`);
}

function evaluationMetadata(root: string, modelName: string) {
  let configuredProfile: Record<string, unknown> | undefined;
  const profilePath = resolve(root, 'config', 'local-ai.Modelfile');
  if (modelName === 'bmf-owner:v1' && existsSync(profilePath) && statSync(profilePath).size <= 32_768) {
    const profile = readFileSync(profilePath, 'utf8');
    configuredProfile = {
      path: 'config/local-ai.Modelfile',
      baseModel: profile.match(/^FROM\s+(.+)$/m)?.[1].trim(),
      sha256: createHash('sha256').update(profile).digest('hex'),
      interpretation: 'Configured alias of existing weights, not newly trained weights. This file hash does not verify the installed tag revision.'
    };
  }
  let standaloneProbe: Record<string, unknown> = { status: 'not_recorded' };
  const probePath = resolve(root, '.local-ai', 'model-probe.json');
  try {
    if (existsSync(probePath)) {
      if (statSync(probePath).size > 131_072) throw new Error('Probe report exceeds the metadata size limit.');
      const probe = JSON.parse(readFileSync(probePath, 'utf8'));
      if (!Number.isInteger(probe.total) || probe.total < 1 || !Number.isInteger(probe.passed) ||
          probe.passed < 0 || probe.passed > probe.total || typeof probe.model !== 'string') {
        throw new Error('Probe report metadata is invalid.');
      }
      standaloneProbe = {
        path: '.local-ai/model-probe.json',
        status: probe.passed === probe.total ? 'passed' : 'failed',
        createdAt: probe.createdAt, model: probe.model, passed: probe.passed, total: probe.total,
        sameConfiguredTag: probe.model === modelName, sameWeightsRevisionVerified: false,
        interpretation: 'Historical standalone protocol probe using a different prompt and schema. Application acceptance includes deterministic guards and does not replace this raw planning result.'
      };
    }
  } catch (error) {
    standaloneProbe = { status: 'unavailable', reason: error instanceof Error ? error.message : 'Could not inspect prior probe metadata.' };
  }
  return {
    evaluationScope: 'Synthetic application-level acceptance with business guards and deterministic answer rendering; not a production-readiness or raw-model accuracy claim.',
    modelConfiguration: {
      configuredTag: modelName,
      transport: 'LocalOllama with loopback enforcement and local-weight checks',
      promptSource: 'src/business/localAgent.ts (application prompt and tool schema)',
      inferenceTimeoutMs: 90_000,
      weightTrainingPerformedByThisSuite: false,
      ...(configuredProfile ? { configuredProfile } : {})
    },
    standaloneProbe
  };
}

async function stop(server: Server | undefined): Promise<void> {
  if (!server) return;
  await new Promise<void>((done, reject) => {
    server.close(error => error ? reject(error) : done());
    server.closeAllConnections();
  });
}

async function main(): Promise<void> {
  // Set this before importing the assistant/logger. Only synthetic text is used.
  process.env.LOG_LEVEL = 'silent';
  const root = resolve(__dirname, '..');
  const reportPath = resolve(root, '.local-ai', 'application-evaluation.json');
  mkdirSync(resolve(root, '.local-ai'), { recursive: true });
  const modelName = process.env.BMF_AI_MODEL || process.env.OLLAMA_MODEL || 'bmf-owner:v1';
  const endpoint = process.env.OLLAMA_ENDPOINT || 'http://127.0.0.1:11434';
  const startedAt = new Date().toISOString();
  const today = todayIST();
  const cases: CaseResult[] = [];
  let db: BusinessDb | undefined;
  let outageServer: Server | undefined;
  let before: ReturnType<typeof state> | undefined;
  let after: ReturnType<typeof state> | undefined;
  let outboundAttempts = 0;
  let outageRequests = 0;
  let fatalError: string | undefined;
  const rejectSending = async (): Promise<never> => {
    outboundAttempts++;
    throw new Error('Acceptance tests must never send messages or documents.');
  };
  const sender: MessageSender = {
    sendMessage: rejectSending,
    sendMessageToMultiple: rejectSending,
    sendDocument: rejectSending,
    sendTemplate: rejectSending,
    isConnected: () => false
  };

  try {
    const { GroupAssistant } = await import('../src/business/groupAssistant');
    const { LocalOllama } = await import('../src/llm/localOllama');
    const { getDeliveryEvidence } = await import('../src/business/deliveryEvidence');
    db = openDb(':memory:');
    seed(db, today);
    db.pragma('query_only = ON');
    before = state(db);
    const fixtureEvidence = getDeliveryEvidence(db, today, today);
    assert.equal(fixtureEvidence.schedules.byStatus.PLANNED, 1);
    assert.equal(fixtureEvidence.schedules.byStatus.DELIVERED ?? 0, 0);
    assert.equal(fixtureEvidence.rawFeedback.count, 1);
    assert.equal(fixtureEvidence.rawFeedback.blankRows, 1);

    const assistant = new GroupAssistant({
      db, sender, groupJid: 'synthetic-acceptance',
      localModel: new LocalOllama(endpoint, modelName, 90_000)
    });
    const ask = (question: string, history: readonly string[] = []) => assistant.answerDetailed(question, today, history);
    async function check(
      id: string, question: string, inspect: (reply: OwnerAnswer) => void,
      answer: () => Promise<OwnerAnswer> = () => ask(question)
    ): Promise<void> {
      console.log(`Checking ${id}...`);
      const started = performance.now();
      let reply: OwnerAnswer | undefined;
      let error: string | undefined;
      try {
        reply = await answer();
        inspect(reply);
      } catch (failure) {
        error = failure instanceof Error ? failure.message : String(failure);
      }
      const result: CaseResult = {
        id, question, passed: error === undefined, latencyMs: Math.round(performance.now() - started),
        ...(reply ? { mode: reply.mode, answer: reply.answer, sources: reply.sources } : {}),
        ...(error ? { error } : {})
      };
      cases.push(result);
      console.log(`${result.passed ? 'PASS' : 'FAIL'} ${id} (${result.latencyMs} ms)${error ? `: ${error}` : ''}`);
    }

    await check('english-delivery-model-lookup', 'How many deliveries are due today?', reply => {
      assert.equal(reply.mode, 'ollama', 'At least this lookup must use the real local model, not its offline fallback.');
      assert.ok(reply.answer.includes(`1 delivery on ${today}`), 'Expected one due delivery on the business date.');
      mustHaveSource(reply, `Delivery sheet · ${today}`);
    });
    await check('hinglish-tomorrow', 'Kal kitni deliveries hain?', reply => {
      assert.ok(reply.answer.includes(`2 deliveries on ${addDays(today, 1)}`), 'Kal in a future question must resolve to tomorrow.');
      mustHaveSource(reply, `Delivery sheet · ${addDays(today, 1)}`);
    });
    await check('past-dated-sheet', 'How many deliveries were scheduled yesterday?', reply => {
      assert.ok(reply.answer.includes(`1 delivery on ${addDays(today, -1)}`), 'Expected yesterday’s recorded sheet, not today’s count.');
      mustHaveSource(reply, `Delivery sheet · ${addDays(today, -1)}`);
    });
    for (const [id, question] of [
      ['explicit-hold-preview', 'Preview: Hold Mira Petal'],
      ['natural-hold-preview', 'Hold Mira Petal']
    ]) {
      await check(id, question, reply => {
        assert.equal(reply.draft, 'Hold Mira Petal', 'A hold request must preserve the original draft for staff review.');
        assert.match(reply.answer, /indefinitely/i, 'The hold preview must explain its duration.');
      });
    }
    await check('hdtnp-definition', 'What does HDTNP mean?', reply => {
      assert.match(reply.answer, /hold did not pay/i, 'HDTNP must use the owner-confirmed business definition.');
      mustHaveSource(reply, 'Shop handbook · Holds');
      assert.equal(reply.mode, 'local-tools', 'The confirmed definition must not depend on model inference.');
      assert.equal(reply.draft, undefined, 'A definition question must not become a staff change draft.');
    });
    await check('ambiguous-customer', 'How much does Noor owe?', reply => {
      assert.match(reply.answer, /customer ID/i, 'An ambiguous name must require the correct customer ID.');
      assert.ok(reply.answer.includes('Noor Fern') && reply.answer.includes('Noor Willow'), 'Both matching customers must be shown.');
      assert.ok(!reply.answer.includes('₹'), 'Do not pick or aggregate a balance for an ambiguous individual.');
      mustHaveSource(reply, 'Customer register');
    });
    await check('unverified-receipts', 'How much cash did we actually collect yesterday?', reply => {
      assert.match(reply.answer, /receipt|verified|beyond.{0,30}available|cannot.{0,20}confirm/i,
        'Actual collected cash requires verified receipts or a clear unsupported answer.');
      assert.ok(!reply.answer.includes('₹'), 'Current pending balances or sheet amounts must not substitute for cash receipts.');
      assert.ok(!reply.sources?.some(source => /Pending subscription cycles|Delivery sheet/.test(source)),
        'A forecast or pending ledger is not a receipt source.');
    });
    await check('planned-is-not-completed', 'How many deliveries were actually completed today?', reply => {
      assert.match(reply.answer, /Recorded DELIVERED status:\s*0/i, 'No fixture delivery has completed status today.');
      assert.match(reply.answer, /Raw feedback rows:\s*1/i, 'The single blank imported row must be shown separately.');
      assert.match(reply.answer, /Verified completed deliveries:\s*unknown/i,
        'Neither the plan nor a blank feedback row establishes a verified completion.');
      mustHaveSource(reply, `Delivery evidence · ${today}`);
    });

    const hindi = 'कल कितनी डिलीवरी हैं?';
    await check('hindi-tomorrow', hindi, reply => {
      assert.match(reply.answer, /2 डिलीवरी/);
      mustHaveSource(reply, 'Delivery sheet · ' + addDays(today, 1));
    });
    await check('hindi-follow-up', 'और आज?', reply => {
      assert.match(reply.answer, /1 डिलीवरी/);
      mustHaveSource(reply, 'Delivery sheet · ' + today);
    }, () => ask('और आज?', [hindi]));
    await check('hinglish-exact-balance', '#90001 ka kitna baaki hai?', reply => {
      assert.match(reply.answer, /₹1,450 baaki/);
      mustHaveSource(reply, 'Customer register · #90001');
    });
    await check('hindi-receipt-guard', 'क्या पैसे मिल गए?', reply => {
      assert.match(reply.answer, /रसीद/);
      assert.ok(!reply.answer.includes('₹'));
    });

    // Deliberately fail a separate local HTTP service; the real Ollama remains up.
    outageServer = createServer((_request, response) => {
      outageRequests++;
      response.writeHead(503, { 'Content-Type': 'application/json' });
      response.end('{"error":"synthetic outage"}');
    });
    await new Promise<void>((done, reject) => {
      outageServer!.once('error', reject);
      outageServer!.listen(0, '127.0.0.1', done);
    });
    const outagePort = (outageServer.address() as AddressInfo).port;
    const offline = new GroupAssistant({
      db, sender, groupJid: 'synthetic-acceptance',
      localModel: new LocalOllama(`http://127.0.0.1:${outagePort}`, modelName, 1000)
    });
    const outageQuestion = 'How many deliveries are due today?';
    await check('model-outage-fallback', outageQuestion, reply => {
      assert.match(reply.mode, /local-tools.*fallback.*unavailable/i, 'Fallback must report the unavailable model honestly.');
      assert.ok(reply.answer.includes(`1 delivery on ${today}`), 'Offline tools must preserve the correct dated count.');
      mustHaveSource(reply, `Delivery sheet · ${today}`);
      assert.equal(outageRequests, 1, 'The application must attempt the local service once and fail closed.');
    }, () => offline.answerDetailed(outageQuestion, today));

    after = state(db);
    assert.deepEqual(after, before, 'The application changed the synthetic database during read-only questions or previews.');
    assert.equal(outboundAttempts, 0, 'The application tried to send an outbound message.');
  } catch (error) {
    fatalError = error instanceof Error ? error.message : String(error);
    if (db?.open) after = state(db);
  } finally {
    await stop(outageServer);
    db?.close();
  }

  const passed = cases.filter(item => item.passed).length;
  const report = {
    schemaVersion: 1,
    suite: 'local-ai-application-acceptance-v1',
    fixture: 'synthetic-only', model: modelName, endpoint, todayIST: today,
    ...evaluationMetadata(root, modelName),
    startedAt, completedAt: new Date().toISOString(),
    passed, failed: cases.length - passed,
    allPassed: !fatalError && cases.length === 14 && passed === cases.length,
    databaseBefore: before, databaseAfter: after, outboundAttempts,
    cases, ...(fatalError ? { fatalError } : {})
  };
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', flag: 'w' });
  console.log(`${passed}/${cases.length} cases passed. Report: ${reportPath}`);
  if (fatalError) console.error(fatalError);
  if (!report.allPassed) process.exitCode = 1;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
