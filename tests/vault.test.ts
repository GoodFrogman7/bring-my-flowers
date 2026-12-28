import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {join} from 'node:path';
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import Sqlite from 'better-sqlite3';
import {Vault} from '../src/local/vault';
import {workspaceStore,supportsWorkspaces} from '../scripts/daylistStore';

const phrase='test example only 987';
const create={mode:'create',passphrase:phrase,confirm:phrase};
const reopen={mode:'open',passphrase:phrase};
const privateText='LOCAL_FIXTURE_00999_कुसुम_🌸';
let dir:string,file:string;
const handles:{close():void}[]=[];
const table='CREATE TABLE spaces (id TEXT PRIMARY KEY, name TEXT, version INTEGER, current TEXT, previous TEXT)';
function make() {
  const v=new Vault<Sqlite.Database>({app:'studio',directory:dir,legacy:'studio.sqlite',tables:['spaces'],
    fresh:()=>new Sqlite(':memory:').exec(table),readonly:path=>new Sqlite(path,{readonly:true,fileMustExist:true})});
  handles.push(v);
  return v;
}
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'vault-fixtures-'));file=join(dir,'studio-main.vault');});
afterEach(()=>{
  vi.useRealTimers();
  for(const v of handles.splice(0))v.close();
  rmSync(dir,{recursive:true,force:true});
});
const row=(db:Sqlite.Database,id='007')=>db.prepare('INSERT INTO spaces VALUES(?,?,?,?,?)').run(id,privateText,1,'secret-record','previous-secret');
const read=(db:Sqlite.Database)=>db.prepare('SELECT * FROM spaces ORDER BY id').all();
describe('local encrypted snapshots',()=>{
  it('requires an explicit matching passphrase, valid slot, valid session and a separate unlock per owner',()=>{
    const v=make();
    for (const slot of ['..','\\file','a/b','X','a '.repeat(10),'','a'.repeat(33),123,null])
      expect(v.command({...create,slot}).status).toBe(400);
    for (const passphrase of [0,{},null,'short',' '.repeat(15),'x'.repeat(257),'\ud800'.repeat(15)])
      expect(v.command({...create,passphrase,confirm:passphrase}).status).toBe(400);
    expect(v.command({...create,confirm:'unmatched'}).status).toBe(400);
    expect(v.command(reopen).status).toBe(409);
    expect(readdirSync(dir)).toEqual([]);
    const one=v.command(create).data.token!;
    const db=v.access(one)!;
    row(db); v.save(db);
    expect(v.command(create).status).toBe(409);
    expect(v.command({mode:'lock'},'wrong').status).toBe(401);
    const two=v.command({...create,slot:'second',passphrase:phrase+' ',confirm:phrase+' '}).data.token!;
    expect(v.access(one)).toBeUndefined();
    expect(read(v.access(two)!)).toEqual([]);
    expect(v.command({mode:'lock'},two).status).toBe(200);
    expect(v.access(two)).toBeUndefined();
    const back=v.command(reopen).data.token;
    expect(read(v.access(back)!)).toMatchObject([{id:'007',name:privateText}]);
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(Date.now()+31*60*1000);
    expect(v.access(back)).toBeUndefined();
  });
  it('never persists plaintext or SQL files, checks authentication before loading, and rotates nonces',()=>{
    const v=make(),db=v.access(v.command(create).data.token)!;
    row(db);v.save(db);const first=readFileSync(file);
    v.save(db);const saved=readFileSync(file);v.close();
    expect(first.equals(saved)).toBe(false);
    expect(readdirSync(dir)).toEqual(['studio-main.vault']);
    for(const marker of [privateText,'secret-record','previous-secret',phrase,'SQLite format 3'])expect(saved.includes(marker)).toBe(false);
    const bad=make().command({...reopen,passphrase:phrase+'wrong'});
    expect(bad.status).toBe(409);expect(JSON.stringify(bad)).not.toContain(privateText);
    const bytes=Buffer.from(saved);bytes[bytes.length-1]^=1;
    const changed=Buffer.from(saved);changed[changed.length-18]^=8;
    for(const corrupted of [bytes,changed,saved.subarray(0,-1),Buffer.alloc(8),Buffer.alloc(0)]){
      writeFileSync(file,corrupted);
      const other=make();expect(other.command(reopen).status).toBe(409);
      expect(readFileSync(file)).toEqual(corrupted);
      expect(other.access(undefined)).toBeUndefined();
    }
    writeFileSync(join(dir,'studio-other.vault'),saved);
    expect(make().command({...reopen,slot:'other'}).status).toBe(409);
  });
  it('does not clobber a different writer or retain failed edits in RAM',()=>{
    const a=make(),b=make();
    const key=a.command(create).data.token,other=b.command(reopen).data.token;
    const first=a.access(key)!,second=b.access(other)!;
    row(first);a.save(first);const original=readFileSync(file);
    row(second,'stale');expect(()=>b.save(second)).toThrow();
    expect(b.access(other)).toBeUndefined();
    writeFileSync(file+'.lock','');
    row(first,'locked');expect(()=>a.save(first)).toThrow();
    expect(a.access(key)).toBeUndefined();
    expect(readFileSync(file)).toEqual(original);
    unlinkSync(file+'.lock');
    expect(read(a.access(a.command(reopen).data.token)!)).toMatchObject([{id:'007'}]);
    expect(readdirSync(dir)).toEqual(['studio-main.vault']);
  });
  it('imports the old database read-only only when the owner requests it, preserving undo history',()=>{
    const old=join(dir,'studio.sqlite');
    const source=new Sqlite(old).exec(table);
    row(source);const original=read(source);source.close();
    const before=readFileSync(old);
    const v=make();
    expect(v.command({mode:'status'}).data).toEqual({exists:false,legacy:true});
    expect(v.command(create).status).toBe(409);
    expect(existsSync(file)).toBe(false);
    const session=v.command({...create,mode:'migrate'});
    expect(session.status).toBe(200);
    expect(read(v.access(session.data.token)!)).toEqual(original);
    expect(readFileSync(old)).toEqual(before);
    expect(readFileSync(file).includes(privateText)).toBe(false);
    v.close();
    expect(read(v.access(v.command(reopen).data.token)!)).toEqual(original);
    expect(v.command({...create,mode:'migrate'}).status).toBe(409);
  });
  it('refuses a live WAL and unexpected tables without touching an existing source',()=>{
    const old=join(dir,'studio.sqlite');
    new Sqlite(old).exec(table+';CREATE TABLE other (x TEXT)').close();
    const source=readFileSync(old);
    writeFileSync(old+'-wal','fictional');
    expect(make().command({...create,mode:'migrate'}).status).toBe(409);
    unlinkSync(old+'-wal');
    expect(make().command({...create,mode:'migrate'}).status).toBe(409);
    expect(readFileSync(old)).toEqual(source);
    expect(existsSync(file)).toBe(false);
  });
  it.runIf(supportsWorkspaces)('copies older Daylist records and rejects access after lock',()=>{
    const app=workspaceStore(dir);
    handles.push(app.vault);
    const old=join(dir,'workspaces.db');
    const source=new Sqlite(old);
    source.exec('CREATE TABLE business (id TEXT PRIMARY KEY,name TEXT,name_key TEXT,version INTEGER,layout TEXT)');
    source.prepare('INSERT INTO business VALUES(?,?,?,?,?)').run('shop',privateText,'key',5,null);
    source.close();
    const before=readFileSync(old);
    const {data}=app.vault.command({...create,mode:'migrate'});
    expect(data.token).toBeTruthy();
    const list=()=>app.workspace({action:'list'} as any,data.token);
    expect(list().data).toMatchObject({shops:[{name:privateText,version:5}]});
    app.vault.close();
    expect(list().status).toBe(401);
    expect(readFileSync(old)).toEqual(before);
    expect(readFileSync(join(dir,'daylist-main.vault')).includes(privateText)).toBe(false);
  });
});
