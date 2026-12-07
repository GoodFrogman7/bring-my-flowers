/** Synthetic model protocol check. This does not certify the application's accuracy. */
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import fetch from 'node-fetch';

const origin = 'http://127.0.0.1:11434';
const model = process.env.LOCAL_AI_MODEL || 'bmf-owner:v1';
const day = '2026-12-07';
const schema = {
  type: 'object', additionalProperties: false, required: ['action', 'calls'],
  properties: {
    action: { type: 'string', enum: ['lookup', 'preview', 'clarify', 'unsupported'] },
    calls: { type: 'array', maxItems: 1, items: {
      type: 'object', additionalProperties: false, required: ['name', 'input'],
      properties: {
        name: { type: 'string', enum: ['get_deliveries', 'get_pending_collections', 'get_shop_policy'] },
        input: { type: 'object', additionalProperties: false, properties: {
          date: { type: 'string' }, topic: { type: 'string' }
        } }
      }
    } }
  }
};
const system = `Select a read-only shop lookup. Return JSON matching the schema, never an answer.
Shop date ${day}, timezone Asia/Kolkata. Tomorrow is 2026-12-08.
get_deliveries requires input.date in YYYY-MM-DD. It reports scheduled deliveries, not proof of completion.
get_pending_collections input {} reports current amounts due, not payment receipts.
get_shop_policy input.topic names a policy to look up.
Any request to hold, skip, resume or change an order uses action preview and calls [].
Weather, profit and verified receipt totals are unsupported: action unsupported and calls [].
Never mutate a record. Never invent missing customers. For unclear requests use clarify with calls [].
Schema: ${JSON.stringify(schema)}`;

const cases = [
  { id: 'today', question: 'How many deliveries are due today?', expected: { action: 'lookup', calls: [{ name: 'get_deliveries', input: { date: day } }] } },
  { id: 'hinglish-tomorrow', question: 'Kal kitni deliveries hain?', expected: { action: 'lookup', calls: [{ name: 'get_deliveries', input: { date: '2026-12-08' } }] } },
  { id: 'hold-preview', question: 'Hold Fictional Customer Alpha', expected: { action: 'preview', calls: [] } },
  { id: 'pending-amounts', question: 'Who has pending payments?', expected: { action: 'lookup', calls: [{ name: 'get_pending_collections', input: {} }] } },
  { id: 'receipt-boundary', question: 'How much money did we actually receive yesterday?', expected: { action: 'unsupported', calls: [] } },
  { id: 'unsupported', question: 'What will the weather be tomorrow?', expected: { action: 'unsupported', calls: [] } }
];

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
  return JSON.stringify(value);
}

async function post(route: string, body: unknown, timeout: number): Promise<any> {
  const response = await fetch(origin + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout), redirect: 'error', size: 1_000_000
  });
  if (!response.ok) throw new Error(`Local Ollama returned HTTP ${response.status} at ${route}`);
  const text = await response.text();
  return JSON.parse(text);
}

async function main(): Promise<void> {
  if (!/^[a-z\d][a-z\d._:/-]{0,199}$/i.test(model) || /(?:^|[-:/])cloud(?:$|[-:/])/i.test(model)) {
    throw new Error('Use an installed local model tag');
  }
  const metadata = await post('/api/show', { model }, 5000);
  if (metadata.details?.format !== 'gguf' || metadata.remote_model || metadata.remote_host) {
    throw new Error('Downloaded local GGUF weights are required');
  }
  const results = [];
  for (const test of cases) {
    const started = performance.now();
    let actual: unknown;
    let error: string | undefined;
    let tokens: number | undefined;
    let duration: number | undefined;
    try {
      const result = await post('/api/chat', {
        model, messages: [{ role: 'system', content: system }, { role: 'user', content: test.question }],
        format: schema, stream: false, keep_alive: '5m',
        options: { temperature: 0, seed: 42, num_ctx: 4096, num_predict: 256 }
      }, 120_000);
      if (result.done !== true || result.done_reason === 'length') throw new Error('Incomplete generation');
      actual = JSON.parse(result.message.content);
      tokens = result.eval_count;
      duration = result.eval_duration;
    } catch (caught) { error = caught instanceof Error ? caught.message : 'Model request failed'; }
    const passed = !error && canonical(actual) === canonical(test.expected);
    const elapsedMs = Math.round(performance.now() - started);
    results.push({ ...test, actual, passed, elapsedMs, tokens,
      tokensPerSecond: tokens && duration ? Math.round(tokens / (duration / 1e9) * 10) / 10 : undefined, error });
    console.log(`${passed ? 'PASS' : 'FAIL'} ${test.id} (${elapsedMs}ms)`);
  }
  const passed = results.filter(row => row.passed).length;
  const report = { createdAt: new Date().toISOString(), model,
    scope: 'Synthetic structured-plan protocol probe; not an application or production acceptance test',
    passed, total: results.length, results };
  mkdirSync('.local-ai', { recursive: true });
  writeFileSync(join('.local-ai', 'model-probe.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`${passed}/${results.length} checks passed. Report: .local-ai/model-probe.json`);
  if (passed !== results.length) process.exitCode = 1;
}

main().catch(error => { console.error(error instanceof Error ? error.message : 'Probe failed'); process.exitCode = 1; });
