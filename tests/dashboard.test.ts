import * as XLSX from 'xlsx';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as http from 'http';
import { AddressInfo } from 'net';
import { openDb, BusinessDb } from '../src/business/db';
import { insertGroupMessage, processGroupMessages } from '../src/business/groupUpdates';
import { startDashboard } from '../src/dashboard/dashboard';
import { GroupUpdatesScheduler } from '../src/scheduler/groupUpdates';

const SHEET_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bmf-sheets-'));

const TODAY = '2026-07-14';
const daylistCode='DL1:aaaaaaaa-0000-4000-a111-000000000000:Kitchen';

it('exports a scoped, read-only Daylist snapshot only on confirmed same-origin requests', async()=>{
  const url=base+'/api/daylist/export';
  const send=(origin:string,confirmed:boolean)=>fetch(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({confirmed,code:daylistCode})});
  expect((await send('https://another.invalid',true)).status).toBe(403);
  expect((await send(base,false)).status).toBe(400);
  const result=await send(base,true);
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  const info=await result.json();
  expect(info).toMatchObject({shop:'Kitchen',asOf:TODAY,preview:false,
    subscriptions:[{ref:1,status:'ACTIVE'}],balances:[{id:'500',paise:195000}],visits:[{id:'500',date:TODAY}]});
  expect(JSON.stringify(info)).not.toMatch(/9811110000|C-1|phone|address/i);
});

let db: BusinessDb;
let server: http.Server;
let base: string;

