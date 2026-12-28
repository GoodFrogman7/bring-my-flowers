import express, { ErrorRequestHandler } from 'express';
import Sqlite from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { Vault } from '../local/vault';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { analyze, configure, InputError, Ledger, localDay, parseLedger, preview, supplyDeadline } from './ledger';
import { ask } from './agent';
import { page } from './page';

interface Space { id: string; name: string; version: number; current: string | null; previous: string | null }
function sample() {
  const date = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return localDay(d);
  };
  return Buffer.from([
    'Order ID,Client,Service,Status,Due date,Balance due',
    'B-201,Olive Cafe,Weekly stems,Preparing,' + date(-2) + ',48.00',
    'B-202,Studio Vale,Front desk bouquet,Delivered,' + date(-1) + ',0',
    'B-203,Marlow Hotel,Lobby arrangement,Out for delivery,' + date(0) + ',135.00',
    'B-204,Fern Books,Opening night,Confirmed,' + date(2) + ',65.50',
    'B-205,Olive Cafe,Table arrangements,Confirmed,,0',
    'B-206,June Hall,Event flowers,Delivered,' + date(-3) + ',90.00'
  ].join('\n'));
}

export function buildStudio(directory: string): {app:express.Express;db:{close():void}} {
  const vault = new Vault<Sqlite.Database>({
    app:'studio', directory, legacy:'studio.sqlite', tables:['spaces'],
    fresh: () => {
      const db = new Sqlite(':memory:');
      db.exec('CREATE TABLE spaces (id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, version INTEGER DEFAULT 0, current TEXT, previous TEXT)');
      return db;
    },
    readonly: path => new Sqlite(path,{readonly:true,fileMustExist:true})
  });
  function authorized(req: express.Request) {
    const db = vault.access(req.get('x-bmf-session'));
    if (!db) throw new InputError('Vault locked. Open it again before continuing.', 401);
    return db;
  }
  const find = (db:Sqlite.Database, id: string) => {
    const space = db.prepare('SELECT * FROM spaces WHERE id=?').get(id) as Space | undefined;
    if (!space) throw new InputError('Choose a business from this device.', 404);
    return space;
  };
  const details = ({ id, name, version, current, previous }: Space) => {
    const ledger: Ledger | null = current && JSON.parse(current);
    return { id, name, version, undo: !!previous, file: ledger && preview(ledger), report: ledger && analyze(ledger) };
  };
  function checkVersion(space: Space, value: unknown) {
    if (String(space.version) !== value) throw new InputError('This business changed in another tab. Refresh and review the latest data.', 409);
  }
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = req.get('host');
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    if (host !== '127.0.0.1:' + req.socket.localPort || (req.get('origin') && req.get('origin') !== 'http://' + host) ||
      (req.method !== 'GET' && req.get('x-studio') !== 'local')) {
      throw new InputError('Open this workspace at its local address.', 403);
    }
    next();
  });
  app.get('/', (_, res) => res.type('html').send(page));
  app.get('/studio.js', (_, res) => res.type('js').sendFile(join(__dirname, 'studio.js')));
  app.get('/unlock.js', (_, res) => res.type('js').sendFile(join(__dirname, '../local/unlock.js')));
  app.post('/vault', express.json({limit:'4kb'}), (req,res) => {
    if (!req.is('application/json')) throw new InputError('Use JSON.',400);
    const reply=vault.command(req.body,req.get('x-bmf-session'));
    res.status(reply.status).json(reply.data);
  });
  app.get('/api/spaces', (req, res) => res.json(authorized(req).prepare('SELECT id,name FROM spaces ORDER BY name COLLATE NOCASE').all()));
  app.use(express.json({ limit: '3mb' }));
  app.post('/api/spaces', (req, res) => {
    const db = authorized(req);
    const name = String(req.body?.name ?? '').trim();
    if (!name || name.length > 80) throw new InputError('Enter a business name up to 80 characters.');
    const id = randomUUID();
    if (!db.prepare('INSERT OR IGNORE INTO spaces(id,name) VALUES(?,?)').run(id, name).changes) {
      throw new InputError('A business with that name already exists.', 409);
    }
    vault.save(db);
    res.status(201).json({ id, name });
  });
  const router = express.Router({ mergeParams: true });
  app.use('/api/spaces/:id', (req, res, next) => {
    res.locals.space = find(authorized(req), req.params.id);
    if (req.method !== 'GET') checkVersion(res.locals.space, req.get('x-version'));
    next();
  }, router);
  router.get('/', (_, res) => res.json(details(res.locals.space)));
  router.get('/export', (_, res) => {
    const { name, current } = res.locals.space;
    if (!current) throw new InputError('Import data before exporting.');
    res.attachment('business-records.json').json({ name, ...JSON.parse(current) });
  });
  router.post('/preview', express.raw({ type: 'text/csv', limit: '2mb' }), (req, res) => {
    const db = authorized(req);
    const space = find(db, res.locals.space.id);
    checkVersion(space, req.get("x-version"));
    const demo = req.query.demo === '1';
    if (!demo && (!Buffer.isBuffer(req.body) || typeof req.query.name !== 'string')) throw new InputError('Choose a CSV file.');
    const ledger = demo ? parseLedger('Sample flower orders.csv', sample()) : parseLedger(String(req.query.name), req.body);
    if (demo) ledger.rules.currency = 'USD';
    if (space.current && !demo) {
      const old: Ledger = JSON.parse(space.current);
      if (JSON.stringify(ledger.headers) === JSON.stringify(old.headers)) {
        const seen = new Set(ledger.rows.map(r => r.cells[ledger.headers.indexOf(old.rules.map.stage)]));
        const known = new Set(old.rows.map(r => r.cells[old.headers.indexOf(old.rules.map.stage)]));
        if (seen.size <= 60 && [...seen].every(stage => stage?.length <= 100 || !stage)) {
          configure(ledger, { ...old.rules,
            closed: [...seen].filter(s => old.rules.closed.includes(s) || (!known.has(s) && ledger.rules.closed.includes(s))),
            steps: old.rules.steps?.filter(s => seen.has(s.stage)) });
        }
      }
    }
    // The browser keeps the file until confirmation. Nothing from a preview is written to SQLite.
    res.json(preview(ledger));
  });
  router.post('/save', (req, res) => {
    const db = authorized(req);
    const space = find(db, res.locals.space.id);
    checkVersion(space, req.get("x-version"));
    const demo = req.query.demo === '1';
    const ledger: Ledger = demo ? parseLedger('Sample flower orders.csv', sample()) :
      typeof req.body?.file === 'string' ? parseLedger(String(req.query.name), Buffer.from(req.body.file, 'base64')) :
      space.current ? JSON.parse(space.current) : null;
    if (!ledger || ledger.digest !== req.get('x-digest')) throw new InputError('The source changed. Preview it again.', 409);
    configure(ledger, req.body?.rules);
    if (space.current && JSON.parse(space.current).digest === ledger.digest) {
      const old = JSON.parse(space.current);
      if (old.rules.map.due === req.body?.rules?.map?.due && old.dueOverrides) ledger.dueOverrides = old.dueOverrides;
    }
    const current = JSON.stringify(ledger);
    if (current !== space.current) {
      const result = db.prepare('UPDATE spaces SET previous=current, current=?, version=version+1 WHERE id=? AND version=?')
        .run(current, space.id, space.version);
      if (!result.changes) throw new InputError('Another tab saved changes. Refresh the page.', 409);
      vault.save(db);
    }
    res.json(details(find(db,space.id)));
  });
  router.post('/deadline', (req, res) => {
    const db = authorized(req);
    const space: Space = res.locals.space;
    if (!space.current) throw new InputError('Choose an imported file.');
    const ledger = supplyDeadline(JSON.parse(space.current), req.body?.row, req.body?.day);
    const result = db.prepare('UPDATE spaces SET previous=current, current=?, version=version+1 WHERE id=? AND version=?')
      .run(JSON.stringify(ledger), space.id, space.version);
    if (!result.changes) throw new InputError('Refresh to see the current records.', 409);
    vault.save(db);
    res.json(details(find(db,space.id)));
  });
  router.post('/undo', (req, res) => {
    const db = authorized(req);
    const space: Space = res.locals.space;
    if (!space.previous) throw new InputError('No previous version to restore.');
    if (!db.prepare('UPDATE spaces SET current=previous, previous=NULL, version=version+1 WHERE id=? AND version=?').run(space.id, space.version).changes) throw new InputError('Refresh to see the current records.', 409);
    vault.save(db);
    res.json(details(find(db,space.id)));
  });
  router.post('/ask', (req, res) => {
    const space: Space = res.locals.space;
    if (!space.current) throw new InputError('Import your records first.');
    res.json(ask(JSON.parse(space.current), req.body?.question));
  });
  router.delete('/', (req, res) => {
    const db = authorized(req);
    const space: Space = res.locals.space;
    if (req.body?.name !== space.name) throw new InputError('Enter the exact business name to confirm deletion.');
    if (!db.prepare('DELETE FROM spaces WHERE id=? AND version=?').run(space.id, space.version).changes) throw new InputError('Refresh before deleting.', 409);
    vault.save(db);
    res.json({ ok: true });
  });
  const handleError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof InputError) res.status(err.status).json({ error: err.message });
    else if (err.status === 413) res.status(413).json({ error: 'The file is too large. Use a CSV under 2 MB.' });
    else if (err.status === 400) res.status(400).json({ error: 'Check the request format.' });
    else res.status(500).json({ error: 'Could not process the request. Refresh to check the last saved version.' });
  };
  app.use(handleError);
  return { app, db: vault };
}

if (require.main === module) {
  const directory = process.env.BMF_STUDIO_DIR || join(homedir(), '.bring-my-flowers');
  const port = Number(process.env.BMF_STUDIO_PORT || 4317);
  const { app, db } = buildStudio(directory);
  const server = app.listen(port, '127.0.0.1', () => console.log('Open http://127.0.0.1:' + port + ' • Local owner studio'));
  server.once('error', () => {
    db.close();
    console.error('Could not open the studio. Check BMF_STUDIO_PORT or close the other instance.');
    process.exitCode = 1;
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => db.close()));
}
