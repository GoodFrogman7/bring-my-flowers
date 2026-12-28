import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildStudio } from '../src/studio/server';
import { analyze, configure, parseLedger, supplyDeadline } from '../src/studio/ledger';
import { ask } from '../src/studio/agent';

const csv = 'Job ID,Client,Service,Status,Due Date,Balance\r\n' +
  'A,"West, Café","Fix ""broken""\nunit",Waiting,2026-12-26,"1,199.20"\r\n' +
  'B,Rivers,Window,Done,2026-12-20,0.10\r\nC,Kent,Seat,Open,2026-02-29,12.50';
const from = (text = csv) => parseLedger('repair orders.csv', Buffer.from(text));
function ready() {
  const ledger = from();
  return configure(ledger, { ...ledger.rules, currency: 'USD', steps: [{ stage: 'Waiting', action: 'check parts' }] });
}
const today = '2026-12-27';

describe('owner data checks', () => {
  it('respects quotes, row numbers, exact cents and local calendar days', () => {
    const ledger = ready();
    const report = analyze(ledger, today);
    expect(report.records[0]).toMatchObject({ row: 2, customer: 'West, Café', item: 'Fix "broken"\nunit', step: 'check parts' });
    expect(report.summary).toMatchObject({ open: 2, late: 1, outstanding: 121180, reviews: 1 });
    expect(ask(ledger, 'What’s next?', today).message).toContain('check parts');
    expect(ask(ledger, 'Who owes money?', today).rows).toEqual([2, 3, 4]);
    expect(ask(ledger, 'West, Café', today).rows).toEqual([2]);
    expect(ask(ledger, 'Show workflow', today).message).toContain('Done (1) closed');
    expect(ask(ledger, 'overdue', today).rows).toEqual([2]);
    expect(report.gaps[0]).toContain('When is C due?');
    expect(() => supplyDeadline(ledger, 4, '2026-13-02')).toThrow();
    supplyDeadline(ledger, 4, today);
    expect(ask(ledger, 'due today', today).rows).toEqual([4]);
    expect(ledger.rows[2].cells[4]).toBe('2026-02-29');
    expect(analyze(ledger, today).summary.reviews).toBe(0);
  });
  it('excludes duplicate IDs and bad balances instead of adding them', () => {
    const ledger = from('ID,Balance,Status\n1,50,Done\n1,50,Done\n2,€1,New\n3,1.234,New\n4,0.20,New\n5,0.10,New');
    configure(ledger, { ...ledger.rules, currency: 'EUR' });
    expect(analyze(ledger, today).summary).toMatchObject({ outstanding: 30, missingBalance: 4, reviews: 4 });
    const onlyUnknown = from('ID,Balance\n1,N/A');
    configure(onlyUnknown, { ...onlyUnknown.rules, currency: 'USD' });
    expect(analyze(onlyUnknown).summary.outstanding).toBeNull();
    expect(ask(onlyUnknown, 'Who owes money?').message).toContain('No reliable balance');
  });
  it('asks for missing fields and declines unsupported actions and financial claims', () => {
    const ledger = from('Customer,Total,Price\nTy,100,2');
    expect(analyze(ledger).summary).toMatchObject({ open: null, late: null, outstanding: null });
    expect(ask(ledger, 'What is outstanding?').message).toContain('column');
    expect(ask(ledger, 'Send a refund').message).toContain('No action');
    expect(ask(ledger, 'What is my profit?').message).toContain('cannot establish');
    expect(ask(ledger, 'overdue invoices').rows).toEqual([]);
    expect(ask(ledger, 'today').message).toContain('still open');
    expect(ask(ledger, 'weather').rows).toEqual([]);
  });
  it('does not return the business total for a single customer or a historical period', () => {
    const ledger = ready();
    expect(ask(ledger, 'How much does Kent owe?', today).message).toContain('$12.50');
    expect(ask(ledger, "Rivers's balance", today).rows).toEqual([3]);
    expect(ask(ledger, 'How much does Unknown owe?', today).rows).toEqual([]);
    expect(ask(ledger, 'Who owes money?', today).message).toContain('$1,211.80');
    expect(ask(ledger, 'Money owed last month?', today).rows).toEqual([]);
    expect(ask(ledger, 'What is due tomorrow?', '2026-12-25').rows).toEqual([2]);
    expect(ask(ledger, 'Due tomorrow', today).rows).toEqual([]);
  });
  it('does not invent an ID column or assume an ambiguous currency', () => {
    const ledger = from('ID,Order ID,Balance\n4,A,4.25');
    expect(ledger.rules.map.id).toBe('');
    expect(() => configure(ledger, ledger.rules)).toThrow(/currency/);
    expect(() => configure(ledger, { ...ledger.rules, currency: 'USD', map: { ...ledger.rules.map, stage: 'Balance' } })).toThrow(/once/);
  });
  it.each(['', 'Client,Total', 'ID,ID\n1,2', 'A,B\n1,2,3', 'A,B\n1,"two', 'A,B\n1,"abc"x', 'A,B\n1,2\0'])(
    'rejects bad CSV %s', value => expect(() => from(value)).toThrow()
  );
  it('supports the 5,000 row cap and rejects larger files', () => {
    const bulk = 'ID,Stage,Balance\n' + Array.from({ length: 5000 }, (_, i) => i + ',Pending,0.10').join('\n');
    const ledger = from(bulk);
    configure(ledger, { ...ledger.rules, currency: 'USD' });
    expect(analyze(ledger).summary.outstanding).toBe(50000);
    expect(() => from(bulk + '\n5001,New,1')).toThrow(/5,000/);
    expect(() => parseLedger('large.csv', Buffer.alloc(2097153))).toThrow(/2 MB/);
    expect(() => parseLedger('bad.csv', Buffer.from([255, 254]))).toThrow(/UTF-8/);
  });
});

