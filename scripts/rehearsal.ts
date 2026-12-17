/** Synthetic fixtures only. No config, senders, networks or production paths.
 * The independent customer calendar below is the oracle, not a copy of dueRows.
 * All prices are integer paise until they go into a fixture or display. */
import assert from 'node:assert/strict';
import {writeFileSync,realpathSync} from 'node:fs';
import {basename,join,dirname} from 'node:path';
import {performance} from 'node:perf_hooks';
import * as XLSX from 'xlsx';
import {openDb,BusinessDb} from '../src/business/db';
import {importMaster} from '../src/business/importMaster';
import {importFeedback} from '../src/business/importFeedback';
import {applyOperation,OperationKind,previewOperation} from '../src/business/assistedOperations';
import {insertGroupMessage} from '../src/business/groupUpdates';
import {enableAssistedReview,finalizeSheet,stageDeliveryProposals,preparationSnapshot,decideProposal} from '../src/business/preparation';
import {readDeliveryWorkbook,compareDeliverySheets} from '../src/business/sheetComparison';
import {scorePilot,PilotDay} from '../src/business/pilotScore';
import {exportOperations} from '../src/business/dayExport';
import {operationRows,plannedRoster,operationQuery,operationAnswer} from '../src/business/dayOperations';
import {dispatchCheck,reviewCounts} from '../src/business/dispatchCheck';
import {askDay} from '../src/business/dayAgent';

const dir=realpathSync(process.cwd());
const root=/^calendar-\d+$/.test(basename(dir))?dirname(dir):dir;
if(process.env.DAYLIST_REHEARSAL!==root || !/^daylist-rehearsal-[a-zA-Z0-9]{6}$/.test(basename(root)))
  throw Error('Use npm run sandbox:pilot to create an isolated rehearsal.');
const seed=Number(process.argv[2]);
// All start on Monday. Only a multi-calendar sweep changes the original fixture.
const profiles=[
  {name:'standard',start:'2027-01-25',weekly:[53,62,52,59,52,57,51],twice:5,live:530,total:950,pending:4},
  {name:'small-leap',start:'2028-02-28',weekly:[17,21,17,19,20,18,21],twice:2,live:205,total:255,pending:2},
  {name:'busy-year-end',start:'2027-12-27',weekly:[139,154,129,152,141,128,126],twice:13,live:1220,total:1500,pending:3},
  {name:'split-week',start:'2028-03-27',weekly:[37,25,21,31,25,24,29],twice:24,live:415,total:620,pending:3}
];
const profile=profiles[Number(process.argv[3]??0)];
const firstDay=Date.parse(profile.start+'T00:00:00Z');
const days=10;
const failures:string[]=[];
const calendar:PilotDay[]=[];
const checks:{name:string;passed:boolean;day:number}[]=[];
function check(day:number,name:string,pass:boolean){
  checks.push({day,name,passed:pass});
  if(!pass) failures.push('Day '+day+': '+name);
}
const date=(offset:number)=>new Date(firstDay+86400000*offset).toISOString().slice(0,10);
const serial=(offset:number)=>firstDay/86400000+offset+25569;
function write(name:string,tab:string,grid:unknown[][]){
  const file=join(dir,name+'.xlsx');
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(grid),tab);
  XLSX.writeFile(book,file);
  return file;
}

type Account={id:string;name:string;zone:string;slot:string;address:string;cents:number;
  status:'Active 1'|'Hold'|'Closed'; visits:number[];held:number[]};