async function request(method: string, path: string, body?: unknown, origin = base): Promise<{ status: number; json: any }> {
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const text = await response.text();
  return { status: response.status, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
}

beforeEach(async () => {
  db = openDb(':memory:');
  db.prepare(`INSERT INTO customers (id, name, phones, address, zone)
              VALUES ('500', 'Dash Customer', '9811110000', 'C-1', 'Zone A')`).run();
  db.prepare(`INSERT INTO subscriptions (id, customer_id, package_name, pack_amount, frequency, day, status)
              VALUES (1, '500', 'Joy', 1950, 'WEEKLY', 'Tuesday', 'ACTIVE')`).run();
  db.prepare(`INSERT INTO cycles (id, subscription_id, deliveries_planned, pack_amount, per_delivery_revenue, payment_status, collect)
              VALUES (1, 1, 4, 1950, 487.5, 'PENDING', 1950)`).run();
  db.prepare(`INSERT INTO deliveries (cycle_id, seq, planned_date, status) VALUES (1, 1, ?, 'PLANNED')`).run(TODAY);

  const scheduler = new GroupUpdatesScheduler({ db, delSheetDir: SHEET_DIR, today: () => TODAY });
  server = startDashboard({
    db,
    answer: async question => `echo: ${question}`,
    port: 0, // ephemeral
    delSheetDir: SHEET_DIR,
    today: () => TODAY,
    inputMode: 'dashboard',
    manualUpdates: {
      stage: text => insertGroupMessage(db, 'dashboard', text, '2026-07-14T10:00:00.000Z'),
      apply: () => scheduler.runOnce()
    }
  });
  await new Promise<void>(resolve => server.on('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  db.close();
});

afterAll(() => {
  fs.rmSync(SHEET_DIR, { recursive: true, force: true });
});

describe('owner dashboard', () => {
  it('supports assisted review through the preparation page and API', async () => {
    const page = await request('GET','/prepare');
    expect(page.status).toBe(200);
    const script = String(page.json).match(/<script>([\s\S]*)<\/script>/)![1];
    expect(() => new Function(script)).not.toThrow();
    expect((await request('POST','/api/preparation/enable',{})).status).toBe(200);
    await request('POST','/api/updates',{text:'Hold Dash Customer'});
    await request('POST','/api/preparation/stage',{date:TODAY});
    const draft=await request('GET','/api/preparation?date='+TODAY);
    expect(draft.json.pending).toBe(1);
    expect(draft.json.freshness.asOf).toBe(TODAY);
    expect(draft.json.freshness.warnings.length).toBeGreaterThan(0);
    expect((await request('POST','/api/preparation/finalize',{date:TODAY,token:draft.json.token})).status).toBe(409);
    const proposal=draft.json.proposals[0];
    expect((await request('POST','/api/preparation/proposals/'+proposal.id,{decision:'APPLY',reason:'Pooja confirmed',effectiveDate:TODAY})).status).toBe(200);
    const reviewed=await request('GET','/api/preparation?date='+TODAY);
    expect(reviewed.json.rows).toHaveLength(0);
    const final=await request('POST','/api/preparation/finalize',{date:TODAY,token:reviewed.json.token});
    expect(final.status).toBe(200);
    const download=await fetch(base+'/api/preparation/final/'+final.json.id);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toContain('FINAL-v1');
  });
  it('labels snapshot pages and final downloads as previews', async () => {
    const preview = startDashboard({ db, answer: async () => '', port: 0, today: () => TODAY, previewMode: true });
    try {
      await new Promise<void>(resolve => preview.on('listening', resolve));
      const origin = `http://127.0.0.1:${(preview.address() as AddressInfo).port}`;
      for (const url of ['/', '/prepare']) {
        expect(String((await request('GET', url, undefined, origin)).json)).toContain('PREVIEW — isolated data copy');
      }
      await request('POST', '/api/preparation/enable', {}, origin);
      const draft = await request('GET', '/api/preparation?date=' + TODAY, undefined, origin);
      const final = await request('POST', '/api/preparation/finalize', { date: TODAY, token: draft.json.token }, origin);
      const download = await fetch(origin + '/api/preparation/final/' + final.json.id);
      expect(download.headers.get('content-disposition')).toContain('PREVIEW-delivery-');
    } finally {
      await new Promise<void>(resolve => preview.close(() => resolve()));
    }
  });
  it('serves the page and the overview numbers', async () => {
    const page = await request('GET', '/');
    expect(page.status).toBe(200);
    expect(String(page.json)).toContain('Bring My Flowers');
    expect(String(page.json)).toContain('Pending payments');
    expect(String(page.json)).toContain('status-banner');

    const manifest = await request('GET', '/manifest.webmanifest');
    expect(manifest.status).toBe(200);
    expect(manifest.json.name).toBe('Bring My Flowers');
    expect(manifest.json.display).toBe('standalone');

    const overview = await request('GET', '/api/overview');
    expect(overview.status).toBe(200);
    expect(overview.json.today).toMatchObject({ date: TODAY, count: 1 });
    expect(overview.json.pendingCollections).toBe(1950);
  });

  it('lists deliveries and collections', async () => {
    const deliveries = await request('GET', `/api/deliveries?date=${TODAY}`);
    expect(deliveries.json.deliveries[0]).toMatchObject({ id: '500', name: 'Dash Customer', collect: 1950 });

    const collections = await request('GET', '/api/collections');
    expect(collections.json.total).toBe(1950);
    expect(collections.json.debtors[0].name).toBe('Dash Customer');
  });

  it('shows escalated messages in review and resolves them once', async () => {
    const messageId = insertGroupMessage(db, 'staff', 'Pink lilies', '2026-07-14T10:00:00.000Z', { externalMessageId: 'fixture-review-source' });
    await processGroupMessages(db, TODAY);

    const review = await request('GET', '/api/review');
    expect(review.json.items).toHaveLength(1);
    const id = review.json.items[0].id;

    const decision = { reason: '  Confirmed a context-only message; no order change required  ', evidenceRef: ' fixture-review-source ' };
    const resolved = await request('POST', `/api/review/${id}/resolve`, decision);
    expect(resolved.status).toBe(200);
    expect(resolved.json.resolved).toBe(true);
    expect((await request('POST', `/api/review/${id}/resolve`, decision)).json).toMatchObject({ resolved: false, alreadyResolved: true, auditId: resolved.json.auditId });
    expect((await request('POST', `/api/review/${id}/resolve`, { ...decision, reason: 'Different decision' })).status).toBe(409);
    expect((await request('GET', '/api/review')).json.items).toHaveLength(0);
    const audits = db.prepare('SELECT * FROM group_corrections').all() as any[];
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ id: resolved.json.auditId, message_id: messageId, correction_type: 'REVIEW_RESOLUTION', target_id: String(id), reason: decision.reason.trim() });
    expect(JSON.parse(audits[0].before_json)).toMatchObject({ message_text: 'Pink lilies', external_message_id: 'fixture-review-source', resolved_at: null });
    const resolvedAt = (db.prepare('SELECT resolved_at FROM group_update_log WHERE id=?').get(id) as any).resolved_at;
    expect(JSON.parse(audits[0].after_json)).toMatchObject({ reviewId: id, messageId, resolvedAt, evidenceRef: decision.evidenceRef.trim(), resolutionChannel: 'owner-console' });
    expect(db.prepare('SELECT message_text FROM group_messages WHERE id=?').get(messageId)).toEqual({ message_text: 'Pink lilies' });
    expect(db.prepare('SELECT status FROM subscriptions').get()).toEqual({ status: 'ACTIVE' });
    expect(db.prepare('SELECT collect FROM cycles').get()).toEqual({ collect: 1950 });
  });

  it('requires bounded text reasons and references before resolving a review item', async () => {
    insertGroupMessage(db, 'fixture-staff', 'Unclear fixture update', '2026-07-14T10:00:00Z');
    await processGroupMessages(db, TODAY);
    const id = (await request('GET', '/api/review')).json.items[0].id;
    for (const body of [undefined, {}, {reason:'',evidenceRef:'ref'}, {reason:'   ',evidenceRef:'ref'},
      {reason:42,evidenceRef:'ref'}, {reason:'Checked',evidenceRef:{}}, {reason:'Checked',evidenceRef:''},
      {reason:'x'.repeat(1001),evidenceRef:'ref'}, {reason:'Checked',evidenceRef:'x'.repeat(1001)}]) {
      expect((await request('POST', `/api/review/${id}/resolve`, body)).status).toBe(400);
    }
    for (const invalid of ['0', '-1', `${id}extra`, '9007199254740992']) {
      expect((await request('POST', `/api/review/${invalid}/resolve`, {reason:'Checked',evidenceRef:'ref'})).status).toBe(400);
    }
    expect((await request('POST', '/api/review/99999/resolve', {reason:'Checked',evidenceRef:'ref'})).status).toBe(404);
    expect((await request('GET', '/api/review')).json.items).toHaveLength(1);
    expect(db.prepare('SELECT count(*) n FROM group_corrections').get()).toEqual({n:0});
  });

  it('rolls back the audit if saving the resolution fails', async () => {
    insertGroupMessage(db, 'fixture-staff', 'Unclear fixture update', '2026-07-14T10:00:00Z');
    await processGroupMessages(db, TODAY);
    const id = (await request('GET', '/api/review')).json.items[0].id;
    db.exec("CREATE TRIGGER fixture_resolution_failure BEFORE UPDATE OF resolved_at ON group_update_log BEGIN SELECT RAISE(ABORT,'fixture write failure'); END;");
    const result = await request('POST', `/api/review/${id}/resolve`, {reason:'Checked fixture',evidenceRef:'fixture-reference'});
    expect(result.status).toBe(500);
    expect(result.json.error).toMatch(/not cleared/);
    expect(db.prepare('SELECT resolved_at FROM group_update_log WHERE id=?').get(id)).toEqual({resolved_at:null});
    expect(db.prepare('SELECT count(*) n FROM group_corrections').get()).toEqual({n:0});
    expect((await request('GET', '/api/review')).json.items).toHaveLength(1);
  });

  it('cannot use the legacy resolution endpoint to clear pending assisted proposals', async () => {
    await request('POST','/api/preparation/enable',{});
    await request('POST','/api/updates',{text:'Hold Dash Customer'});
    await request('POST','/api/preparation/stage',{date:TODAY});
    const id=(await request('GET','/api/review')).json.items[0].id;
    const result=await request('POST',`/api/review/${id}/resolve`,{reason:'Attempted shortcut',evidenceRef:'fixture-source'});
    expect(result.status).toBe(409);
    expect(result.json.error).toMatch(/Prepare sheet/);
    expect(db.prepare('SELECT status FROM delivery_proposals').get()).toEqual({status:'PENDING'});
    expect(db.prepare('SELECT count(*) n FROM group_corrections').get()).toEqual({n:0});
  });

  it('shows blank legacy resolutions as pending and exposes usable resolution form fields', async () => {
    insertGroupMessage(db,'fixture-staff','Unclear fixture update','2026-07-14T10:00:00Z');await processGroupMessages(db,TODAY);
    db.prepare("UPDATE group_update_log SET resolved_at='' WHERE escalated=1").run();
    expect((await request('GET','/api/review')).json.items).toHaveLength(1);
    const page=String((await request('GET','/')).json);
    expect(page).toContain('What resolved this update?');
    expect(page).toContain('Checked source reference');
    expect(page).toContain('maxlength="1000" required');
    const script=page.match(/<script>([\s\S]*)<\/script>/)![1];
    expect(()=>new Function(script)).not.toThrow();
  });

  it('answers chat through the provided chain and validates input', async () => {
    const chat = await request('POST', '/api/chat', { question: 'how are sales?' });
    expect(chat.json.answer).toBe('echo: how are sales?');
    expect((await request('POST', '/api/chat', {})).status).toBe(400);
    expect((await request('POST', '/api/chat', { question: 'x'.repeat(2001) })).status).toBe(400);
  });

  it('accepts bounded user-question history and returns the evidence for the reply', async () => {
    const answerDetailed = vi.fn(async (_q: string, _today: string, _history?: readonly string[]) => ({
      answer: '1 delivery', mode: 'ollama', sources: ['Delivery schedule']
    }));
    const detailed = startDashboard({ db, answer: async () => '', answerDetailed, port: 0, today: () => TODAY });
    try {
      await new Promise<void>(resolve => detailed.on('listening', resolve));
      const origin = `http://127.0.0.1:${(detailed.address() as AddressInfo).port}`;
      const history = ['How many deliveries today?'];
      const question = 'And tomorrow?';
      const chat = await request('POST', '/api/chat', { question, history }, origin);
      expect(chat.json).toMatchObject({ answer: '1 delivery', sources: ['Delivery schedule'], mode: 'ollama' });
      expect(answerDetailed).toHaveBeenCalledWith(question, TODAY, history);
      const original = 'Preview:   Hold Dash Customer\n  ';
      await request('POST', '/api/chat', { question: original }, origin);
      expect(answerDetailed).toHaveBeenCalledWith(original, TODAY, []);
      for (const invalid of [null, {}, [''], ['a', 'b', 'c'], ['a'.repeat(501)], [{ role: 'assistant', content: 'ok' }]]) {
        expect((await request('POST', '/api/chat', { question, history: invalid }, origin)).status).toBe(400);
      }
      expect(answerDetailed).toHaveBeenCalledTimes(2);
    } finally {
      await new Promise<void>(resolve => detailed.close(() => resolve()));
    }
  });

  it('reports health and connection status', async () => {
    const health = await request('GET', '/api/health');
    expect(health.status).toBe(200);
    expect(health.json).toMatchObject({ inputMode: 'dashboard', whatsappRequired: false, ok: true });
    expect(health.json).toHaveProperty('whatsappConnected');
    expect(health.json).toHaveProperty('linked');
    expect(health.json).toHaveProperty('phoneNumber');
  });

  it('accepts, applies, and clears a pasted update without WhatsApp', async () => {
    const staged = await request('POST', '/api/updates', { text: 'Hold Dash Customer payment not received' });
    expect(staged.status).toBe(201);
    expect(staged.json.staged).toBe(true);
    expect((await request('GET', '/api/overview')).json.stagedUpdates).toBe(1);

    const applied = await request('POST', '/api/updates/apply');
    expect(applied.status).toBe(200);
    expect(applied.json.processed).toBe(1);
    expect(applied.json.summary).toContain('1 message(s)');
    expect((db.prepare(`SELECT status FROM subscriptions WHERE customer_id = '500'`).get() as { status: string }).status)
      .toBe('HOLD');
    expect((await request('GET', '/api/overview')).json.stagedUpdates).toBe(0);
  });

  it('rejects empty or oversized pasted updates', async () => {
    expect((await request('POST', '/api/updates', { text: '  ' })).status).toBe(400);
    expect((await request('POST', '/api/updates', { text: 'x'.repeat(12001) })).status).toBe(400);
  });

  it('totals every debtor on the Money tab, not just the 25 listed', async () => {
    const insertCycle = db.prepare(`INSERT INTO cycles (subscription_id, pack_amount, payment_status, collect)
                                    VALUES (?, 100, 'PENDING', 100)`);
    for (let i = 0; i < 30; i++) {
      const id = `9${i}`;
      db.prepare(`INSERT INTO customers (id, name) VALUES (?, ?)`).run(id, `Debtor ${i}`);
      const sub = db.prepare(`INSERT INTO subscriptions (customer_id, status) VALUES (?, 'ACTIVE')`).run(id);
      insertCycle.run(sub.lastInsertRowid);
    }
    const money = await request('GET', '/api/collections');
    const overview = await request('GET', '/api/overview');
    expect(money.json.debtors).toHaveLength(25);
    expect(money.json.total).toBe(1950 + 30 * 100);
    expect(money.json.total).toBe(overview.json.pendingCollections);
  });

  it('refuses cross-site POSTs and foreign Host headers', async () => {
    const forged = await fetch(`${base}/api/updates/apply`, { method: 'POST', headers: { Origin: 'https://evil.example' } });
    expect(forged.status).toBe(403);
    const forgedPreparation = await fetch(`${base}/api/preparation/enable`, { method: 'POST', headers: { Origin: 'https://evil.example' } });
    expect(forgedPreparation.status).toBe(403);
    expect((await request('GET', '/api/preparation')).json.enabled).toBe(false);

    const sameSite = await fetch(`${base}/api/updates/apply`, { method: 'POST', headers: { Origin: base } });
    expect(sameSite.status).not.toBe(403);

    const rebound = await new Promise<number>((resolve, reject) => {
      http.get(`${base}/api/overview`, { headers: { Host: 'attacker.example' } }, res => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on('error', reject);
    });
    expect(rebound).toBe(403);
  });

  it('treats a malformed session cookie as signed out instead of failing every route', async () => {
    vi.stubEnv('CONSOLE_PASSWORD', 'secret');
    const guarded = startDashboard({ db, answer: async q => q, port: 0, today: () => TODAY, inputMode: 'dashboard' });
    try {
      await new Promise<void>(resolve => guarded.on('listening', resolve));
      const port = (guarded.address() as AddressInfo).port;
      const response = await fetch(`http://127.0.0.1:${port}/api/overview`, { headers: { Cookie: 'bmf_session=%E0%A4%A' } });
      expect(response.status).toBe(401);
    } finally {
      vi.unstubAllEnvs();
      await new Promise<void>(resolve => guarded.close(() => resolve()));
    }
  });
});

it('stages a retried update exactly once, even across simultaneous posts', async () => {
  const body = { requestId: 'manual-123456789', text: 'Please check delivery for Dash Customer' };
  const results = await Promise.all(Array.from({ length: 12 }, () => request('POST', '/api/updates', body)));
  expect(results.filter(r => r.status === 201)).toHaveLength(1);
  expect(new Set(results.map(r => r.json.id)).size).toBe(1);
  expect((await request('POST', '/api/updates', { ...body, text: 'different' })).status).toBe(409);
  expect(db.prepare('SELECT COUNT(*) AS n FROM group_messages').get()).toEqual({ n: 1 });
});

it('rejects malformed or impossible dates on both delivery endpoints', async () => {
  for (const endpoint of ['sheet', 'deliveries']) {
    for (const date of ['2026-02-29', 'not-a-date', '2026-13-05', '']) {
      expect((await request('GET', '/api/' + endpoint + '?date=' + date)).status).toBe(400);
    }
  }
});

it('holds a bouquet without an agreed price for review instead of entering zero', async () => {
  const text = 'Send tomorrow morning by 10 positively to TestWorkshop +919000000000\nH-9 Test Street\n2 oriental lilies';
  const response=await request('POST','/api/updates',{text,requestId:'missing-amount-1'});
  expect(response.status).toBe(201);
  expect((await request('POST','/api/updates/apply')).status).toBe(200);
  expect(db.prepare('SELECT count(*) n FROM one_time_orders').get()).toEqual({n:0});
  expect((await request('GET','/api/review')).json.items).toHaveLength(1);
});

it('takes a complete one-off order from the dashboard into the actual next-day spreadsheet', async () => {
  const text = 'Send tomorrow morning by 10 positively to TestWorkshop +919000000000\nH-9 Test Street\n2 oriental lilies\nAmount: INR 1350';
  const created = await request('POST', '/api/updates', { requestId: 'complete-order-1', text });
  expect(created.status).toBe(201);
  const run = await request('POST', '/api/updates/apply');
  expect(run.status).toBe(200);
  expect(db.prepare('SELECT customer_name,address,amount FROM one_time_orders').all())
    .toEqual([{ customer_name: 'TestWorkshop', address: 'H-9 Test Street', amount: 1350 }]);
  const sheet = await fetch(base + '/api/sheet?date=2026-07-15');
  expect(sheet.status).toBe(200);
  const workbook = XLSX.read(Buffer.from(await sheet.arrayBuffer()), { type: 'buffer' });
  const values = workbook.SheetNames.map(name => XLSX.utils.sheet_to_csv(workbook.Sheets[name])).join('\n');
  expect(values).toContain('TestWorkshop');
  expect(values).toContain('H-9 Test Street');
  expect(values).toContain('2 oriental lilies');
  await request('POST', '/api/updates/apply');
  expect(db.prepare('SELECT COUNT(*) AS n FROM one_time_orders').get()).toEqual({ n: 1 });
});
