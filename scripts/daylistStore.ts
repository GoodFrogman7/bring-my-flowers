import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {readSnapshot, Snapshot, validDate} from '../src/business/daySnapshot';
import {checkLayout,Layout} from '../src/business/dayImport';
import {validateRules} from '../src/business/dayRules';
import {Operations,validateOperations} from '../src/business/dayOperations';
import {decide,refresh,Memory,Review} from '../src/business/studio';
import type {Dataset} from '../src/business/studioImport';

// Keep the portable launcher free of native modules and compatible with older
// Node installs for which the browser tools and manual downloads still work.
type Sql = string|number|null;
interface Store {
  exec(sql:string):void;
  prepare(sql:string):{
    all(...args:Sql[]):Record<string,Sql>[];
    get(...args:Sql[]):Record<string,Sql>|undefined;
    run(...args:Sql[]):unknown;
  };
}
const sqlite=process.getBuiltinModule?.('node:sqlite') as {DatabaseSync:new(path:string)=>Store}|undefined;
export const supportsWorkspaces=!!sqlite?.DatabaseSync;
type Request = {action:'list'|'open'|'save'|'rules'|'approve'|'operations'|'attach'|'studio'|'connect'|'teach'; id:string|null; date:string; version:number;
  data:Dataset; review:Review;
  operations:Operations;
  name:string; confirmed:boolean; notes:unknown;
  update:boolean; day:Snapshot; layout?:Layout};
const bad={status:400,data:{error:'Invalid workspace or day. Check your inputs.'}};
const conflict={status:409,data:{error:'This workspace changed or the date already exists. Export a private copy, then reopen the saved day.'}};
const unavailable={status:503,data:{error:'Could not access local storage. Export a private copy before closing Daylist.'}};

function connect(folder:string) {
  mkdirSync(folder,{recursive:true,mode:0o700});
  const db=new sqlite!.DatabaseSync(join(folder,'workspaces.db'));
  db.exec('PRAGMA busy_timeout=2000; PRAGMA foreign_keys=ON;'+
    'CREATE TABLE IF NOT EXISTS business (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT UNIQUE NOT NULL, version INTEGER NOT NULL, layout TEXT);'+
    'CREATE TABLE IF NOT EXISTS playbook (business_id TEXT PRIMARY KEY REFERENCES business(id), notes TEXT NOT NULL, approved TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS operations (business_id TEXT PRIMARY KEY REFERENCES business(id), exported_at TEXT NOT NULL, body TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS studio (business_id TEXT PRIMARY KEY REFERENCES business(id), body TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS workday (business_id TEXT REFERENCES business(id) NOT NULL, date TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(business_id,date));');
  return db;
}