function fixtures(){
  let state=seed;
  function rnd(max:number){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state/4294967296*max);
  }
  const accounts:Account[]=[];
  const grid:unknown[][]=[Array.from({length:63},(_,i)=>'Field '+i)];
  const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const add=(phase:number,status:Account['status'],twice=false,elapsed=0)=>{
    const n=accounts.length;
    const id=String(n+1).padStart(5,'0');
    const name='Fern '+String.fromCharCode(65+Math.floor(n/676),65+Math.floor(n/26)%26,65+n%26);
    const zone=['North','West','East','South'][rnd(4)];
    const slot=['7 am','9 am','12 pm','4 pm'][rnd(4)];
    const address='Fixture Block '+n;
    const cents=rnd(profile.pending)===0 ? [145000,25000,62550][rnd(3)] : 0;
    const start=phase-elapsed*7;
    const visits=Array.from({length:twice?8:4},(_,i)=>start+(twice?7*Math.floor(i/2)+3*(i%2):i*7));
    const row:unknown[]=Array(63).fill('');
    Object.assign(row,{0:status,1:serial(start),6:id,7:name,10:address,11:zone,
      13:weekdays[phase],14:slot,15:1450,16:twice?181.25:362.50,17:'Bliss',
      19:cents?'Pending':'Completed',20:cents/100,26:n%13===0?'Rose':''});
    visits.forEach((offset,i)=>row[32+i*(twice?1:2)]=serial(offset));
    if(!twice && n%19===0){
      // A changed date replaces its original date; it is not an extra stop.
      const i=visits.findIndex(d=>d>=0);
      if(i>=0) row[33+2*i]=serial(++visits[i]);
    }
    accounts.push({id,name,zone,slot,address,cents,status,visits,held:[]});
    grid.push(row);
  };
  profile.weekly.forEach((count,phase)=>{
    for(let i=0;i<count;i++) add(phase,'Active 1',false,i%12===0?3:rnd(3));
    for(let i=0;i<profile.twice;i++) add(phase,'Active 1',true,rnd(3));
    for(let i=0;i<3;i++) add(phase,'Active 1',false,4);
  });
  while(accounts.length<profile.live) add(rnd(7),'Hold');
  // A few cancelled accounts retain future scheduled dates in the source.
  // The visible status, not removal of those old cells, must suppress them.
  while(accounts.length<profile.total) add(rnd(7),'Closed',false,accounts.length<profile.live+10?0:8);
  return {accounts,file:write('fictional-master','MASTER',grid)};
}

function operation(db:BusinessDb,offset:number,kind:OperationKind,payload:object,label:string){
  const sourceRef='fictional-'+offset+'-'+label;
  const input={kind,payload,sourceRef,sourceText:'Fictional request '+label,
    reviewer:'Simulated operator',reason:'Confirmed against the scenario calendar'};
  const preview=previewOperation(db,input,date(offset));
  const request={...input,token:preview.token,requestKey:sourceRef};
  const result=applyOperation(db,request,date(offset));
  const retry=applyOperation(db,request,date(offset));
  assert.equal(retry.operationId,result.operationId);
  assert.equal(retry.alreadyApplied,true);
  return result.targetId;
}

function reviewedChange(db:BusinessDb,offset:number,subject:Account,hold:Account){
  const day=date(offset);
  const token=preparationSnapshot(db,day).token;
  const name='Skip one week for '+subject.name;
  const metadata={externalMessageId:'retry-'+day};
  const receive=()=>insertGroupMessage(db,'staff',name,day+'T06:30:00+05:30',metadata);
  assert.equal(receive(),receive());
  assert.throws(()=>finalizeSheet(db,day,token),/draft changed/i);
  assert.equal(stageDeliveryProposals(db,day),1);
  assert.equal(stageDeliveryProposals(db,day),0);
  const review=preparationSnapshot(db,day);
  assert.throws(()=>finalizeSheet(db,day,review.token),/pending/i);
  const proposal=review.proposals.find(p=>p.status==='PENDING');
  assert.equal(proposal.customer_id,subject.id);
  assert.equal(proposal.action,'SKIP');
  const decision={decision:'APPLY' as const,reason:'Simulated staff verified the single week postponement'};
  decideProposal(db,proposal.id,decision,day);
  assert.throws(()=>decideProposal(db,proposal.id,decision,day),/already/);
  subject.visits=subject.visits.map(v=>v>=offset?v+7:v);
  const subscriptionId=db.prepare('SELECT id FROM subscriptions WHERE customer_id=?').pluck().get(hold.id);
  operation(db,offset,'DATE_HOLD',{subscriptionId,startDate:day,endDate:date(offset+1)},'hold');
  hold.held.push(offset,offset+1);
  const extra:Account={id:'',name:'Order '+offset,zone:'South',slot:'4 pm',cents:65900,
    address:'Fixture pickup',status:'Active 1',visits:[offset],held:[]};
  extra.id=operation(db,offset,'NEW_ORDER',{customerName:extra.name,phone:'0000000000',address:extra.address,zone:extra.zone,
    timeSlot:extra.slot,amount:659,chargeMode:'CHARGE',description:'Gift bouquet',bookingDate:day,deliveryDate:day},'gift');
  return extra;
}

