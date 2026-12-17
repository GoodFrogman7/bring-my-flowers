/** A repeatable before / correction / undo experiment. No data or model downloads. */
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Archive,correct,keepColumns,newArchive,startTraining,scoreRow} from '../src/business/discovery';
const samples=[
  {domain:'Workshop',labels:['Paint','Frame'],changed:'scratch',other:'dent',opposite:'crack',newLabel:'Finish',suffix:'edge'},
  {domain:'Returns',labels:['Exchange','Inspect'],changed:'torn',other:'stained',opposite:'sealed',newLabel:'Repair',suffix:'lining'},
  {domain:'Facilities',labels:['डेस्क','बिजली'],changed:'पानी',other:'सफाई',opposite:'बत्ती',newLabel:'प्लंबर',suffix:'टंकी'}
];
const digest=(a:Archive)=>createHash('sha256').update(JSON.stringify(a.model)).digest('hex');
const cases=samples.map(s=>{
  const rows=[['Ticket ID','Request','Team']];
  for(const term of [s.changed,s.other,s.opposite]){
    for(const detail of ['red','blue','green','grey']){
      rows.push(['case-'+rows.length,term+' '+detail,term===s.opposite?s.labels[1]:s.labels[0]]);
    }
  }
  const current=startTraining(newArchive([keepColumns(s.domain,rows,0,[0,1,2])]),{table:0,target:2,inputs:[1]});
  const trace:{weights:string;decision:string|null;control:string|null;unfamiliar:string|null}[]=[];
  function inspect(a:Archive){
    const ask=(term:string)=>scoreRow(a,['not-in-training',term+' '+s.suffix,''])?.label??null;
    trace.push({weights:digest(a),decision:ask(s.changed),control:ask(s.opposite),unfamiliar:ask('unrelated')});
  }
  let a=current;
  inspect(a);
  for(const row of [2,3,4,5]){
    a=correct(a,{row,label:s.newLabel});
    inspect(a);
  }
  const restored=JSON.parse(JSON.stringify(a)) as Archive;
  inspect(restored);
  a=restored;
  for(const row of [2,3,4,5])a=correct(a,{row,label:''});
  inspect(a);
  const pass=trace[0].decision===s.labels[0]&&trace[4].decision===s.newLabel&&trace[5].decision===s.newLabel&&
    trace[0].weights===trace[6].weights&&trace[0].decision===trace[6].decision&&
    trace.every(r=>r.unfamiliar===null&&r.control===s.labels[1])&&new Set(trace.slice(0,5).map(r=>r.weights)).size===5;
  console.log(s.domain,pass?'PASS':'FAIL',trace.map(r=>r.decision??'abstain').join(' → '));
  return {domain:s.domain,heldOut:s.changed+' '+s.suffix,control:s.opposite+' '+s.suffix,
    initial:s.labels[0],corrected:s.newLabel,pass,trace};
});
const folder=join('.pilot','learning');mkdirSync(folder,{recursive:true});
const path=join(mkdtempSync(join(folder,'trial-')),'results.json');
writeFileSync(path,JSON.stringify({synthetic:true,generated:new Date().toISOString(),
  purpose:'Mechanism check, not business accuracy. Unseen two-word inputs share one signal with the training set.',
  sequence:['initial','one correction','two','three','four','serialized reload','all restored'],cases},null,2)+'\n',{flag:'wx'});
console.log(path);
if(cases.some(c=>!c.pass))process.exitCode=1;
