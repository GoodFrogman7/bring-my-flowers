import {randomUUID} from 'node:crypto';
import {Vault} from '../src/local/vault';
import {Plan,validatePlan} from '../src/business/planner';
import {updateWorkList} from '../src/business/planUpdate';
import {readSnapshot, Snapshot, validDate,reviewSignals} from '../src/business/daySnapshot';
import {fit,Example} from '../src/business/fitLocal';
import {checkLayout,Layout} from '../src/business/dayImport';
import {validateRules} from '../src/business/dayRules';
import {Operations,validateOperations} from '../src/business/dayOperations';
import {decide,refresh,Memory,Review} from '../src/business/studio';
import type {Dataset} from '../src/business/studioImport';
import {answerMissing,Answer} from '../src/business/ownerInput';
import {refreshRecords,undoRefresh} from '../src/business/refresh';
import {Action,operate} from '../src/business/workQueue';
import {resetModel,Archive,Grid,Lesson,Task,appendRecords,newArchive,startTraining,correct,toggleWatch,Watch} from '../src/business/discovery';

// Keep the portable launcher free of native modules and compatible with older
// Node installs for which the browser tools and manual downloads still work.
type Sql = string|number|null;
interface Store {
  close(): void;
  exec(sql:string):void;
  prepare(sql:string):{
    all(...args:Sql[]):Record<string,Sql>[];
    get(...args:Sql[]):Record<string,Sql>|undefined;
    run(...args:Sql[]):unknown;
  };
}
const sqlite=process.getBuiltinModule?.('node:sqlite') as {DatabaseSync:new(path:string,options?:{readOnly:boolean})=>Store}|undefined;
export const supportsWorkspaces=!!sqlite?.DatabaseSync;
type Request = {action:'list'|'open'|'save'|'rules'|'approve'|'operations'|'attach'|'studio'|'connect'|'teach'|'lab'|'reviewModel'; id:string|null; date:string; version:number;
  op:'plan'|'updatePlan'|'read'|'create'|'train'|'correct'|'reset'|'append'|'watch'|'operate'|'refresh'|'undoRefresh'|'answer';plan?:Plan;answer:Answer;key:number;removedCount:number;actionData:Action;tables:Grid[];task:Task;lesson:Lesson;index:number;watch:Watch;
  data:Dataset; review:Review;
  operations:Operations;
  name:string; confirmed:boolean; notes:unknown;
  update:boolean; day:Snapshot; layout?:Layout};
const bad={status:400,data:{error:'Invalid workspace or day. Check your inputs.'}};
const conflict={status:409,data:{error:'This workspace changed or the date already exists. Export a private copy, then reopen the saved day.'}};
const unavailable={status:503,data:{error:'Could not access local storage. Export a private copy before closing Daylist.'}};

function connect() {
  const db=new sqlite!.DatabaseSync(':memory:');
  db.exec('PRAGMA busy_timeout=2000; PRAGMA foreign_keys=ON;'+
    'CREATE TABLE IF NOT EXISTS business (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT UNIQUE NOT NULL, version INTEGER NOT NULL, layout TEXT);'+
    'CREATE TABLE IF NOT EXISTS playbook (business_id TEXT PRIMARY KEY REFERENCES business(id), notes TEXT NOT NULL, approved TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS operations (business_id TEXT PRIMARY KEY REFERENCES business(id), exported_at TEXT NOT NULL, body TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS studio (business_id TEXT PRIMARY KEY REFERENCES business(id), body TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS discovery (business_id TEXT PRIMARY KEY REFERENCES business(id), body TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS review_examples (business_id TEXT REFERENCES business(id), date TEXT, examples TEXT NOT NULL, PRIMARY KEY(business_id,date));'+
    'CREATE TABLE IF NOT EXISTS workday (business_id TEXT REFERENCES business(id) NOT NULL, date TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(business_id,date));');
  return db;
}

