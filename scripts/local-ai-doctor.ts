/**
 * Read-only local AI diagnostics. Does not load .env, migrate the database,
 * generate model text, pull models, start services, or send messages.
 *
 * npx ts-node scripts/local-ai-doctor.ts [--db path] [--model bmf-owner:v1]
 */
import Database from 'better-sqlite3';
import fetch from 'node-fetch';
import { spawnSync } from 'child_process';
import { Readable } from 'stream';
import * as path from 'path';
import { getSourceFreshness, SourceFreshness } from '../src/business/deliveryEvidence';
import { todayIST } from '../src/business/dates';

const ENDPOINT = 'http://127.0.0.1:11434';
const EXPECTED_COMMIT = '2fb1b9805757d160d37913b3bfb6af107c917d7d';
const TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 1_048_576;
const REPOSITORY = path.resolve(__dirname, '..');

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
}

function safeLabel(value: unknown): string | null {
  return typeof value === 'string' && /^[a-zA-Z0-9._+ -]{1,64}$/.test(value) ? value : null;
}

function args(argv: string[]): { db?: string; model: string; help: boolean } {
  const options: { db?: string; model: string; help: boolean } = { model: 'bmf-owner:v1', help: false };
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--help' && argv.length === 1) return { ...options, help: true };
    if (!['--db', '--model'].includes(flag) || seen.has(flag)) throw new Error('invalid_arguments');
    seen.add(flag);
    const value = argv[++i];
    if (!value || value.startsWith('--') || value.includes('\0')) throw new Error('invalid_arguments');
    if (flag === '--db') options.db = path.resolve(value);
    else {
      // Tags are exact. URLs, query strings, whitespace, and implicit aliases are not accepted.
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,99}:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value)) {
        throw new Error('invalid_model_tag');
      }
      options.model = value;
    }
  }
  return options;
}

function git(command: string[]): { ok: boolean; output: string } {
  const result = spawnSync('git', command, {
    cwd: REPOSITORY, encoding: 'utf8', timeout: TIMEOUT_MS,
    maxBuffer: 16_384, windowsHide: true, shell: false
  });
  return { ok: result.status === 0 && !result.error, output: result.stdout?.trim() ?? '' };
}

function sourceStatus() {
  const head = git(['rev-parse', '--verify', 'HEAD']);
  const available = git(['cat-file', '-e', `${EXPECTED_COMMIT}^{commit}`]).ok;
  const ancestor = available && git(['merge-base', '--is-ancestor', EXPECTED_COMMIT, 'HEAD']).ok;
  return {
    expectedCommit: EXPECTED_COMMIT,
    currentCommit: head.ok && /^[a-f0-9]{40}$/.test(head.output) ? head.output : null,
    expectedCommitAvailable: available,
    expectedCommitIsAncestor: ancestor,
    sourceCompatibilityReady: head.ok && available && ancestor,
    warnings: ancestor ? [] : [available
      ? 'The requested owner-agent commit is present but is not an ancestor of this checkout.'
      : 'The exact requested owner-agent commit has not been recovered in this repository.']
  };
}

