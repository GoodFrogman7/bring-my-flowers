/** Isolated shop preview: local model, copied database, assisted review, no sends. */
import Database from 'better-sqlite3';
import { once } from 'events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { join, resolve } from 'path';
import { spawnSync } from 'child_process';

async function main(): Promise<void> {
  const repo = resolve(__dirname, '..');
  const args = process.argv.slice(2);
  const resume = args.length === 1 && args[0] === '--resume';
  const create = args.length === 2 && args[0] === '--source-db';
  if (!resume && !create) throw new Error('Use --source-db PATH for the first preview, or --resume for the existing copy.');
  const head = spawnSync('git', ['merge-base', '--is-ancestor', '2fb1b9805757d160d37913b3bfb6af107c917d7d', 'HEAD'],
    { cwd: repo, windowsHide: true, timeout: 5000 });
  if (head.status !== 0) throw new Error('Recover and integrate the exact owner-agent branch before starting this preview.');

  const runtime = join(repo, '.local-ai', 'shop-preview');
  const databasePath = join(runtime, 'business.db');
  const manifestPath = join(runtime, 'snapshot.json');
  if (create) {
    if (existsSync(runtime)) throw new Error('A preview already exists. Use --resume; the existing copy will not be overwritten.');
    const sourcePath = resolve(args[1]);
    const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
    try {
      source.pragma('query_only = ON');
      mkdirSync(runtime, { recursive: true });
      await source.backup(databasePath);
      writeFileSync(manifestPath, JSON.stringify({
        createdAt: new Date().toISOString(), sourcePath, mode: 'isolated-preview',
        sourceCommit: '2fb1b9805757d160d37913b3bfb6af107c917d7d',
        beforeSchemaSha256: createHash('sha256').update(readFileSync(databasePath)).digest('hex')
      }, null, 2) + '\n', { flag: 'wx' });
    } finally { source.close(); }
  } else if (!existsSync(databasePath) || !existsSync(manifestPath)) {
    throw new Error('No completed preview snapshot exists. Create it with --source-db first.');
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.mode !== 'isolated-preview' || !manifest.createdAt) throw new Error('Invalid preview manifest.');

  // All following application imports run without the production .env or sessions.
  process.chdir(runtime);
  Object.assign(process.env, {
    LLM_PROVIDER: 'ollama', OLLAMA_ENDPOINT: 'http://127.0.0.1:11434',
    OLLAMA_MODEL: 'bmf-owner:v1', OLLAMA_KEEP_ALIVE: '5m',
    BUSINESS_TRANSPORT: 'dashboard', BUSINESS_USE_OLLAMA: '0',
    GROUP_SHEET_SEND: '0', GROUP_NIGHTLY_SUMMARY: '0', OWNER_SHEET_DM: '0',
    GROUP_POSTING_PAUSED: '1', CONSOLE_PASSWORD: '', LOG_LEVEL: 'warn'
  });
  // The dedicated owner model uses automatic GPU placement on this machine.
  delete process.env.OLLAMA_NUM_GPU;
  const { openDb } = await import('../src/business/db');
  const { GroupAssistant } = await import('../src/business/groupAssistant');
  const { LocalOllama } = await import('../src/llm/localOllama');
  const { startDashboard } = await import('../src/dashboard/dashboard');
  const { enableAssistedReview } = await import('../src/business/preparation');
  const { GroupUpdatesScheduler } = await import('../src/scheduler/groupUpdates');
  const { insertGroupMessage } = await import('../src/business/groupUpdates');
  const { DashboardMessageSender } = await import('../src/bot/dashboardSender');
  const { getSourceFreshness } = await import('../src/business/deliveryEvidence');
  const { todayIST } = await import('../src/business/dates');

  // Additive tables are safe in the copy; historical booking-date rewrites are skipped.
  const db = openDb(databasePath, { dataMigrations: false });
  enableAssistedReview(db);
  const sheets = join(runtime, 'sheets');
  mkdirSync(sheets, { recursive: true });
  const localModel = new LocalOllama('http://127.0.0.1:11434', 'bmf-owner:v1');
  const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'local-preview', localModel, delSheetDir: sheets });
  const scheduler = new GroupUpdatesScheduler({ db, delSheetDir: sheets, groupPostingPaused: true });
  const freshness = getSourceFreshness(db, todayIST());
  const server = startDashboard({
    db, port: 8789, inputMode: 'dashboard', previewMode: true, delSheetDir: sheets,
    sessionPath: join(runtime, 'no-whatsapp-session'),
    qaMode: `Local Ollama · bmf-owner:v1 · preview copy made ${manifest.createdAt.slice(0, 10)}`,
    answer: (question, date) => assistant.answer(question, date),
    answerDetailed: (question, date, history) => assistant.answerDetailed(question, date, history),
    manualUpdates: {
      stage: text => insertGroupMessage(db, 'local-preview', text, new Date().toISOString()),
      apply: () => scheduler.runOnce()
    }
  });
  // There is deliberately no scheduler.start(), bot startup, or messaging transport.
  await once(server, 'listening');
  writeFileSync(join(runtime, 'server.pid'), String(process.pid));
  console.log('Local AI preview: http://127.0.0.1:8789');
  console.log('Prepare and review: http://127.0.0.1:8789/prepare');
  console.log('All changes stay in the preview copy. The original database is not connected.');
  console.log(JSON.stringify({ sourceFreshness: freshness, snapshotCreatedAt: manifest.createdAt }, null, 2));
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => { db.close(); process.exitCode = 0; });
    server.closeIdleConnections();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Local AI preview could not start');
  process.exitCode = 1;
});
