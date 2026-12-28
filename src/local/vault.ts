/** The two local applications use in-memory SQLite. Only authenticated,
 * encrypted snapshots cross this boundary. No SQL from a snapshot is run. */
import {createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync} from 'node:crypto';
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync,
  renameSync, unlinkSync, writeFileSync
} from 'node:fs';
import {join} from 'node:path';

const magic = Buffer.from('BMFVAULT1');
const cap = 96 * 1024 * 1024;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const idle = 30 * 60 * 1000;

export type Engine = {
  exec(sql: string): unknown;
  prepare(sql: string): { all(...args:any[]): unknown[]; run(...values: any[]): unknown };
  close(): void;
};
type Driver<T extends Engine> = {
  app: 'daylist' | 'studio';
  directory: string;
  legacy: string;
  tables: string[];
  fresh: () => T;
  readonly: (path: string) => T;
};
type Session<T> = {db:T; file:string; salt:Buffer; key:Buffer; context:Buffer;
  token:string; revision:string; used:number};
type Reply = {status:number; data:{error?:string; token?:string; exists?:boolean; legacy?:boolean; ok?:boolean}};
const failure = (status:number,error:string): Reply => ({status,data:{error}});
const ok = (data:Reply['data']): Reply => ({status:200,data});

function existing(path:string) {
  try {
    const stat=lstatSync(path);
    if (!stat.isFile() || stat.size>cap || !stat.size) throw Error('Invalid storage file.');
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code==='ENOENT') return false;
    throw err;
  }
}

// Bind metadata, file purpose and the user-chosen vault slot to every snapshot.
function seal(s:Session<Engine>, plain:Buffer) {
  if (plain.length>cap-64) throw Error('Storage limit reached.');
  const nonce=randomBytes(12);
  const header=Buffer.concat([magic,s.salt,nonce]);
  const cipher=createCipheriv('aes-256-gcm',s.key,nonce,{authTagLength:16});
  cipher.setAAD(Buffer.concat([s.context,header]));
  return Buffer.concat([header,cipher.update(plain),cipher.final(),cipher.getAuthTag()]);
}

function unseal(s:Session<Engine>, bytes:Buffer) {
  const end=magic.length+16+12;
  if (bytes.length<=end+16 || !bytes.subarray(0,magic.length).equals(magic)) throw Error('Unknown vault.');
  const decipher=createDecipheriv('aes-256-gcm',s.key,bytes.subarray(end-12,end),{authTagLength:16});
  decipher.setAAD(Buffer.concat([s.context,bytes.subarray(0,end)]));
  decipher.setAuthTag(bytes.subarray(-16));
  const plain=decipher.update(bytes.subarray(end,-16));
  try {
    decipher.final();
    return JSON.parse(plain.toString('utf8'));
  } finally { plain.fill(0); }
}

// Short writer lock + compare under the lock. A crashed writer may leave a
// lock. Refuse to guess that it is stale or to overwrite a concurrent edit.
function replace(s:Session<Engine>, bytes:Buffer) {
  const lock=s.file+'.lock';
  const temp=s.file+'.'+randomBytes(16).toString('hex')+'.tmp';
  const fd=openSync(lock,'wx',0o600);
  let created=false;
  try {
    const revision=existing(s.file)?digest(readFileSync(s.file)):'';
    if (revision!==s.revision) throw Error('Vault changed. Reopen before saving.');
    const out=openSync(temp,'wx',0o600);
    created=true;
    try { writeFileSync(out,bytes); fsyncSync(out); } finally { closeSync(out); }
    if (digest(readFileSync(temp))!==digest(bytes)) throw Error('Storage verification failed.');
    renameSync(temp,s.file);
    created=false;
    s.revision=digest(bytes);
  } finally {
    if (created) { try { unlinkSync(temp); } catch { /* ciphertext only */ } }
    closeSync(fd);
    try { unlinkSync(lock); } catch { /* further writes will be blocked */ }
  }
}