describe('local server with a persistent encrypted vault', () => {
  let session = '';
  let server: Server, base: string, folder: string, studio: ReturnType<typeof buildStudio>;
  async function start() {
    studio = buildStudio(folder);
    server = studio.app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/spaces';
    const command=async (mode:string)=>await fetch(base.replace('/api/spaces','/vault'),{method:'POST',
      headers:{'x-studio':'local','content-type':'application/json'},
      body:JSON.stringify({mode,passphrase:'fixture only 876',confirm:'fixture only 876'})}).then(x=>x.json()) as any;
    const status=await command('status');
    session=(await command(status.exists?'open':'create')).token;
    expect(session).toHaveLength(64);
  }
  async function stop() {
    await new Promise<void>(resolve => server.close(() => resolve()));
    studio.db.close();
  }
  beforeEach(async () => { folder = mkdtempSync(join(tmpdir(), 'studio-')); await start(); });
  afterEach(async () => { await stop(); rmSync(folder, { recursive: true }); });
  async function post(path: string, body: any, version = 0, digest = '', method = 'POST') {
    const raw = typeof body === 'string';
    const response = await fetch(base + path, {
      method, headers: { 'x-bmf-session':session, 'x-studio': 'local', 'x-version': String(version), 'x-digest': digest,
        'content-type': raw ? 'text/csv' : 'application/json' },
      body: raw ? body : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() as any };
  }
  const create = async (name: string) => '/' + (await post('', { name })).data.id;
  const get = async (path: string) => await (await fetch(base + path,{headers:{'x-bmf-session':session}})).json() as any;
  const save = (space: string, version = 0, text = csv) => post(space + '/save?name=jobs.csv',
    { rules: ready().rules, file: Buffer.from(text).toString('base64') }, version, from(text).digest);

  it('previews without writing, commits, enforces version checks, reopens and rolls back', async () => {
    const one = await create('Repair');
    const two = await create('Catering');
    const preview = await post(one + '/preview?name=jobs.csv', csv);
    expect(preview.data.count).toBe(3);
    expect((await get(one)).file).toBeNull();
    const writes = await Promise.all(Array.from({ length: 10 }, () => save(one)));
    expect(writes.filter(x => x.status === 200)).toHaveLength(1);
    expect(writes.filter(x => x.status === 409)).toHaveLength(9);
    expect((await save(one, 1)).data.version).toBe(1);
    expect((await post(one + '/deadline', { row: 4, day: '2027-01-10' }, 1)).data.version).toBe(2);
    expect((await save(one, 2)).data.version).toBe(2);
    expect((await get(two)).file).toBeNull();
    expect((await post(two + '/ask', { question: 'Rivers' })).status).toBe(400);
    await stop();
    await start();
    expect((await get(one)).report.records[2]).toMatchObject({ day: '2027-01-10', supplied: true });
    expect((await post(one + '/ask', { question: 'A' }, 2)).data.message).toContain('check parts');
    expect((await get(one + '/export')).rows[0].cells[0]).toBe('A');
    const update = csv.replace('West, Café', 'New customer');
    expect((await post(one + '/preview?name=next.csv', update, 2)).data.rules.steps).toEqual(ready().rules.steps);
    expect((await save(one, 2, update)).data.report.records[2].supplied).toBe(false);
    expect((await post(one + '/undo', {}, 3)).data.report.records[0].customer).toBe('West, Café');
    expect((await post(one, { name: 'Catering' }, 4, '', 'DELETE')).status).toBe(400);
    expect((await post(one, { name: 'Repair' }, 4, '', 'DELETE')).status).toBe(200);
    expect((await fetch(base + one,{headers:{'x-bmf-session':session}})).status).toBe(404);
    expect((await get(two)).name).toBe('Catering');
  });
  it('leaves the saved file untouched after a bad preview or wrong digest', async () => {
    const id = await create('Clinic');
    expect((await save(id)).status).toBe(200);
    expect((await post(id + '/preview?name=t.csv', 'bad', 1)).status).toBe(400);
    expect((await post(id + '/save', { rules: ready().rules }, 1, 'wrong')).status).toBe(409);
    expect((await get(id)).version).toBe(1);
    expect((await get(id)).report.summary.total).toBe(3);
  });
  it('permits only a local origin and explicit studio mutations', async () => {
    expect((await fetch(base)).status).toBe(401);
    expect((await fetch(base, { method: 'POST' })).status).toBe(403);
    expect((await fetch(base, { headers: { Origin: 'https://example.invalid' } })).status).toBe(403);
    expect((await fetch(base.replace('/api/spaces', '/studio.js'))).status).toBe(200);
    expect((await get(''))).toHaveLength(0);
  });
});
