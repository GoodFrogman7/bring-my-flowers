// Synthetic only. Fixtures originate as business facts, not application rows.
// Encode them into spreadsheets AFTER deriving expected decisions. Do not
// call a production rule or data conversion function from the reference model.
'use strict';
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {writeFileSync,mkdirSync,mkdtempSync}=require('node:fs');
const {join}=require('node:path');
const {readDelimited}=require('../src/business/dayImport');
const {headerRow,keepColumns,newArchive,appendRecords}=require('../src/business/discovery');
const {operate,runQueue}=require('../src/business/workQueue');
const {businessDay}=require('../src/business/workflow');
const {refreshRecords,undoRefresh}=require('../src/business/refresh');

const args=process.argv.slice(2);
function integer(i,fallback,max){
  if(args[i]===undefined)return fallback;
  const n=Number(args[i]);
  if(!/^\d+$/.test(args[i])||n<1||n>max)throw Error('Use seed, days (1–730), rows (24–1500), replicas (1–12).');
  return n;
}
const seed=integer(0,1729,2147483647),days=integer(1,30,730),size=integer(2,64,1500),replicas=integer(3,1,12);
if(size<24||args.length>4)throw Error('Expected at least 24 records and at most four parameters.');
function random(key){
  let x=key>>>0||31;
  return max=>{x^=x<<13;x^=x>>>17;x^=x<<5;return Math.floor((x>>>0)*max/4294967296);};
}
const at=(d,n=0)=>new Date(Date.parse(d+'T12:00:00Z')+86400000*n).toISOString().slice(0,10);
const C=(field,op,arg='')=>({field,op,arg});
const qty=f=>f.qty==null||f.need==null?'hold':f.qty<f.need?'open':'skip';
const gate=(f,ref)=>ref?.granted&&!ref?.veto?'open':'hold';
const slot=(f,cutoff)=>!f.date?'hold':f.date<=cutoff?'open':'skip';
const profiles=[
  ['Bakery','Asia/Kolkata','Check short pickup trays','Pickup','Ready','Promised',[C(2,'equals','Pickup'),C(3,'belowField','4')],false,
    f=>f.selected?qty(f):'skip'],
  ['Print studio','Europe/Paris','Check short foil runs after signoff','Foil','Printed','Ordered',[C(2,'equals','Foil'),C(3,'belowField','4')],true,
    (f,r)=>!f.selected?'skip':qty(f)==='open'?gate(f,r):qty(f)],
  ['Tool rental','America/Los_Angeles','Return within two days without a log','Hired','Used','Limit',[C(5,'due','2'),C(6,'missing')],false,
    (f,r,d)=>f.logged?'skip':slot(f,at(d,2))],
  ['Music school','Australia/Sydney','Room missing for a drum lesson','Drums','Seats','Booked',[C(2,'equals','Drums'),C(6,'missing')],false,
    f=>f.selected&&!f.logged?'open':'skip'],
  ['Florist','Asia/Kathmandu','Review gift orders with a different payer','Gift','Stems','Required',[C(2,'equals','Gift'),C(9,'differs','10')],false,
    f=>!f.selected?'skip':f.unknownPayer?'hold':f.different?'open':'skip'],
  ['Textile mill','Europe/London','Log received and units over cap','Roll','Scrap','Cap',[C(6,'present'),C(3,'aboveField','4')],false,
    f=>!f.logged?'skip':f.qty==null||f.need==null?'hold':f.qty>f.need?'open':'skip'],
  ['Bookshop','America/New_York','Stock at or below threshold','Shelf','On hand','Minimum','stock',false,
    f=>f.qty==null||f.need==null?'hold':f.qty<=f.need?'open':'skip'],
  ['Bike repair','Pacific/Auckland','Due today or overdue','Service','Parts','Required','due',false,
    (f,r,d)=>slot(f,d)],
  ['Rental laundry','America/St_Johns','Review positive balance','Standard','Balance','Deposit','balance',false,
    f=>f.qty==null?'hold':f.qty>0?'open':'skip'],
  ['Photo lab','America/Phoenix','Review signed digital orders','Digital','Copies','Size',[C(2,'equals','Digital'),C(6,'present')],true,
    (f,r)=>!f.selected||!f.logged?'skip':gate(f,r)],
  ['Catering','Pacific/Kiritimati','Large pickup within the next week','Pickup','Guests','Capacity',[C(2,'equals','Pickup'),C(3,'atLeast','12.5000'),C(5,'due','7')],true,
    (f,r,d)=>!f.selected||(f.qty!=null&&f.qty<125000)||(f.date&&f.date>at(d,7))?'skip':f.qty==null||!f.date?'hold':gate(f,r)],
  ['Parts counter','Africa/Nairobi','Check small quantities on open requests','Parts','Remaining','Target',[C(3,'atMost','0.0125')],true,
    (f,r)=>f.qty==null?'hold':f.qty>125?'skip':gate(f,r)]
];
const identifier=i=>String(i).padStart(6,'0');
const encodeAmount=n=>n==null?'':Math.trunc(n/10000)+'.'+String(n%10000).padStart(4,'0');
const badNumber=['','₹15','1,00','1e5','3.45678','-1','=1+3','N/A','1 200'];
const blocked=['Pending review','Unverified','रद्द','Suspended','Failed','On hold','Unexpected','Not approved','Re\u200bjected',''];
function createFact(rand,id,day,anchor=false){
  const values=[0,1,124,125,126,10000,124999,125000,125001,999999999,rand(500000)];
  const qty=rand(8)?values[rand(values.length)]:null;
  const need=rand(10)?(rand(4)?values[rand(values.length)]:qty):null;
  const f={id,qty,need,selected:rand(4)!==0,logged:!!rand(2),phase:rand(12),veto:!rand(11),
    check:rand(blocked.length),when:rand(3),date:rand(8)?at(day,rand(18)-5):null,
    different:!!rand(2),unknownPayer:!rand(9),proof:rand(34),bad:rand(badNumber.length)};
  if(anchor)Object.assign(f,{qty:125,need:125001,phase:2,veto:false,selected:true,proof:0,logged:false,date:day,different:true,unknownPayer:false});
  return f;
}
function render(f,category){
  const code=identifier(f.id),when=f.date?f.when?f.date:f.date.split('-').reverse().join('/'):(f.bad%2?'2027-02-29':'');
  return [code,f.phase===0?'':f.phase===1?'Cancelled':'Open',f.selected?category:'Other',
    f.qty==null?badNumber[f.bad]:encodeAmount(f.qty),f.need==null?badNumber[f.bad]:encodeAmount(f.need),
    when,f.logged?'Filed, "checked"':'',identifier(f.proof),f.veto?blocked[f.check]:'Clear',
    f.unknownPayer?'':'BX'+code,(f.different?'RX':'BX')+code];
}
function shuffle(xs,r){
  const a=xs.slice();
  for(let i=a.length-1;i>0;i--){const j=r(i+1);[a[i],a[j]]=[a[j],a[i]];}
  return a;
}
function importing(title,header,data,r,metrics,initial=false){
  const order=initial?header.map((_,i)=>i):shuffle(header.map((_,i)=>i),r);
  const delim=r(2)?',':'\t';
  const escape=s=>'"'+s.replaceAll('"','""')+'"';
  const text=(r(2)?'\uFEFF':'')+(r(3)?'':'Export\r\n')+[header,...shuffle(data,r)].map((row,i)=>order.map(j=>escape(row[j])).join(delim)+
    (i>0&&i%35===0?'\r\n':'')).join('\r\n');
  const raw=readDelimited(text,delim);
  const grid=keepColumns(title,raw,headerRow(raw),header.map((_,i)=>i),true);
  assert.equal(grid.rows.length,data.length);
  assert.deepEqual(grid.headers,order.map(i=>header[i]));
  metrics[delim===','?'csv':'tsv']++;
  return grid;
}
function session(profile,index,replica){
  const [name,zone,goal,category,left,right,logic,linked,gold]=profile;
  const stats={name,zone,replica,days:0,csv:0,tsv:0,records:0,open:0,hold:0,skip:0,done:0,
    completions:0,duplicateBlocks:0,reopens:0,restores:0,pauses:0,changes:0,fullComparisons:0,checks:0,mutationsCaught:0};
  const rand=random(seed+index*1000003+replica*538109);
  const approval=['Release status','Owner signoff','Approval','Authorization'][(index+replica)%4];
  const head=['Job ID','Stage','Channel',left,right,'Due date','Log','Approval ID',approval,'Buyer','Recipient'];
  const refHead=['Approval ID','Signoff','Release status','Revision'];
  const kind=Array.isArray(logic)?'custom':logic;
  const rule={kind,table:0,id:0,status:1,stage:'Open',value:kind==='custom'?-1:kind==='due'?5:3,
    limit:kind==='stock'?4:-1,team:'Local review',zone};
  if(kind==='custom')rule.workflow={task:goal,all:logic,...(linked?{link:{table:1,field:7,key:0,verify:1,expected:'Approved'}}:{})};
  const start=Date.parse(['2027-12-15','2028-02-15','2028-10-18','2027-03-01'][(index+replica)%4]+'T00:00:00Z');
  const clock=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:zone});
  const facts=new Map(),completed=new Map();
  const refs=Array.from({length:31},(_,key)=>({key,granted:key%4!==3,veto:key%9===5,revision:1}));
  let archive,day,instant;
  function answer(f){
    if(f.phase===0)return 'hold';
    if(f.phase===1)return 'skip';
    if(f.veto)return 'hold';
    const reference=refs[f.proof];
    const expected=gold(f,reference,day);
    if(expected==='open'&&completed.has(f.id)&&(!linked||completed.get(f.id)===reference?.revision))return 'done';
    return expected;
  }
  function match(a,daily=false){
    const q=runQueue(a,a.routines[0],day,1);
    const actual=new Map();
    for(const [state,rows] of [['open',q.active],['hold',q.held.flatMap(g=>g.rows)],['done',q.finished]])
      for(const n of rows){if(actual.has(n))throw Error('Repeated decision '+n);actual.set(n,state);}
    const seen=new Set();
    let skipped=0;
    for(const r of a.tables[0].rows){
      const key=Number(r.cells[0]),f=facts.get(key);
      if(!f||seen.has(key))throw Error('Lost or duplicated job');
      seen.add(key);
      const expected=answer(f),v=actual.get(r.row)||'skip';
      if(!actual.has(r.row))skipped++;else actual.delete(r.row);
      if(v!==expected)throw Error([name,'day '+day,'replica '+replica,'job '+key,'expected '+expected,'got '+v].join(' / '));
      if(daily)stats[v]++;
    }
    assert.equal(skipped,q.other);
    assert.equal(seen.size,facts.size);
    assert.equal(actual.size,0);
    stats.fullComparisons++;stats.checks+=facts.size;
    if(daily){stats.records+=facts.size;stats.days++;}
    return q;
  }
  for(let d=0;d<days;d++){
    instant=new Date(start+86400000*d+[0,3599000,7*3600000,12*3600000,23*3600000][d%5]);
    day=clock.format(instant).split('/').reverse().join('-');
    assert.equal(businessDay(zone,instant),day);
    if(d===0){
      for(let i=0;i<size;i++)facts.set(i,createFact(rand,i,day,i===0));
    }else{
      for(const [id,f] of facts)if(rand(7)===0){
        const updated=createFact(rand,id,day);
        if(JSON.stringify(render(updated,category))!==JSON.stringify(render(f,category))){
          completed.delete(id);stats.changes++;
        }
        facts.set(id,updated);
      }
      const prior=d-1;
      facts.delete(prior);completed.delete(prior);
      facts.set(size+prior,createFact(rand,size+prior,day));
      if(linked&&d%2===0){
        const j=1+rand(refs.length-1),ref=refs[j];ref.revision++;ref.granted=!!rand(2);ref.veto=!rand(6);
        const grid=importRefs();
        archive=refreshRecords(archive,1,grid,0,0);
      }
    }
    function importRefs(){
      return importing('Signoffs',refHead,refs.map(r=>[identifier(r.key),r.granted?'Approved':'Awaiting',r.veto?'Not approved':'Verified',String(r.revision)]),rand,stats,d===0);
    }
    const grid=importing(name,head,[...facts.values()].map(f=>render(f,category)),rand,stats,d===0);
    if(!archive){
      archive=operate(newArchive(linked?[grid,importRefs()]:[grid]),{event:'enable',rule},instant);
    }else{
      const before=archive;
      archive=refreshRecords(before,0,grid,0,1);
      if(d%11===0){
        const restored=undoRefresh(archive);
        assert.deepEqual(restored.tables,before.tables);
        assert.deepEqual(restored.journal,before.journal);
        const repeated=refreshRecords(restored,0,grid,0,1);
        assert.deepEqual(match(repeated).active.length,match(archive).active.length);
        archive=repeated;stats.restores++;
      }
    }
    if(d%5===0)archive=JSON.parse(JSON.stringify(archive));
    const q=match(archive,true);
    if(q.active.length){
      const row=q.active[rand(q.active.length)],f=facts.get(Number(archive.tables[0].rows.find(r=>r.row===row).cells[0]));
      archive=operate(archive,{event:'done',number:1,row},instant);
      completed.set(f.id,refs[f.proof]?.revision??0);stats.completions++;
      assert.throws(()=>operate(archive,{event:'done',number:1,row},instant),/not available/);
      stats.duplicateBlocks++;
    }
    if(q.finished.length&&d%4===0){
      const row=q.finished[0],id=Number(archive.tables[0].rows.find(r=>r.row===row).cells[0]);
      archive=operate(archive,{event:'reopen',number:1,row},instant);
      completed.delete(id);stats.reopens++;
    }
    if(d%17===0){
      archive=operate(archive,{event:'pause',number:1},instant);
      assert.throws(()=>operate(archive,{event:'done',number:1,row:2},instant));
      archive=operate(archive,{event:'resume',number:1},instant);stats.pauses++;
    }
    match(archive);
    if(d%13===0){
      // Positive control. Deliberately duplicate an ID on a detached copy.
      const row=archive.tables[0].rows[0];
      const broken=appendRecords(archive,0,{title:name,headers:head,rows:[row]});
      const holds=runQueue(broken,broken.routines[0],day,1).held;
      assert(holds.some(h=>h.rows.includes(row.row)&&h.rows.includes(broken.tables[0].rows.at(-1).row)));
      stats.mutationsCaught++;
    }
  }
  assert.equal(stats.records,stats.open+stats.skip+stats.hold+stats.done);
  return stats;
}
const out={seed,days,size,replicas,results:[],totals:{}};
const start=performance.now();
for(let i=0;i<profiles.length;i++)for(let rep=0;rep<replicas;rep++){
  const s=session(profiles[i],i,rep);
  out.results.push(s);
  for(const [k,n] of Object.entries(s))if(typeof n==='number'&&k!=='replica')out.totals[k]=(out.totals[k]||0)+n;
  if(rep===replicas-1)console.log(profiles[i][0]+' · '+days*replicas+' days passed');
}
out.seconds=Math.round((performance.now()-start)/100)/10;
const dir=join(__dirname,'..','.pilot','business-trials');
mkdirSync(dir,{recursive:true});
const dest=mkdtempSync(join(dir,'trial-'+seed+'-'));
writeFileSync(join(dest,'results.json'),JSON.stringify(out,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(out.totals)+' / '+out.seconds+' seconds');
console.log(dest);