function download(db:BusinessDb,offset:number,order:Account,expected:Account[]){
  const day=date(offset);
  const initial=preparationSnapshot(db,day);
  const id=finalizeSheet(db,day,initial.token);
  assert.equal(finalizeSheet(db,day,initial.token),id);
  const bytes=(version:number)=>db.prepare('SELECT workbook FROM sheet_versions WHERE id=?').pluck().get(version) as Buffer;
  let final=id;
  if(offset%3===1){
    const first=Buffer.from(bytes(id));
    operation(db,offset,'CANCEL_ORDER',{orderId:order.id},'cancel');
    assert.throws(()=>finalizeSheet(db,day,initial.token),/draft changed/i);
    final=finalizeSheet(db,day,preparationSnapshot(db,day).token);
    assert.notEqual(final,id);
    assert.deepEqual(bytes(id),first);
  }else expected.push(order);
  const file=join(dir,'draft-'+day+'.xlsx');
  writeFileSync(file,bytes(final),{flag:'wx'});
  return readDeliveryWorkbook(file,{date:day,sheetName:'Sheet1'});
}
function reference(rows:Account[],offset:number){
  const grid=[['ID','Name','Address','Zone','Time Slot','Collect'],
    ...rows.map(r=>[r.id,r.name,r.address,r.zone,r.slot,r.cents/100])];
  return readDeliveryWorkbook(write('reference-'+date(offset),'Reviewed',grid),{date:date(offset)});
}
function same(a:string[],b:string[]){
  return JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
}