function dump(db:Engine,tables:string[]) {
  return tables.map(table=>db.prepare('SELECT * FROM '+table).all());
}
function restore(db:Engine,tables:string[],rows:unknown,legacy=false) {
  if (!Array.isArray(rows) || rows.length!==tables.length) throw Error('Invalid table list.');
  db.exec('BEGIN');
  try {
    for (const [i,table] of tables.entries()) {
      const cols=(db.prepare('PRAGMA table_info('+table+')').all() as {name:string}[]).map(c=>c.name);
      if (!Array.isArray(rows[i])) throw Error('Invalid table.');
      const insert=db.prepare('INSERT INTO '+table+' VALUES ('+cols.map(()=>'?').join(',')+')');
      for (const row of rows[i]) {
        if (!row || Object.keys(row).length!==cols.length) throw Error('Unsupported table format.');
        const args=cols.map(c=>row[c]);
        if (args.some(x=>x!==null && typeof x!=='string' && !Number.isSafeInteger(x))) throw Error('Invalid data.');
        insert.run(...args);
      }
    }
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw Error('Broken relationship.');
    if (legacy && JSON.stringify(dump(db,tables))!==JSON.stringify(rows)) throw Error('Migration verification failed.');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export class Vault<T extends Engine> {
  private session?:Session<T>;
  private timer?:NodeJS.Timeout;
  private retryAt=0;
  constructor(private driver:Driver<T>) {}

  close() {
    clearTimeout(this.timer);
    const s=this.session;
    this.session=undefined;
    if (s) { s.key.fill(0); s.db.close(); }
  }
  private touch(s:Session<T>) {
    s.used=Date.now();
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.close(),idle).unref();
  }
  access(token:unknown) {
    if (!this.session || token!==this.session.token) return;
    if (Date.now()-this.session.used>=idle) { this.close(); return; }
    this.touch(this.session);
    return this.session.db;
  }
  save(db:T) {
    const s=this.session;
    if (!s || s.db!==db) throw Error('Vault is locked.');
    try {
      const bytes=Buffer.from(JSON.stringify(dump(db,this.driver.tables)));
      try { replace(s,seal(s,bytes)); } finally { bytes.fill(0); }
    } catch (err) {
      // A committed RAM edit must never appear as a durable success.
      this.close();
      throw err;
    }
  }

  command(request:any, token?:unknown):Reply {
    const {directory,app,tables,legacy}=this.driver;
    const {mode,passphrase,confirm,slot='main'}=request??{};
    if (mode==='check'||mode==='touch') {
      if (!this.session||token!==this.session.token||Date.now()-this.session.used>=idle)
        return failure(401,'This tab is locked.');
      if (mode==='touch') this.touch(this.session);
      return ok({ok:true});
    }
    if (mode==='lock') {
      if (!this.access(token)) return failure(401,'This tab is locked.');
      this.close();
      return ok({ok:true});
    }
    if (typeof slot!=='string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(slot)) return failure(400,'Use a short lowercase vault code.');
    const file=join(directory,app+'-'+slot+'.vault');
    const old=join(directory,legacy);
    if (!['status','create','open','migrate'].includes(mode)) return failure(400,'Choose an action.');
    let key:Buffer|undefined,db:T|undefined;
    try {
      const exists=existing(file);
      const hasOld=slot==='main' && existsSync(old);
      if (mode==='status') return ok({exists,legacy:hasOld});
      if (Date.now()<this.retryAt) return failure(429,'Wait a moment before trying again.');
      if (typeof passphrase!=='string'||passphrase.trim().length<12||passphrase.length>256||
          Buffer.from(passphrase).toString()!==passphrase)
        return failure(400,'Use a passphrase of 12 to 256 characters.');
      if (exists!==(mode==='open')) return failure(409,'Check the vault code and whether this is a new vault.');
      if (!exists && confirm!==passphrase) return failure(400,'Both passphrases must match.');
      if (mode==='migrate' && !hasOld) return failure(409,'No old workspace available to copy.');
      if (mode==='create' && hasOld) return failure(409,'Import the existing database or choose another vault code.');
      mkdirSync(directory,{recursive:true,mode:0o700});
      const bytes=exists?readFileSync(file):null;
      const salt=bytes?bytes.subarray(magic.length,magic.length+16):randomBytes(16);
      key=scryptSync(passphrase,salt,32,{N:65536,r:8,p:2,maxmem:96*1024*1024});
      db=this.driver.fresh();
      db.exec('PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
      const s={db,file,key,salt,context:Buffer.from(app+'/'+slot),token:randomBytes(32).toString('hex'),
        revision:bytes?digest(bytes):'',used:Date.now()};
      if (bytes) restore(db,tables,unseal(s,bytes));
      if (mode==='migrate') {
        if (!existing(old) || ['-journal','-wal','-shm'].some(x=>existsSync(old+x))) throw Error('Close legacy application first.');
        const source=this.driver.readonly(old);
        try {
          source.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN');
          const names=source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {name:string}[];
          if (!names.length || names.some(a=>!tables.includes(a.name)) ||
              !names.some(a=>a.name===tables[0])) throw Error('Unexpected database.');
          const rows=tables.map(t=>names.some(a=>a.name===t)?source.prepare('SELECT * FROM '+t).all():[]);
          restore(db,tables,rows,true);
        } finally { source.close(); }
      }
      if (!exists) {
        const plain=Buffer.from(JSON.stringify(dump(db,tables)));
        try {
          const sealed=seal(s,plain);
          if (JSON.stringify(unseal(s,sealed))!==plain.toString()) throw Error('Copy verification failed.');
          replace(s,sealed);
        } finally { plain.fill(0); }
      }
      this.close();
      this.session=s;
      key=undefined;
      db=undefined;
      this.touch(s);
      return ok({token:s.token,legacy:hasOld});
    } catch {
      key?.fill(0);
      db?.close();
      this.retryAt=Date.now()+750;
      return failure(409,mode==='migrate'?'Cannot copy the old database. Close all other launchers and check the original.':
        'Cannot open the vault. Check the passphrase and file. No data was replaced.');
    }
  }
}