export function workspaceStore(folder:string) {
  let db:Store;
  return (req:Request)=>{
    try {
      db ??= connect(folder);
      if (req?.action==='list') {
        const entries=db.prepare('SELECT id,name,version,layout,EXISTS(SELECT 1 FROM studio WHERE business_id=business.id) AS studio FROM business ORDER BY name_key').all();
        const days=db.prepare('SELECT date FROM workday WHERE business_id=? ORDER BY date DESC');
        return {status:200,data:{shops:entries.map(b=>({...b,
          layout:b.layout && checkLayout(JSON.parse(String(b.layout))),
          dates:days.all(b.id).map(d=>d.date)
        }))}};
      }
      if (!req || (req.id!==null && typeof req.id!=='string')) return bad;
      if(req.action==='studio'||req.action==='connect'||req.action==='teach'){
        if(!Number.isSafeInteger(req.version)||typeof req.name!=='string'||!req.name.trim()||
          req.name.trim()!==req.name||req.name.length>60||/[\u0000-\u001f]/.test(req.name))return bad;
        const write=req.action!=='studio';
        if(write && req.confirmed!==true)return bad;
        db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
        let committed=false;
        try{
          const id=req.id??randomUUID();
          if(req.id===null){
            if(req.action!=='connect'||req.version!==0)return bad;
            const key=req.name.normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();
            if(db.prepare('SELECT id FROM business WHERE name_key=?').get(key))
              return {status:409,data:{error:'Name already in use. Open that business first.'}};
            db.prepare('INSERT INTO business(id,name,name_key,version) VALUES(?,?,?,0)').run(id,req.name,key);
          }
          const row=db.prepare('SELECT version,layout,body FROM business LEFT JOIN studio ON business_id=id WHERE id=? AND name=?')
            .get(id,req.name);
          if(!row||row.version!==req.version)return conflict;
          let memory:Memory|null=row.body?JSON.parse(String(row.body)):null;
          if(write){
            try{
              if(req.action==='connect') memory=refresh(memory,req.data);
              else if(req.action==='teach'&&memory&&validDate(req.date))
                memory=decide(memory,req.date,req.review);
              else return bad;
            }catch{return bad;}
            db.prepare('INSERT INTO studio VALUES(?,?) ON CONFLICT(business_id) DO UPDATE SET body=excluded.body').run(id,JSON.stringify(memory));
            db.prepare('UPDATE business SET version=version+1 WHERE id=?').run(id);
          }
          db.exec('COMMIT');
          committed=true;
          return {status:200,data:{id,version:req.version+Number(write),name:req.name,memory,
            layout:row.layout&&checkLayout(JSON.parse(String(row.layout)))}};
        }finally{if(!committed)db.exec('ROLLBACK');}
      }
      if(req.action==='operations' && req.id && typeof req.name==='string') {
        const row=db.prepare('SELECT b.version,o.body FROM business b LEFT JOIN operations o ON o.business_id=b.id WHERE b.id=? AND b.name=?')
          .get(req.id,req.name);
        if(!row || row.version!==req.version) return conflict;
        const operations=row.body ? validateOperations(JSON.parse(String(row.body)),req.id,req.name) : null;
        return {status:200,data:{operations}};
      }
      if (req.action==='rules' && req.id) {
        const row=db.prepare('SELECT b.version,p.notes,p.approved FROM business b LEFT JOIN playbook p ON b.id=p.business_id WHERE b.id=? AND b.name=?')
          .get(req.id,req.name);
        if(!row || row.version!==req.version) return conflict;
        return {status:200,data:{notes:row.notes ? validateRules(JSON.parse(String(row.notes))) : {},approved:row.approved??''}};
      }
      if (req.action==='open' && req.id && validDate(req.date)) {
        const row=db.prepare('SELECT b.id,b.name,b.version,b.layout,d.body FROM business b JOIN workday d ON d.business_id=b.id WHERE b.id=? AND d.date=?')
          .get(req.id,req.date);
        if (!row) return {status:404,data:{error:'Workday not found. Reopen Workspaces.'}};
        const {saved}=readSnapshot(JSON.parse(String(row.body)));
        if (saved.input.shop!==row.name || saved.input.date!==req.date || saved.sample) return unavailable;
        return {status:200,data:{id:row.id, version:row.version, day:saved,
          layout:row.layout && checkLayout(JSON.parse(String(row.layout)))}};
      }
      if ((req.action==='approve' || req.action==='attach') && req.id && req.confirmed===true && typeof req.name==='string' && Number.isSafeInteger(req.version)) {
        db.exec('BEGIN IMMEDIATE');
        let committed=false;
        try {
          const current=db.prepare('SELECT version FROM business WHERE id=? AND name=?').get(req.id,req.name);
          if (!current || current.version!==req.version) return conflict;
          if(req.action==='attach'){
            let data;
            try {data=validateOperations(req.operations,req.id,req.name);}catch{return bad;}
            const prev=db.prepare('SELECT exported_at FROM operations WHERE business_id=?').get(req.id);
            if(prev && String(prev.exported_at)>=data.exportedAt)
              return {status:409,data:{error:'This export is not newer than your current copy.'}};
            db.prepare('INSERT INTO operations VALUES(?,?,?) ON CONFLICT(business_id) DO UPDATE SET exported_at=excluded.exported_at,body=excluded.body')
              .run(req.id,data.exportedAt,JSON.stringify(data));
            db.prepare('UPDATE business SET version=version+1 WHERE id=?').run(req.id);
            db.exec('COMMIT');
            committed=true;
            return {status:200,data:{version:req.version+1}};
          }
          let notes;
          try { notes=validateRules(req.notes); } catch {return bad;}
          const approved=new Date().toISOString();
          db.prepare('INSERT INTO playbook VALUES(?,?,?) ON CONFLICT(business_id) DO UPDATE SET notes=excluded.notes,approved=excluded.approved')
            .run(req.id,JSON.stringify(notes),approved);
          db.prepare('UPDATE business SET version=version+1 WHERE id=?').run(req.id);
          db.exec('COMMIT');
          committed=true;
          return {status:200,data:{notes,approved,version:req.version+1}};
        } finally { if(!committed) db.exec('ROLLBACK'); }
      }
      if (req.action!=='save' || typeof req.update!=='boolean' || req.day?.sample!==false) return bad;
      let day:Snapshot, layout:Layout|null;
      try {
        day=readSnapshot(req.day).saved;
        layout=req.layout ? checkLayout(req.layout) : null;
      } catch { return bad; }
      const {shop,date}=day.input;
      const key=shop.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
      const id=req.id ?? randomUUID();
      db.exec('BEGIN IMMEDIATE');
      let committed=false;
      try {
        if (req.id===null) {
          if (req.version!==0 || req.update) return bad;
          if (db.prepare('SELECT id FROM business WHERE name_key=?').get(key))
            return {status:409,data:{error:'Name already in use. Choose this business in New workday or give the new business a distinct name.'}};
          db.prepare('INSERT INTO business(id,name,name_key,version) VALUES(?,?,?,0)').run(id,shop,key);
        }
        const current=db.prepare('SELECT name,version FROM business WHERE id=?').get(id);
        if (!current || current.name!==shop || current.version!==req.version) return conflict;
        const existing=db.prepare('SELECT body FROM workday WHERE business_id=? AND date=?').get(id,date);
        if (!!existing!==req.update) return conflict;
        if (existing) {
          const previous=readSnapshot(JSON.parse(String(existing.body))).saved;
          if (previous.input.roster!==day.input.roster || !day.input.updates.startsWith(previous.input.updates)) return conflict;
        }
        db.prepare('INSERT INTO workday VALUES(?,?,?) ON CONFLICT(business_id,date) DO UPDATE SET body=excluded.body')
          .run(id,date,JSON.stringify(day));
        db.prepare('UPDATE business SET version=version+1,layout=coalesce(?,layout) WHERE id=?')
          .run(layout ? JSON.stringify(layout) : null,id);
        db.exec('COMMIT');
        committed=true;
        return {status:200,data:{id,version:req.version+1}};
      } finally { if (!committed) db.exec('ROLLBACK'); }
    } catch { return unavailable; }
  };
}