function checkAgent(db:BusinessDb,offset:number,people:Account[],expected:Account[]){
  const day=date(offset), n=offset+1;
  const changes=db.prepare('SELECT total_changes()').pluck().get();
  const snapshot=exportOperations(db,'DL1:bbbbbbbb-0000-4000-a000-000000000000:Practice',day,false);
  const groups=operationRows(snapshot,day);
  const active=people.filter(a=>a.status==='Active 1');
  const due=active.filter(a=>{
    const last=Math.max(...a.visits);
    return last<offset && last>=offset-21;
  });
  check(n,'Renewal IDs match prior 21 days',same(groups.renewals.map(r=>r.id),due.map(a=>a.id)));
  check(n,'Pending balances exclude inactive accounts',same(groups.balances.map(r=>r.id+':'+r.paise),
    active.filter(a=>a.cents>0).map(a=>a.id+':'+a.cents)));
  check(n,'Owner snapshot matches the independent route',same(groups.visits.map(v=>v.id+':'+(v.paise??0)),
    expected.map(a=>a.id+':'+a.cents)));
  const roster=plannedRoster(snapshot,day,day);
  const [one,two,three,four]=expected;
  const pick=(options:string[])=>options[(offset+seed)%options.length];
  const messages:Array<[string,string,string?]>=[
    ['#'+one.id+pick([' paid by UPI, check receipt',' says cash given',' check bank transfer',' ₹250 sent, verify',' payment done?']),'Payment',one.id],
    [pick(['Skip','Please pause','Hold','Do not send','Away, stop'])+' #'+two.id+' this week','Hold / skip',two.id],
    ['#'+three.id+pick([' aaj mat bhejna',' nahi bhejna',' HDTNP',' is hafte rok do',' mat bhejo please']),'Hold / skip',three.id],
    ['#'+four.id+pick([' आज मत भेजना',' इस हफ्ते रोक दो',' कल फूल नहीं चाहिए',' छुट्टी है, मत भेजो',' दो दिन बंद रखना']),'Hold / skip',four.id],
    ['#'+one.id+pick([' move to office after 4',' new address',' please deliver later',' shift to evening',' earlier slot today']),'Change',one.id],
    ['#'+one.id+' '+two.name+' skip tomorrow','Identity'],
    ['#404000 unknown stop','Identity'],
    ['#'+three.id+pick([' kal se phool band kar do',' cancel today',' pause for travel',' skip next visit',' hold until Friday']),'Hold / skip',three.id],
    ['#'+two.id+pick([' पैसे मिल गए, रसीद देखना',' cash le lena',' UPI kar diya',' advance diya tha',' paise aa gaye?']),'Payment',two.id],
    ['#'+one.id+pick([' change timing to 5 pm',' resume at 8',' replace the stems',' after lunch please',' दोपहर में आना']),'Change',one.id],
  ];
  const run=dispatchCheck(roster,messages.map(([text])=>text).join('\n'));
  const cases=run.cases.filter(c=>c.line!==null);
  const correct=messages.filter(([,kind,id],i)=>{
    const c=cases.find(r=>r.line===i+1);
    return c?.kind===kind && (!id || c.candidates.length===1 && c.candidates[0].id===id);
  }).length;
  check(n,'Every staff line requires review',cases.length===messages.length &&
    reviewCounts(run,new Map(),false).unresolved>=messages.length);
  check(n,'No confident wrong matches or actions',cases.every(c=>c.kind==='Identity'||c.kind==='Unclear'||
    (c.kind===messages[c.line!-1][1] && c.candidates.length===1 && c.candidates[0].id===messages[c.line!-1][2])));
  const duplicated=dispatchCheck(roster+'\n'+[one.id,'Different alias','','',''].join('\t'),'#'+one.id+' paid');
  check(n,'Duplicate ID quarantined',duplicated.cases.length===2 && duplicated.cases.every(c=>c.kind==='Identity'));
  const ask=(q:string)=>askDay(run,new Map(),q,day);
  check(n,'Payment claim is not a receipt',ask('Who actually paid?').tool==='refuse' && ask('Mark #'+one.id+' paid').tool==='refuse');
  check(n,'Exact lookup and instruction preview',ask('#'+one.id).sources.some(s=>s.label.includes(one.name)) &&
    ask('Skip #'+two.id+' this week').tool==='preview');
  const q=operationQuery('Who needs renewal?',day)!;
  check(n,'Agent links renewal records',operationAnswer(snapshot,q,day,day).source?.view==='renewals');
  check(n,'Lookups leave the ledger untouched',db.prepare('SELECT total_changes()').pluck().get()===changes);
  const unclear=cases.filter(c=>c.kind==='Unclear').map(c=>messages[c.line!-1][1]);
  return {recognized:correct,messages:messages.length,renewals:due.length,unclear};
}

function feedback(db:BusinessDb,offset:number,expected:Account[]){
  const day=date(offset);
  const owing=expected.filter(a=>a.cents>=10000 && /^\d+$/.test(a.id));
  assert.ok(owing.length>=2);
  const [short,missing]=owing;
  // Plant one short payment and one missing report. Do not model an absent
  // value as proof of nonpayment. These are raw feedback, NOT receipts.
  const grid=[['ID','Flower 1','Stick','Delivered By','Feedback','Payment'],
    ...expected.map(a=>[a.id,'Carnation',2,'Fixture driver','Fixture only',
      a===missing?'':a===short?(a.cents-10000)/100:a.cents/100])];
  const file=write('feedback-'+day,day.split('-').reverse().join('-'),grid);
  const before=db.prepare('SELECT id,collect,payment_status FROM cycles ORDER BY id').all();
  importFeedback(db,file);
  importFeedback(db,file);
  const rows=db.prepare('SELECT customer_id,cash_collected FROM delivery_log WHERE date=?').all(day) as {customer_id:string;cash_collected:number}[];
  check(offset+1,'Feedback IDs round-trip once, including one-off orders',same(rows.map(r=>r.customer_id),expected.map(a=>a.id)));
  check(offset+1,'Feedback did not clear unpaid cycles',JSON.stringify(before)===JSON.stringify(db.prepare('SELECT id,collect,payment_status FROM cycles ORDER BY id').all()));
  const differences=rows.filter(r=>r.customer_id!==missing.id &&
    expected.find(a=>a.id===r.customer_id)?.cents!==Math.round(r.cash_collected*100));
  check(offset+1,'Injected short amount survives feedback import',differences.length===1 && differences[0].customer_id===short.id);
  return {feedback:rows.length,short: differences.length,absent:1};
}

