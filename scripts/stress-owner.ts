/** Local, deterministic endurance run for the encrypted Daylist store. */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {workspaceStore} from './daylistStore';
import {Grid,newArchive} from '../src/business/discovery';
import {Rule,runQueue} from '../src/business/workQueue';

let state=726101;
const random=(n:number)=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state%n;};
const count=10000;
const base={title:'Stock book',headers:['SKU','Stock','Minimum','Status']};
const rule:Rule={kind:'stock',table:0,id:0,value:1,limit:2,status:3,stage:'Active',team:'Reorder desk'};
let held=0,active=0,ineligible=0;
function batch(i:number){
  const t:Grid={...base,rows:[]};
  const expected:number[]=[],unknown:number[]=[];
  for(let j=0;j<count;j++){
    const n=random(100),low=random(100),missing=random(13)===0,stop=random(6)===0;
    const cells=['ID-'+i+'-'+j,missing?'':String(n),String(low),stop?'Hold':'Active'];
    t.rows.push({row:j+2,cells});
    if(stop||(!missing&&n>low))ineligible++;
    else if(missing)unknown.push(j+2);
    else expected.push(j+2);
  }
  const a=newArchive([t]);
  const q=runQueue(a,rule);
  assert.deepEqual(q.active,expected);
  assert.deepEqual(q.held.flatMap(g=>g.rows),unknown);
  active+=expected.length;
  held+=unknown.length;
  return {t,expected};
}
for(let i=0;i<99;i++)batch(i);
const {t,expected}=batch(99);
assert.equal(active+held+ineligible,100*count);
// Exercise the maximum column-cell total as well as the row limit.
t.headers=t.headers.concat(Array.from({length:11},(_,i)=>'Part '+i));
for(const r of t.rows)r.cells.push(...Array(11).fill('fixture'));
assert.equal(t.headers.length*t.rows.length,150000);
const dir=mkdtempSync(join(tmpdir(),'bmf-queue-load-'));
let server=workspaceStore(dir);
const passphrase=randomBytes(24).toString('hex');
const name='Synthetic shop 4825';
let token=server.vault.command({mode:'create',passphrase,confirm:passphrase}).data.token;
let id=null as null|string,version=0,stale=0;
const times:number[]=[];
function request(op:string,extra:Record<string,unknown>={},code=200){
  const start=Date.now();
  const res=server.workspace({action:'lab',op,id,version,name,confirmed:true,...extra} as any,token);
  assert.equal(res.status,code);
  if(code===409){stale++;return;}
  if(code!==200)return;
  const info=res.data as any;
  if(id===null)id=info.id;
  assert.equal(id,info.id);
  assert.equal(info.version,version+Number(op!=='read'));
  version=info.version;
  times.push(Date.now()-start);
  return info.archive;
}
function restart(){
  server.vault.close();
  server=workspaceStore(dir);
  request('read',{},401);
  token=server.vault.command({mode:'open',passphrase}).data.token;
  assert.ok(token);
}
try {
  request('create',{tables:[t]});
  request('operate',{actionData:{event:'enable',rule}});
  request('append',{index:0,tables:[{...t,rows:t.rows.slice(0,1)}]},400);
  for(let j=0;j<50;j++){
    const actionData={event:'done',number:1,row:expected[j]};
    const result=request('operate',{actionData});
    request('operate',{actionData,version:version-1},409);
    assert.equal(result.journal.length,j+2);
    if((j+1)%10===0)restart();
  }
  const restored=request('read');
  const q=runQueue(restored,rule,undefined,1);
  assert.deepEqual(q.active,expected.slice(50));
  assert.deepEqual(q.finished,expected.slice(0,50));
  assert.deepEqual(restored.tables,[t]);
  assert.deepEqual(readdirSync(dir),['daylist-main.vault']);
  const bytes=readFileSync(join(dir,'daylist-main.vault'));
  for(const marker of [passphrase,name,'fixture','ID-99-','Reorder desk','SQLite format 3'])assert.ok(!bytes.includes(marker));
  times.sort((a,b)=>a-b);
  console.log(JSON.stringify({seed:726101,rows:active+held+ineligible,active,held,ineligible,
    storedCells:150000,restarts:5,staleConflicts:stale,completed:q.finished.length,version,
    encryptedBytes:bytes.length,p95RequestMs:times[Math.floor(times.length*.95)]}));
}finally{
  server.vault.close();
  rmSync(dir,{recursive:true,force:true});
}