async function metadata(route: '/api/version' | '/api/tags' | '/api/show', model?: string): Promise<JsonObject> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${ENDPOINT}${route}`, {
      method: model === undefined ? 'GET' : 'POST',
      headers: model === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: model === undefined ? undefined : JSON.stringify({ model }),
      redirect: 'error', signal: controller.signal, timeout: TIMEOUT_MS, size: MAX_RESPONSE_BYTES
    });
    if (!response.ok) {
      // Server responses may contain private details; emit only a fixed diagnostic code.
      (response.body as Readable).destroy();
      throw new Error('ollama_metadata_http_error');
    }
    const body = object(await response.json());
    if (!body) throw new Error('ollama_metadata_invalid');
    return body;
  } finally {
    clearTimeout(timer);
  }
}

async function modelStatus(model: string) {
  const result = {
    endpoint: ENDPOINT, model, version: null as string | null,
    installedExactTag: false, digest: null as string | null,
    format: null as string | null, parameterSize: null as string | null,
    quantization: null as string | null, remoteMetadataDetected: false,
    localWeightsReady: false, generationTested: false, warnings: [] as string[]
  };
  try {
    const [version, tags] = await Promise.all([metadata('/api/version'), metadata('/api/tags')]);
    result.version = safeLabel(version.version);
    if (!result.version || !Array.isArray(tags.models)) throw new Error('ollama_metadata_invalid');
    const matches = tags.models.map(object).filter((entry): entry is JsonObject =>
      entry !== null && (entry.name === model || entry.model === model));
    if (matches.length !== 1) {
      result.warnings.push('The exact configured model tag is missing or ambiguous. No model was downloaded.');
      return result;
    }
    result.installedExactTag = true;
    const tag = matches[0];
    result.digest = typeof tag.digest === 'string' && /^(?:sha256:)?[a-f0-9]{64}$/.test(tag.digest)
      ? tag.digest : null;
    const shown = await metadata('/api/show', model);
    const details = object(shown.details);
    result.format = safeLabel(details?.format);
    result.parameterSize = safeLabel(details?.parameter_size);
    result.quantization = safeLabel(details?.quantization_level);
    result.remoteMetadataDetected = [tag, shown, details].some(entry => entry !== null &&
      ['remote_model', 'remote_host'].some(key => Object.prototype.hasOwnProperty.call(entry, key)));
    result.localWeightsReady = result.digest !== null && result.format === 'gguf' && !result.remoteMetadataDetected;
    if (!result.localWeightsReady) result.warnings.push('Model metadata does not establish installed local GGUF weights with a valid digest and no remote host/model.');
    result.warnings.push('Metadata checks do not measure inference accuracy, latency, GPU residency, or Ollama cloud-disable configuration.');
  } catch {
    result.warnings.push('Ollama metadata could not be validated within the bounded local request. Check the existing local server and model; no service was started.');
  }
  return result;
}

function databaseStatus(filename: string | undefined, asOf: string) {
  const result = {
    configured: filename !== undefined, openedReadOnly: false,
    schemaCompatible: false, integrityChecked: false,
    freshness: null as SourceFreshness | null, warnings: [] as string[]
  };
  if (filename === undefined) {
    result.warnings.push('Business data is not configured. Supply --db with an existing database snapshot.');
    return result;
  }
  let db: Database.Database | undefined;
  try {
    // Do not use openDb: its migrations can change existing business records.
    db = new Database(filename, { readonly: true, fileMustExist: true, timeout: TIMEOUT_MS });
    db.pragma('query_only = ON');
    db.pragma('trusted_schema = OFF');
    result.openedReadOnly = true;
    const required: Record<string, string[]> = {
      customers: ['id'], subscriptions: ['id', 'customer_id', 'status'],
      cycles: ['id', 'subscription_id', 'payment_status', 'collect'],
      deliveries: ['id', 'cycle_id', 'one_time_order_id', 'planned_date', 'changed_date', 'status'],
      one_time_orders: ['id', 'date', 'delivery_date', 'payment_status'],
      group_messages: ['id', 'received_at', 'processed_at'],
      delivery_log: ['id', 'customer_id', 'date', 'flowers', 'consumables', 'delivered_by', 'feedback', 'cash_collected', 'source'],
      group_update_log: ['escalated', 'resolved_at']
    };
    result.schemaCompatible = Object.entries(required).every(([table, columns]) => {
      if (!db!.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) return false;
      const actual = db!.prepare('SELECT name FROM pragma_table_info(?)').all(table) as Array<{ name: string }>;
      return columns.every(column => actual.some(row => row.name === column));
    });
    // Freshness also describes partial/legacy databases without applying migrations.
    result.freshness = getSourceFreshness(db, asOf);
    if (!result.schemaCompatible) result.warnings.push('The database does not have the expected business and evidence columns. No schema changes were attempted.');
  } catch {
    result.schemaCompatible = false;
    result.warnings.push('The supplied database could not be inspected safely in read-only mode. No database was created or migrated.');
  } finally {
    db?.close();
  }
  return result;
}

async function main(): Promise<void> {
  let options: ReturnType<typeof args>;
  try {
    options = args(process.argv.slice(2));
  } catch {
    console.log(JSON.stringify({ status: 'invalid_arguments', readyForOperations: false,
      usage: 'ts-node scripts/local-ai-doctor.ts [--db existing-database-path] [--model name:tag]' }, null, 2));
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(JSON.stringify({ usage: 'ts-node scripts/local-ai-doctor.ts [--db existing-database-path] [--model name:tag]',
      defaultModel: 'bmf-owner:v1', endpoint: ENDPOINT, databaseDefault: null,
      readOnly: true, startsServices: false, downloadsModels: false, sendsMessages: false }, null, 2));
    return;
  }
  const asOf = todayIST();
  const source = sourceStatus();
  const database = databaseStatus(options.db, asOf);
  const model = await modelStatus(options.model);
  const diagnosticsHealthy = source.sourceCompatibilityReady && database.schemaCompatible && model.localWeightsReady;
  console.log(JSON.stringify({
    status: diagnosticsHealthy ? 'diagnostics_passed' : 'requirements_missing', asOf, timezone: 'Asia/Kolkata',
    readOnly: true, sourceCompatibilityReady: source.sourceCompatibilityReady,
    readyForOperations: false,
    operationalReadinessReason: 'This metadata-only doctor cannot establish current-source completeness, approved reconciliation, or passing model and workflow evaluations.',
    source, model, database,
    warnings: [...source.warnings, ...model.warnings, ...database.warnings, ...(database.freshness?.warnings ?? [])]
  }, null, 2));
  process.exitCode = diagnosticsHealthy ? 0 : 1;
}

main().catch(() => {
  console.log(JSON.stringify({ status: 'diagnostic_failed', readyForOperations: false,
    error: 'Local diagnostics could not complete; no operational actions were requested.' }, null, 2));
  process.exitCode = 1;
});