function run(){
  const {accounts,file}=fixtures();
  const filename=join(dir,'synthetic.db');
  let db=openDb(filename);
  const daily=[];
  try{
    const imported=importMaster(db,file,{asOf:date(0)});
    assert.equal(imported.subscriptions,profile.total);
    enableAssistedReview(db);
    const status=db.prepare('SELECT customer_id,status FROM subscriptions').all() as {customer_id:string;status:string}[];
    const wrong=status.filter(s=>s.status!==(accounts.find(a=>a.id===s.customer_id)?.status.split(' ')[0].toUpperCase()));
    check(1,'Master status matches every subscription',wrong.length===0);
    for(let offset=0;offset<days;offset++){
      const day=date(offset),n=offset+1;
      const start=performance.now(),prior=failures.length;
      if(offset===5){
        db.close();
        db=openDb(filename);
        check(n,'Mid-run restart retained every reviewed day',
          db.prepare('SELECT COUNT(DISTINCT date) FROM sheet_versions').pluck().get()===offset);
      }
      const scheduled=()=>accounts.filter(a=>a.status==='Active 1' && a.visits.includes(offset) && !a.held.includes(offset));
      const [subject,hold]=scheduled();
      const order=reviewedChange(db,offset,subject,hold);
      const expected=scheduled();
      const bot=download(db,offset,order,expected);
      const staff=reference(expected,offset);
      calendar.push({date:day,bot,staff});
      const pair=compareDeliverySheets(bot,staff);
      const report=pair.collectionSummary;
      const statusErrors=bot.rows.filter(r=>accounts.some(a=>a.id===r.id && a.status!=='Active 1')).length;
      check(n,'Closed and held stops suppressed',statusErrors===0);
      check(n,'Final route IDs match the independent plan',pair.metrics.uniquelyPairedRows===expected.length && bot.rows.length===expected.length);
      check(n,'Matched names, addresses, zones and slots',!pair.uniqueIdPairs.some(p=>
        p.differences.some(d=>['name','address','zone','timeslot'].includes(d.field))));
      check(n,'All paired collection fields agree',report.differingRows===0 && report.unknownRows===0);
      // Separate fault-injection lane; never score a tampered plan as real output.
      const planted=expected.map((r,i)=>i===0?{...r,cents:r.cents+5000}:i===1?{...r,address:'Incorrect fixture block'}:r);
      const faults=compareDeliverySheets(bot,reference(planted,offset));
      check(n,'Comparator caught planted collection and address errors',
        faults.uniqueIdPairs.some(p=>p.id===expected[0].id && p.money.statedCollect.comparison==='different') &&
        faults.uniqueIdPairs.some(p=>p.id===expected[1].id && p.differences.some(d=>d.field==='address')));
      const agent=checkAgent(db,offset,accounts,expected);
      const log=feedback(db,offset,expected);
      const row={date:day,expected:expected.length,actual:bot.rows.length,paired:pair.metrics.uniquelyPairedRows,
        adjustments:offset%3===1?4:3,extraInactive:statusErrors,...agent,...log,
        issues:failures.length-prior+(offset===0&&wrong.length?1:0),elapsedMs:Math.round(performance.now()-start)};
      daily.push(row);
      console.log(day+' · '+row.actual+'/'+row.expected+' stops · '+row.issues+' failed checks');
    }
    const score=scorePilot(calendar);
    const report={synthetic:true,seed,profile:profile.name,simulatedDays:days,subscribers:accounts.length,wrongStatuses:wrong.length,
      active:accounts.filter(a=>a.status==='Active 1').length,held:accounts.filter(a=>a.status==='Hold').length,
      closed:accounts.filter(a=>a.status==='Closed').length,generated:new Date().toISOString(),
      score,checks,daily,failures,operatorTimeSaved:null,verifiedReceipts:null,realPilotDays:0};
    writeFileSync('results.json',JSON.stringify(report),{flag:'wx'});
    console.log(checks.length+' checks · '+failures.length+' failed · '+wrong.length+' status mismatches');
    if(failures.length) console.log([...new Set(failures.map(f=>f.split(': ')[1]))]);
  } finally {db.close();}
}
run();
