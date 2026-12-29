// Synthetic phrases for calibration. None of these are customer conversations.
// Keep operational routing suggestions and payment warnings separate.
'use strict';
const assert=require('node:assert/strict');
const XLSX=require('xlsx');
const {newArchive,startTraining,scoreRow}=require('../src/business/discovery');
const {parseDeliveryBytes,compareDeliverySheets}=require('../src/business/sheetTables');

const classes=[
  ['Display',['glass','display','screen']],
  ['Power',['battery','charging','charger']],
  ['Audio',['speaker','earpiece','sound']],
  ['Imaging',['camera','lens','focus']]
];
const training=classes.flatMap(([label,words])=>words.flatMap(word=>
  ['failed','cracked','damaged','test','faulty','issue','replacement','broken'].map(t=>[word+' '+t,label])));
const model=startTraining(newArchive([{title:'Workshop',headers:['Description','Department'],
  rows:training.map((cells,i)=>({cells,row:i+2}))}]),{table:0,target:1,inputs:[0]});
const notes=[];
for(const [i,[label,words]] of classes.entries())for(const word of words){
  const next=classes[(i+1)%classes.length][1][0];
  for(const text of [word+' flickers',word+' intermittently fails','loose '+word,word+' broken inside','urgent '+word+' issue',
    word+' cracked during travel',word+' damaged in transit','please test '+word+' first',word+' suddenly stopped responding during breakfast',word+' not working'])
    notes.push(['single',text,label]);
  for(const text of ['not the '+word,'no '+word+' issue','cancel '+word+' replacement',word+' issue resolved',
    'do not replace '+word,word+' ठीक है',word+' repaired already',word+' problem fixed',word+' replacement cancelled',
    word+' and '+next,word+' broken '+next+' damaged',next+' plus '+word+' replacement','check '+next+' or '+word])
    notes.push(['uncertain',text,null]);
}
for(const text of [' ','adhesive','tile chipped','foreign connector','strap loose','water ingress','hinge snapped','usb port','पुराना मॉडल','random order'])
  notes.push(['unknown',text,null]);

const unseen=require('./language-holdout.cjs');
function runNotes(holdout=false){
  const counts={};const failures=[];
  const trials=holdout?[...unseen.ambiguous.map(s=>['uncertain',s,null]),
    ...Object.entries(unseen.route).flatMap(([label,group])=>group.map(s=>['single',s,label]))]:notes;
  for(const [type,text,label] of trials){
    assert(!training.some(([s])=>s===text));
    const prediction=scoreRow(model,[text,''])?.label??null;
    const group=counts[type]??={n:0,correct:0,abstain:0,incorrect:0};
    group.n++;
    if(!prediction)group.abstain++;
    else if(prediction===label)group.correct++;
    else{group.incorrect++;failures.push(text);}
  }
  return {counts,failures};
}

const risk=[
  'Gift for recipient','surprise gift','No cash at door','Customer paid via GPay','paid earlier','skip collection',
  'Do NOT collect','DO NOT CHARGE','No payment required','already settled','Paid in advance','payment received',
  'UPI done','GPay received','prepaid','No money from receiver','Buyer has paid','cash not to be collected',
  'gift hai','paise mat lena','paisa nahi lena','payment ho gayi','UPI aa gaya','collect mat karna',
  'गिफ्ट है','पैसे मत लेना','भुगतान हो गया','पैसा नहीं लेना','पैसे मिल गए','भुगतान प्राप्त','पैसे न लें',
  'GIFT — leave with guard','don’t take payment', 'PAID-IN-FULL', 'do\u200b not collect', 'Not paid? check first',
  'payment pending verification','zero COD','No COD','Amount settled','COD = 0','₹0 at delivery','card payment confirmed'
];
const neutral=['Call on arrival','Ring twice','Morning delivery','No lilies','Leave with guard','Gate B','Unpaid',
  'Not paid yet','Keep boxes upright','cash on delivery','Do not bend','4 to 5 pm','Call before coming','नीचे छोड़ें'];
const zeroConflict=['Collect ₹500','collect 750 at door','COD 500','Charge 400','Payment due at door','Collect INR 300 from buyer'];
const confirmedZero=['Buyer paid in full. Do not collect.','No collection','Gift','Paid via UPI','Do not collect 500','Gift paid in advance'];
function workbook(rows,title){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['ID','Name','Collect','Extra Instruction'],...rows]),title);
  const bytes=XLSX.write(b,{type:'buffer',bookType:'xlsx'});
  return parseDeliveryBytes(bytes,{filename:title+'.xlsx',path:'',sha256:'',sizeBytes:bytes.length,modifiedUtc:''},{date:'2028-02-29'});
}
function runCollections(holdout=false,phrases=unseen){
  const records=[];
  const phrasing=holdout?[['risk',phrases.urgent,1200,true],['neutral',phrases.ordinary,1200,false],
    ['zeroConflict',phrases.chargesAtZero,0,true]]:[['risk',risk,1200,true],['neutral',neutral,1200,false],
    ['zeroConflict',zeroConflict,0,true],['zeroConsistent',confirmedZero,0,false]];
  for(const [group,notes,cash,flag] of phrasing){
    for(const note of notes)for(const text of holdout?[note]:[note,'Gate 2 · '+note,note+' / 4 pm',note.toUpperCase()])
      records.push({group,note:text,cash,flag});
  }
  const plan=records.map((r,i)=>['T'+i,'Fictional',r.cash,r.note]);
  const before=workbook(plan,'Reference'),after=workbook(plan,'Working');
  const {instructionRows,uniqueIdPairs:pairs}=compareDeliverySheets(after,before,{crossIdCandidates:false});
  const expected=plan.map((_,i)=>i+2);
  for(const rows of [instructionRows.staff,instructionRows.bot])assert.deepEqual(rows,expected);
  assert.equal(pairs.length,records.length);
  const counts={},missed=new Set(),extra=new Set();
  for(const pair of pairs){
    const r=records[Number(pair.id.slice(1))];
    const c=counts[r.group]??={n:0,missed:0,extra:0};c.n++;
    const flagged=pair.collectionReview.length>0;
    if(r.flag&&!flagged){c.missed++;missed.add(r.note);}
    if(!r.flag&&flagged){c.extra++;extra.add(r.note);}
    assert.equal(pair.money.statedCollect.staff.amount,r.cash);
    assert.equal(pair.money.statedCollect.bot.amount,r.cash);
  }
  return {counts,missed:[...missed],extra:[...extra]};
}
module.exports={runCollections,runNotes};
if(require.main===module){
  const holdout=process.argv.includes('--holdout');
  if(process.argv.includes('--transfer')){
    const c=runCollections(true,require('./language-transfer.cjs'));
    console.log(JSON.stringify({diagnostic:true,collection:c.counts,missed:c.missed,extra:c.extra}));
    return;
  }
  const n=runNotes(holdout),c=runCollections(holdout);
  console.log(JSON.stringify({routing:n.counts,collection:c.counts,examples:[n.failures.slice(0,4),c.missed.slice(0,8),c.extra.slice(0,4)]}));
  if(n.failures.length||c.missed.length||n.counts.single.correct<(holdout?13:96)||c.extra.length)process.exitCode=1;
}