export function workspaceStore(folder:string) {
  const vault=new Vault<Store>({
    app:'daylist',directory:folder,legacy:'workspaces.db',
    tables:['business','playbook','operations','studio','discovery','review_examples','workday'],
    fresh:connect,readonly:path=>new sqlite!.DatabaseSync(path,{readOnly:true})
  });
  function workspace(req:Request,token:unknown) {
    const db=vault.access(token);
    if (!db) return {status:401,data:{error:'Vault locked. Reopen it to access saved records.'}};
    try {
      if (req?.action==='list') {
        const entries=db.prepare('SELECT id,name,version,layout,EXISTS(SELECT 1 FROM studio WHERE business_id=business.id) AS studio,EXISTS(SELECT 1 FROM discovery WHERE business_id=business.id) AS lab FROM business ORDER BY name_key').all();
        const days=db.prepare('SELECT date FROM workday WHERE business_id=? ORDER BY date DESC');
        return {status:200,data:{shops:entries.map(b=>({...b,
          layout:b.layout && checkLayout(JSON.parse(String(b.layout))),
          dates:days.all(b.id).map(d=>d.date)
        }))}};
      }
      if (!req || (req.id!==null && typeof req.id!=='string')) return bad;
      if(req.action==='reviewModel'&&req.id&&validDate(req.date)){
        const current=db.prepare('SELECT version FROM business WHERE id=? AND name=?').get(req.id,req.name);
        if(!current||current.version!==req.version)return conflict;
        const previous=db.prepare('SELECT examples FROM review_examples WHERE business_id=? AND date<? ORDER BY date DESC LIMIT 60').all(req.id,req.date);
        const data=previous.flatMap(r=>JSON.parse(String(r.examples)) as Example[]).slice(0,4000);
        return {status:200,data:{model:fit(data)}};
      }
      if(req.action==='studio'||req.action==='connect'||req.action==='teach'||req.action==='lab'){
        if(!Number.isSafeInteger(req.version)||typeof req.name!=='string'||!req.name.trim()||
          req.name.trim()!==req.name||req.name.length>60||/[\u0000-\u001f]/.test(req.name))return bad;
        const lab=req.action==='lab';
        const write=lab?req.op!=='read':req.action!=='studio';
        if(write && req.confirmed!==true)return bad;
        db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
        let committed=false;
        try{
          const id=req.id??randomUUID();
          if(req.id===null){
            if((lab?req.op!=='create':req.action!=='connect')||req.version!==0)return bad;
            const key=req.name.normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();
            if(db.prepare('SELECT id FROM business WHERE name_key=?').get(key))
              return {status:409,data:{error:'Name already in use. Open that business first.'}};
            db.prepare('INSERT INTO business(id,name,name_key,version) VALUES(?,?,?,0)').run(id,req.name,key);
          }
          const row=db.prepare('SELECT version,layout,body FROM business LEFT JOIN studio ON business_id=id WHERE id=? AND name=?')
            .get(id,req.name);
          if(!row||row.version!==req.version)return conflict;
          if(lab){
            const record=db.prepare('SELECT body FROM discovery WHERE business_id=?').get(id);
            let archive:Archive|null=record?JSON.parse(String(record.body)):null;
            if(write){
              try {
                if(req.op==='create'&&!archive){
                  archive=newArchive(req.tables);
                  if(req.plan)archive.plan=validatePlan(archive.tables,req.plan);
                }
                else if(req.op==='plan'&&archive&&req.plan){
                  archive.plan=validatePlan(archive.tables,req.plan);
                }
                else if(req.op==='updatePlan'&&archive&&req.tables.length===1){
                  const update=updateWorkList(archive,req.index,req.tables[0]);
                  if(update.diff.removed.length!==req.removedCount)return bad;
                  archive=update.next;
                }
                else if(req.op==='train'&&archive)archive=startTraining(archive,req.task);
                else if(req.op==='correct'&&archive)archive=correct(archive,req.lesson);
                else if(req.op==='watch'&&archive)archive=toggleWatch(archive,req.watch);
                else if(req.op==='append'&&archive&&req.tables.length===1)archive=appendRecords(archive,req.index,req.tables[0]);
                else if(req.op==='refresh'&&archive&&req.tables.length===1)archive=refreshRecords(archive,req.index,req.tables[0],req.key,req.removedCount);
                else if(req.op==='answer'&&archive)archive=answerMissing(archive,req.answer);
                else if(req.op==='undoRefresh'&&archive)archive=undoRefresh(archive);
                else if(req.op==='operate'&&archive)archive=operate(archive,req.actionData);
                else if(req.op==='reset'&&archive?.task)archive=resetModel(archive);
                else return bad;
                // Owner decisions are pinned to one import. Never reuse them after a data change.
                if(archive.plan&&['append','refresh','undoRefresh','answer'].includes(req.op))delete archive.plan;
              }catch(e){return {status:400,data:{error:e instanceof TypeError?bad.data.error:(e as Error).message}};}
              db.prepare('INSERT INTO discovery VALUES(?,?) ON CONFLICT(business_id) DO UPDATE SET body=excluded.body')
                .run(id,JSON.stringify(archive));
              db.prepare('UPDATE business SET version=version+1 WHERE id=?').run(id);
            }
            db.exec('COMMIT');committed=true;
            if(write) vault.save(db);
            return {status:200,data:{id,name:req.name,version:req.version+Number(write),archive}};
          }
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
          if(write) vault.save(db);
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
            vault.save(db);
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
          vault.save(db);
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
        const run=readSnapshot(day).result;
        const examples=day.decisions.map(d=>({label:d.outcome,features:reviewSignals(run.cases[d.index])}));
        db.prepare('INSERT INTO review_examples VALUES(?,?,?) ON CONFLICT(business_id,date) DO UPDATE SET examples=excluded.examples')
          .run(id,date,JSON.stringify(examples));
        db.prepare('UPDATE business SET version=version+1,layout=coalesce(?,layout) WHERE id=?')
          .run(layout ? JSON.stringify(layout) : null,id);
        db.exec('COMMIT');
        committed=true;
        vault.save(db);
        return {status:200,data:{id,version:req.version+1}};
      } finally { if (!committed) db.exec('ROLLBACK'); }
    } catch { return unavailable; }
  }
  return {vault,workspace};
}
