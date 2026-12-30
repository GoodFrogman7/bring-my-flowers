import {unzipSync} from 'fflate';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile,mkdtemp,unlink,rmdir} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';

const path=resolve('release/Daylist');
const portable=process.argv.indexOf('--portable');
const app=portable>0?resolve(process.argv[portable+1],'app'):path;
const runtime=portable>0?resolve(app,'node.exe'):process.execPath;
if(portable>0){
  for(const name of ['Daylist.html','daylist.cjs','Compare-deliveries.html','NOTICE.txt'])
    assert.ok((await readFile(resolve(app,name))).equals(await readFile(resolve(path,name))));
  assert.ok((await readFile(runtime)).equals(await readFile(process.execPath)));
  assert.match(await readFile(resolve(app,'..','Open LocalDaybook.cmd'),'utf8'),/daylist\.cjs" --tools-only --open/);
}
const html=await readFile(resolve(path,'Daylist.html'),'utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scripts.length,1);
for(const icon of ['clipboard-list','file-up','flower-2','printer','pencil','arrow-up','shield-check','chevron-right','x']){
  assert.ok(html.includes('<template id="i-'+icon+'">'), 'Missing planner icon '+icon);
}
const hash=createHash('sha256').update(scripts[0][1]).digest('base64');
assert.ok(html.includes("script-src 'sha256-"+hash+"'"));
assert.ok(html.includes("connect-src 'none'"));
assert.ok(html.includes('data-local="off"'));
assert.doesNotMatch(html,/<(?:img|script|link|iframe)\b[^>]*(?:src|href)=|https?:\/\/|localStorage|indexedDB|sendBeacon|WebSocket/i);
const comparePage=await readFile(resolve(path,'Compare-deliveries.html'),'utf8');
const reviewScripts=[...comparePage.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(reviewScripts.length,1);
const reviewHash=createHash('sha256').update(reviewScripts[0][1]).digest('base64');
assert.ok(comparePage.includes("script-src 'sha256-"+reviewHash+"'"));
assert.ok(comparePage.includes("default-src 'none'"));
assert.ok(comparePage.includes("connect-src 'none'"));
assert.doesNotMatch(comparePage,/<(?:img|script|link|iframe)\b[^>]*(?:src|href)=|localStorage|indexedDB|sendBeacon|WebSocket/i);
const kit=unzipSync(await readFile(resolve(path,'..','Offline-pilot.zip')));
assert.deepEqual(Object.keys(kit).sort(),['Compare-deliveries.html','Daylist.html','NOTICE.txt','Start here.txt']);
assert.equal(Buffer.from(kit['Compare-deliveries.html']).toString('utf8'),comparePage);
assert.equal(Buffer.from(kit['Daylist.html']).toString('utf8'),html);
const vaultKit=unzipSync(await readFile(resolve(path,'..','Daylist-vault.zip')));
assert.deepEqual(Object.keys(vaultKit).sort(),['Compare-deliveries.html','Daylist.html','NOTICE.txt','Open Daylist.cmd','Open private workspace.cmd','Start here.txt','daylist.cjs']);
assert.match(Buffer.from(vaultKit['Open private workspace.cmd']).toString(),/daylist\.cjs" --tools-only --open/);
for (const name of Object.keys(vaultKit)) assert.ok(Buffer.from(vaultKit[name]).equals(await readFile(resolve(path,name))));
const storage=await mkdtemp(resolve(tmpdir(),'daylist-check-'));
async function launch(test) {
const child=spawn(runtime,[resolve(app,'daylist.cjs'),'--tools-only'],{
  cwd:tmpdir(),stdio:['ignore','pipe','inherit'],windowsHide:true,env:{...process.env,DAYLIST_TEST_DIR:storage}
});
const timeout=setTimeout(()=>child.kill(),12000);
try{
  const lines=createInterface({input:child.stdout});
  const url=await new Promise((ok,fail)=>{
    lines.on('line',line=>{
      const match=line.match(/http:\/\/127\.0\.0\.1:\d+$/);
      if(match)ok(match[0]);
    });
    child.once('error',fail);
    child.once('exit',()=>fail(Error('Could not start local demo.')));
  });
  const page=await fetch(url);
  assert.equal(page.status,200);
  const content=await page.text();
  assert.ok(content.includes("connect-src 'self'"));
  assert.equal((await fetch(url+'/status').then(r=>r.json())).model,null);
  for(const route of ['/plan','/triage']){
    const post=origin=>fetch(url+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'});
    assert.equal((await post('https://unrelated.invalid')).status,403);
    assert.equal((await post(url)).status,503);
  }
  assert.equal((await fetch(url+'/.env')).status,404);
  if(!content.includes('data-storage="on"')){
    assert.ok(!process.getBuiltinModule?.('node:sqlite'));
    console.log('Workspaces unavailable: run this gate on Node 22.13+ or 24 for the storage tests.');
    return;
  }
  const unlock=async(mode,extra={})=>{
    const r=await fetch(url+'/vault',{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},
      body:JSON.stringify({mode,passphrase:'synthetic secret phrase',confirm:'synthetic secret phrase',...extra})});
    assert.equal(r.status,200);
    return r.json();
  };
  const state=await unlock('status');
  let token='';
  const post=async(body,status=200,origin=url)=>{
    const reply=await fetch(url+'/workspace',{method:'POST',headers:{'X-BMF-Session':token,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal(reply.status,status);
    return reply.json();
  };
  await post({action:'list'},401);
  const interpret=(origin)=>fetch(url+'/interpret',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'});
  assert.equal((await interpret(url)).status,401);
  assert.equal((await interpret('https://unrelated.invalid')).status,403);
  token=(await unlock(state.exists?'open':'create')).token;
  assert.equal(token.length,64);
  await post({action:'list'},403,'https://unrelated.invalid');
  assert.equal((await fetch(url+'/workspace')).status,404);
  await test(post);
}finally{
  clearTimeout(timeout);
  if(child.exitCode===null&&!child.signalCode){const stopped=once(child,'exit');child.kill();await stopped;}
}
}

const date='2026-12-18';
const makeDay=(shop,alias)=>({
  format:'daylist-1',sample:false,input:{shop,date,roster:'ID|Name\n007|'+alias,updates:'#007 skip'},
  decisions:[{index:0,source:'#007 skip',outcome:'edit',reason:alias+' confirmed'}]
});
const first=makeDay('Kitchen','Bee'), second=makeDay('Dairy','Oak');
const layout={signature:'b'.repeat(64),columns:[1,0,-1,-1,-1]};
const create={action:'save',id:null,version:0,update:false};
const list={action:'list'};
let a,b,studioId,studioVersion;
let trained,baseModel,stock,printRun,hand,planner;
const stockGrid=(ids)=>({title:'Parts',headers:['SKU','On hand','Threshold'],rows:ids.map((id,i)=>({row:2+i,cells:[id,'1','2']}))});
const labRef=r=>({action:'lab',id:r.id,name:r.name,version:r.version,confirmed:true});
const source=(shop)=>({
  format:'daylist-ops-1',workspace:shop.id,shop:'Kitchen',asOf:date,exportedAt:'2026-12-18T03:00:00.000Z',
  preview:false,warnings:[],visits:[],balances:[{id:'007',name:'Bee',paise:12345}],
  subscriptions:[{id:'007',name:'Bee',ref:1,status:'ACTIVE',plan:'Weekly',gift:false,renewalAfter:null}]
});
try {
  await launch(async post=>{
    assert.deepEqual(await post(list),{shops:[]});
    await post({...create,day:{...first,sample:true}},400);
    await post({...create,day:first,layout:{...layout,columns:[0,0,-1,-1,-1]}},400);
    await post({...create,day:{...first,decisions:[{...first.decisions[0],source:'wrong'}]}},400);
    a=await post({...create,day:first,layout});
    b=await post({...create,day:second});
    const approve={...a,action:'approve',name:first.input.shop,notes:{Payment:'Check the bank reference.'}};
    await post(approve,400);
    await post({...approve,confirmed:true,notes:{send:'paid'}},400);
    await post({...approve,name:'Dairy',confirmed:true},409);
    a.version=(await post({...approve,confirmed:true})).version;
    await post({...approve,confirmed:true},409);
    const attach={...a,name:'Kitchen',action:'attach',operations:source(a),confirmed:true};
    await post({...attach,confirmed:false},400);
    await post({...attach,...b,name:'Dairy'},400);
    await post({...attach,operations:{...source(a),workspace:b.id}},400);
    a.version=(await post(attach)).version;
    await post(attach,409);
    await post({...attach,...a},409);
    await post({...attach,...a,operations:{...source(a),exportedAt:'2026-12-17T01:00:00.000Z'}},409);
    assert.notEqual(a.id,b.id);
    await post({...create,day:makeDay('  KITCHEN ','Other')},409);
    await post({...create,...a,update:true,day:second},409);
    await post({...create,...a,day:first},409);
    await post({...create,...a,update:true,day:makeDay('Kitchen','Other')},409);
    const index=await post(list);
    assert.equal(index.shops.length,2);
    const fields={id:0,date:1,collect:2,note:3};
    const plan={table:0,fields,zone:'Asia/Kolkata',stages:[],links:[],context:'PRIVATE_PLANNER_NOTE',reviews:[]};
    const createdPlan=await post({action:'lab',op:'create',name:'Planner Test',id:null,version:0,confirmed:true,
      tables:[{title:'Gift',headers:['ID','Due','Collect','Note'],rows:[{row:2,cells:['G17','2027-01-01','1200','gift paid']}]}],plan});
    const updatePlan={...labRef(createdPlan),op:'plan',plan:{...plan,reviews:[{row:2,noCollection:true,noteChecked:true}]}};
    planner=await post(updatePlan);
    await post(updatePlan,409);
    await post({...labRef(planner),op:'plan',plan:{...plan,fields:{id:0,date:0}}},400);
    assert.doesNotMatch(JSON.stringify(index),/Bee|Oak|#007|confirmed|skip|bank reference/);
    const connect={action:'connect',name:'Laundry',id:null,version:0,data:{tables:[
      {title:'People',role:'register',facts:[{id:'007',name:'Dot',status:'Active',row:2,ignored:'do not keep'}]},
      {title:'History',role:'visits',facts:['2026-11-27','2026-12-04','2026-12-11'].map((d,i)=>({row:i+2,id:'007',date:d,slot:'8 am'}))}
    ]}};
    await post(connect,400);
    const loaded=await post({...connect,confirmed:true});
    assert.doesNotMatch(JSON.stringify(loaded),/do not keep/);
    studioId=loaded.id;
    const review={action:'teach',date,name:'Laundry',id:studioId,version:loaded.version,
      review:{key:'007:5',choice:'approve',slot:'10:30 am',reason:'Corrected on test PC'}};
    await post(review,400);
    await post({...review,id:b.id,confirmed:true},409);
    const approved=await post({...review,confirmed:true});
    assert.equal(approved.memory.history[0].slot,'10:30 am');
    studioVersion=approved.version;
    await post({...review,confirmed:true},409);
    await post({...review,confirmed:true,version:studioVersion,review:{...review.review,key:'missing:5'}},400);
    assert.equal(approved.memory.learners.action.samples,1);
    const setup={action:'lab',op:'create',name:'Bike workshop',id:null,version:0,
      tables:[{title:'Intake',headers:['Asset ID','Fault','Team'],rows:['scratch','scratch','scratch','crack','crack','crack'].map((f,i)=>
        ({row:i+2,cells:['B-'+i,f,i<3?'Paint':'Frame']}))}]};
    await post(setup,400);
    const fresh=await post({...setup,confirmed:true});
    const parts=await post({action:'lab',op:'create',id:null,version:0,name:'Parts Store',tables:[stockGrid(['STORE-SKU-0004'])],confirmed:true});
    const approveRoutine={...labRef(parts),op:'operate',actionData:{event:'enable',rule:{
      kind:'stock',table:0,id:0,status:-1,stage:'',value:1,limit:2,team:'Back office'}}};
    await post({...approveRoutine,confirmed:false},400);
    const active=await post(approveRoutine);
    await post(approveRoutine,409);
    await post({...labRef(active),op:'operate',actionData:{event:'charge',number:1,row:2}},400);
    stock=await post({...labRef(active),op:'operate',actionData:{event:'done',number:1,row:2}});
    const runs={title:'Runs',headers:['Batch','Ordered','Printed','Proof'],
      rows:[{row:2,cells:['T1','8','5','P1']},{row:3,cells:['T2','4','3','P2']}]};
    const proofs={title:'Proofs',headers:['Key','Signoff'],rows:[{row:2,cells:['P1','Approved']}]};
    const printing=await post({action:'lab',op:'create',id:null,version:0,name:'Print',tables:[runs,proofs],confirmed:true});
    const queue=await post({...labRef(printing),op:'operate',actionData:{event:'enable',rule:{
      kind:'custom',team:'Press',table:0,id:0,status:-1,stage:'',value:-1,limit:-1,zone:'Europe/Paris',
      workflow:{task:'Check short runs',all:[{field:2,op:'belowField',arg:'1'}],
        link:{table:1,field:3,key:0,verify:1,expected:'Approved'}}}}});
    await post({...labRef(queue),op:'operate',actionData:{event:'done',number:1,row:3}},400);
    const completed=await post({...labRef(queue),op:'operate',actionData:{event:'done',number:1,row:2}});
    const update={...labRef(completed),op:'refresh',index:1,key:0,removedCount:0,
      tables:[{...proofs,rows:[...proofs.rows,{row:3,cells:['P2','Approved']}]}]};
    await post({...update,confirmed:false},400);
    await post({...update,removedCount:1},400);
    printRun=await post(update);
    const missing=stockGrid(['A1','A2']);missing.rows[1].cells[1]='';
    const manual=await post({action:'lab',op:'create',name:'Handmade',id:null,version:0,tables:[missing],confirmed:true});
    const started=await post({...approveRoutine,...labRef(manual)});
    const answer={...labRef(started),op:'answer',answer:{number:1,row:3,field:1,value:'1'}};
    await post({...answer,confirmed:false},400);
    await post({...answer,answer:{...answer.answer,row:2}},400);
    hand=await post(answer);
    await post(answer,409);
    await post(update,409);
    const train={...labRef(fresh),op:'train',task:{table:0,target:2,inputs:[1]}};
    await post({...train,task:{table:0,target:2,inputs:[2]}},400);
    const fitted=await post(train);
    baseModel=fitted.archive.model;
    trained=await post({...labRef(fitted),op:'correct',lesson:{row:2,label:'Frame'}});
    assert.notDeepEqual(trained.archive.model.weights,baseModel.weights);
    await post({...labRef(fitted),op:'correct',lesson:{row:3,label:'Frame'}},409);
    await post({...labRef(trained),op:'read',id:b.id},409);
    assert.equal((await post({...labRef(trained),op:'read',id:b.id,version:b.version,name:'Dairy'})).archive,null);
  });
  await launch(async post=>{
    const read=(shop,when=date)=>post({action:'open',id:shop.id,date:when});
    const reopened=await post({...labRef(planner),op:'read'});
    assert.deepEqual(reopened.archive.plan.reviews,[{row:2,noCollection:true,noteChecked:true}]);
    assert.equal(reopened.archive.tables[0].rows[0].cells[2],'1200');
    const revised={...reopened.archive.tables[0],rows:[{row:2,cells:['G17','2027-01-01','1500','gift paid']}]};
    const update={...labRef(planner),op:'updatePlan',tables:[revised],index:0,removedCount:0};
    await post({...update,removedCount:1},400);
    const updatedBook=await post(update);
    assert.equal(updatedBook.archive.tables[0].rows[0].cells[2],'1500');
    assert.deepEqual(updatedBook.archive.plan.reviews,[]);
    await post(update,409);
    console.log('Planner: verified receipt check and original after restart, stale writes, invalid mappings and protected interpretation.');
    const parts=await post({...labRef(stock),op:'append',index:0,tables:[stockGrid(['STORE-SKU-0005'])]});
    assert.deepEqual(parts.archive.journal.map(e=>e.event),['enable','done']);
    assert.equal(parts.archive.routines[0].team,'Back office');
    assert.equal(parts.archive.tables[0].rows.length,2);
    const stillThere=await post({...labRef(hand),op:'read'});
    assert.equal(stillThere.archive.tables[0].rows[1].cells[1],'1');
    assert.deepEqual(stillThere.archive.origins,[{table:0,row:4,fields:[1]}]);
    const original=await post({...labRef(stillThere),op:'undoRefresh'});
    assert.equal(original.archive.tables[0].rows[1].cells[1],'');
    assert.equal(original.archive.origins,undefined);
    const checked=await post({...labRef(printRun),op:'read'});
    assert.equal(checked.archive.routines[0].zone,'Europe/Paris');
    assert.equal(checked.archive.journal[1].linkedRow,2);
    assert.equal(checked.archive.previous.before.rows.length,1);
    assert.equal(checked.archive.tables[1].rows.length,2);
    const rollback=await post({...labRef(checked),op:'undoRefresh'});
    assert.equal(rollback.archive.tables[1].rows.length,1);
    await post({...labRef(rollback),op:'operate',actionData:{event:'done',number:1,row:3}},400);
    await post({...labRef(checked),op:'undoRefresh'},409);
    console.log('Custom routine, cross-list checks, snapshot refresh, restart and undo verified.');
    const restored=await post({...labRef(trained),op:'read'});
    assert.deepEqual(restored.archive.model,trained.archive.model);
    const undone=await post({...labRef(restored),op:'correct',lesson:{row:2,label:''}});
    assert.deepEqual(undone.archive.model,baseModel);
    const reviewModel={...a,name:'Kitchen',action:'reviewModel',date};
    assert.equal((await post(reviewModel)).model.samples,0);
    assert.equal((await post({...reviewModel,date:'2026-12-19'})).model.samples,1);
    console.log('Local models: restart, changed weights, exact undo, cutoff, version and business isolation verified.');
    const rules=(shop,name)=>post({...shop,name,action:'rules'});
    const operations=(shop,name)=>post({...shop,name,action:'operations'});
    assert.deepEqual((await operations(a,'Kitchen')).operations,source(a));
    assert.equal((await operations(b,'Dairy')).operations,null);
    const refreshed={...source(a),exportedAt:'2026-12-18T04:00:00.000Z',balances:[]};
    a.version=(await post({...a,name:'Kitchen',action:'attach',operations:refreshed,confirmed:true})).version;
    assert.deepEqual((await operations(a,'Kitchen')).operations,refreshed);
    assert.deepEqual((await rules(a,'Kitchen')).notes,{Payment:'Check the bank reference.'});
    assert.deepEqual((await rules(b,'Dairy')).notes,{});
    const change=async notes=>{
      const reply=await post({...a,name:'Kitchen',action:'approve',notes,confirmed:true});
      a.version=reply.version;
      assert.deepEqual((await rules(a,'Kitchen')).notes,notes);
    };
    await change({Payment:'Ask the owner to verify.'});
    await change({});
    assert.deepEqual(await read(a),{...a,day:first,layout});
    assert.deepEqual(await read(b),{...b,day:second,layout:null});
    const updated={...first,decisions:[]};
    const next=await post({...create,...a,update:true,day:updated});
    await post({...create,...a,update:true,day:first},409);
    assert.deepEqual((await read(a)).day,updated);
    const tomorrow='2026-12-19';
    const newDay={...first,input:{...first.input,date:tomorrow}};
    await post({...create,...next,day:newDay});
    assert.deepEqual((await read(a,tomorrow)).day,newDay);
    assert.deepEqual((await read(a)).day,updated);
    await post({action:'open',id:b.id,date:tomorrow},404);
    assert.deepEqual(await read(b),{...b,day:second,layout:null});
    assert.deepEqual((await post(list)).shops.find(shop=>shop.id===a.id).dates,[tomorrow,date]);
    const load={action:'studio',id:studioId,version:studioVersion,name:'Laundry'};
    const studio=await post(load);
    assert.equal(studio.memory.history.length,1);
    assert.equal(studio.memory.history[0].slot,'10:30 am');
    assert.equal((await post({...load,...b,name:'Dairy'})).memory,null);
    const revoked=await post({...load,action:'teach',date,confirmed:true,review:{key:'007:5',choice:'reset',slot:'',reason:'Recheck'}});
    assert.equal(revoked.memory.history.at(-1).choice,'reset');
    assert.equal(revoked.memory.history.length,2);
    console.log('Studio: verified explicit approval, restart, isolated history, stale writes, field projection and reset.');
    console.log('Workspaces: verified two shops with ID 007, restart, decisions, dates, column preferences, rule approval, corrections, removal, stale writes and cross-origin rejection.');
  });
  const file=await readFile(resolve(storage,'daylist-main.vault'));
  assert.ok(!file.includes('PRIVATE_PLANNER_NOTE'));
  for (const text of ['SQLite format 3','synthetic secret phrase','Back office','STORE-SKU-0004','Dairy','Bike workshop'])assert.ok(!file.includes(text));
  console.log('Encrypted workspace: verified access control, queue persistence, append, stale saves and ciphertext on disk.');
  console.log('Daylist: verified offline script hash, no external assets and loopback-only tools without a model.');
}finally{
  await unlink(resolve(storage,'daylist-main.vault')).catch(e=>{ if(e.code!=='ENOENT') throw e; });
  await rmdir(storage);
}
