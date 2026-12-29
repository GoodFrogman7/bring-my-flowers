// A walk-up test. Never tell the column guesser the business type or the
// answer key. Then explicitly simulate a knowledgeable owner mapping columns.
'use strict';
const assert=require('node:assert/strict');
const {readDelimited}=require('../src/business/dayImport');
const {headerRow,keepColumns,newArchive}=require('../src/business/discovery');
const {understand,operate,runQueue}=require('../src/business/workQueue');

// Each schema is [record key, stage, measured field, threshold or extra,
// distractor, private field]. A second plausible field must trigger review.
const cases=[
  ['Garment alterations','due','Ticket','Stage','Pickup date','Brand','Rack','Phone number'],
  ['Shoe repair','due','Job ID','Status','Due','Issue','Customer tier','Mobile number'],
  ['Lending library','due','Reference','State','Return date','Shelf','Team','Member name'],
  ['Pet grooming','due','Booking code','Phase','Appointment date','Duration','Room','Contact ID'],
  ['Instrument hire','due','Ref','Queue','Due date','Bin','Price','Address'],
  ['Water filter service','due','आईडी','स्थिति','तारीख','सेवा','प्रकार','फोन'],
  ['Art restoration','due','Dossier','Progress','Hand back by','Paint','Brand','Email'],
  ['Bakery','due','Sale','Process','Collection by','Cake','Size','Staff name'],
  ['Coffee roaster','stock','SKU','Status','On hand','Minimum','Roast','Supplier email'],
  ['Art supplies','stock','Product code','Stage','Current stock','Reorder point','Brush','Contact number'],
  ['Bicycle parts','stock','Serial','Phase','Quantity','Safety stock','Material','Supplier address'],
  ['Fabric shop','stock','ID','Queue','Available units','Low stock','Fabric','Phone'],
  ['Electrical parts','stock','Item number','Status','Inventory','Par level','Batch','Contact name'],
  ['General store','stock','कोड','स्थिति','स्टॉक','न्यूनतम','इकाई','नाम'],
  ['Garden center','stock','Tag','Progress','Pots left','Refill at','Soil','Phone number'],
  ['Stationery','stock','Article','Workflow','In cupboard','Floor','Ink','Contact ID'],
  ['Repair counter','balance','Invoice ID','Status','Amount due','Work','Terms','Mobile number'],
  ['Music school','balance','Ticket','Stage','Outstanding','Level','Term','Guardian name'],
  ['Catering','balance','Order ref','Phase','Balance','Event','Guests','Bank account number'],
  ['Copy shop','balance','Reference','Queue','Receivable','Paper','Pages','Email'],
  ['Wholesaler','balance','Code','State','Unpaid amount','Shipper','City','Contact number'],
  ['Milk route','balance','आईडी','स्थिति','बकाया','इकाई','प्रकार','पता'],
  ['Bespoke framing','balance','Job','Progress','To settle','Size','Frame','Phone'],
  ['Community studio','balance','Dossier','Workflow','Left to pay','Unit','Booking','Member name']
];
function* permutations(xs) {
  if(!xs.length)yield [];
  for(const x of xs)for(const rest of permutations(xs.filter(y=>x!==y)))yield [x,...rest];
}
const permutations6=[...permutations([0,1,2,3,4,5])];
const outcomes={schemas:cases.length,orders:0,complete:0,needsMapping:0,wrong:0,unresolved:[],ownerChecks:0,unapproved:0};
for(const [name,kind,...labels] of cases){
  const src=kind==='due'?['2028-02-29','2028-03-01','2028-02-28','2027-02-29']:
    kind==='stock'?['0','4','3','3.2.1']:['1','0','0.0001','-3'];
  const data=[labels,
    ...[0,1,2,3,0,0,0,0,0].map((k,i)=>[i===5?'':i===7?'K6':'K'+i,i===4?'Cancelled':i===8?'':'Open',src[k],'3','Normal','Private'])];
  for(const order of permutations6){
    const sep=outcomes.orders%2?',':'\t';
    const txt=data.map(r=>order.map(i=>r[i]).join(sep)).join('\r\n');
    const raw=readDelimited(txt,sep);
    const t=keepColumns(name,raw,headerRow(raw),[0,1,2,3,4,5],true);
    const archive=newArchive([t]);
    const mapping={id:order.indexOf(0),status:order.indexOf(1),value:order.indexOf(2),limit:kind==='stock'?order.indexOf(3):-1};
    const hints=understand(t,0),hint=hints.suggestions.find(h=>h.kind===kind);
    assert(hints.questions.length);
    assert(!archive.routines?.length);
    for(const h of hints.suggestions){
      assert(![h.id,h.status,h.value,h.limit].includes(order.indexOf(5)));
      assert.throws(()=>operate(archive,{event:'enable',rule:h}));
      outcomes.unapproved++;
    }
    outcomes.orders++;
    if(hint&&Object.keys(mapping).some(k=>hint[k]!==-1&&hint[k]!==mapping[k])){
      outcomes.wrong++;
      if(outcomes.wrong<4)console.error('Unexpected prefill',name,hint,mapping);
    }else if(!hint||Object.keys(mapping).some(k=>hint[k]!==mapping[k])){
      outcomes.needsMapping++;
      if(!outcomes.unresolved.includes(name))outcomes.unresolved.push(name);
    }else outcomes.complete++;
    const rule={kind,table:0,...mapping,stage:'Open',team:'Check'};
    const approved=operate(archive,{event:'enable',rule});
    const q=runQueue(approved,approved.routines[0],'2028-02-29',1);
    assert.deepEqual(q.active,[2,4]);
    assert.deepEqual(q.held.flatMap(g=>g.rows).sort((a,b)=>a-b),[5,7,8,9,10]);
    assert.equal(q.other,2);
    assert.equal(q.finished.length,0);
    outcomes.ownerChecks+=9;
  }
}
console.log(JSON.stringify(outcomes));
assert.equal(outcomes.wrong,0);
assert.equal(outcomes.orders,cases.length*720);
assert(outcomes.complete>=18*720);
