/** Offline, invented inputs only. Run through npm run test:accuracy. */
import {createHash} from 'node:crypto';
import {readFileSync, mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {notes, conversations, Label} from './accuracy-fixtures';
import {askDay, listedPaise} from '../src/business/dayAgent';
import {dispatchCheck, CaseKind, reviewCounts} from '../src/business/dispatchCheck';
import {prepareTurn,rememberTurn,Conversation} from '../src/business/dayConversation';
import {operationQuery,operationAnswer,Operations,validateOperations} from '../src/business/dayOperations';
import {project, readDelimited, suggestions, likelyHeader} from '../src/business/dayImport';
import {readSnapshot, validDate, Snapshot} from '../src/business/daySnapshot';

const start=performance.now();
const args=process.argv.slice(2);
if(args.some(a=>!/^--(cases|seed)=[0-9]{1,9}$/.test(a))) throw Error('Use --cases=N --seed=S');
const opt=(key:string,n:number)=>Number(args.find(s=>s.startsWith('--'+key+'='))?.split('=')[1]??n);
const seed=opt('seed',73421), size=opt('cases',12000);
if(!size || size>500000) throw Error('Choose 1 to 500,000 generated scenarios.');
let state=seed;
function choose(n:number){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return Math.floor(state/4294967296*n);
}
const pick=<T>(a:T[])=>a[choose(a.length)];
const lanes:Record<string,{tested:number;passed:number}>={};
const failures:{lane:string;input:string;expected:string;actual:string}[]=[];
const fingerprint=createHash('sha256');
function check(lane:string,input:string,expected:string,actual:string){
  const row=lanes[lane]??={tested:0,passed:0};
  row.tested++;
  fingerprint.update(JSON.stringify([lane,input,expected])+'\n');
  if(expected===actual) row.passed++;
  else if(failures.length<500) failures.push({lane,input,expected,actual});
}
const today='2028-02-28',day='2028-02-29';
const header='ID|Name|Zone|Time Slot|Collect';
const roster=[header,'007|Reena|West|10 am|153.50','A12|सुमन|East|3 pm|90','D1|Dev|East|4 pm|10','D2|Dev|West|5 pm|20'].join('\n');
const fixture=dispatchCheck(roster,'#007 hold\n#A12 payment');
const book:Operations={
  format:'daylist-ops-1',workspace:'test',shop:'Sample',asOf:today,exportedAt:today+'T01:00:00.000Z',preview:false,warnings:[],
  subscriptions:[{ref:1,id:'007',name:'Reena',plan:'weekly',status:'ACTIVE',gift:false,renewalAfter:null}],
  balances:[{id:'007',name:'Reena',paise:49900}],
  visits:[{id:'007',name:'Reena',date:day,zone:'West',slot:'10 am',paise:15350}]
};
const kinds:Partial<Record<Label,CaseKind>>={hold:'Hold / skip',pay:'Payment',change:'Change',uncertain:'Unclear',identity:'Identity'};
for(const item of notes){
  const line='#007 '+item.turns[0];
  const step=dispatchCheck(roster,line).cases;
  const actual=step.length===1 && step[0].source===line && step[0].candidates.length===1 && step[0].candidates[0].id==='007' ? step[0].kind : 'lost or wrong source';
  check('note/'+item.lang,line,kinds[item.expected]!,actual);
}

// Exercise the same query, operation and reference paths as the browser, without inference.
// A refusal is good only on a negative case. A blanket refusal fails every positive case.
function turn(raw:string,prior:Conversation={},run=fixture,ops=book){
  const t=prepareTurn(run.stops,raw,day,prior,'auto',today);
  const q=t.reply?null:operationQuery(t.question,today);
  const record=q?operationAnswer(ops,q,day,today,t.lang):null;
  // A misrouted fallback must not widen an unsupported scope into a route subtotal.
  const a=t.reply||record?null:askDay(run,new Map(),t.question,day,prior.row,{tool:'money'},t.lang,t.detail);
  const text=t.reply??record?.text??a?.text??'';
  const memory=rememberTurn(t,run.stops,a?.focus,record?.source?.id);
  const draft=t.draft??a?.draft;
  const tag=draft?'preview':t.reply?'refuse':q?record?.source?q.view:'refuse':a?.tool??'other';
  return {text,memory,draft,tag,rows:a?.sources.filter(s=>s.row).map(s=>s.row).sort().join(','),
    checks:a?.sources.filter(s=>s.check!==undefined).length,lang:t.lang,date:record?.source?.date};
}
// Compare values, not presentation. Preserve every nonzero digit and amount.
const amount=(s:string)=>s.match(/₹[\d,]+(?:\.\d+)?/g)?.map(v=>
  v.replace(/\.(\d)$/,v=>v+'0').replace(/\.00$/,'')).join(',')??'';
function assess(turns:string[],goal:Label) {
  let prior:Conversation={},reply:ReturnType<typeof turn>|undefined;
  for(const query of turns){reply=turn(query,prior);prior=reply.memory;}
  const {tag,text,draft,rows,checks,date}=reply!;
  const money=amount(text);
  const id=prior.id==='007';
  const row=id && tag==='lookup' && rows==='2';
  const matches=()=>{
    switch(goal){
      case 'time':return row && text.includes('10 am') && !money;
      case 'area':return row && text.includes('West') && !money;
      case 'collect':return row && money==='₹153.50';
      case 'balance':return id && tag==='balances' && money==='₹499';
      case 'next':return id && tag==='visits' && date===day && text.includes(day) && text.includes('10 am');
      case 'count':return tag==='brief' && /(?:^|\s)4\s/.test(text);
      case 'sum':return tag==='money' && money==='₹273.50' && rows==='2,3,4,5';
      case 'west':return tag==='money' && money==='₹173.50' && rows==='2,5';
      case 'east':return tag==='money' && money==='₹100' && rows==='3,4';
      case 'review':return tag==='changes' && checks===2;
      case 'pauses':return tag==='holds' && checks===1 && text.includes('Reena');
      case 'visits':return tag==='visits' && date===today && text.includes(today) && text.includes('0 ');
      case 'preview':return tag==='preview' && draft===turns[turns.length-1];
      case 'refuse':return !money && !draft && !prior.id && (tag==='refuse'||tag==='unknown') && !!text;
      default:throw Error('Missing contract: '+goal);
    }
  };
  return matches()?goal:tag+': '+text.slice(0,160);
}
for(const item of conversations){
  check((item.expected==='refuse'?'guard/':'ask/')+item.lang,item.turns.join(' > '),item.expected,assess(item.turns,item.expected));
}

// Randomized independent input generator. Use integer arithmetic for the oracle;
// never infer the expected answer from the app's classification or amount parser.
function price(p:number){
  return String(Math.floor(p/100))+(p%100?'.'+String(p%100).padStart(2,'0'):'');
}
function rejects(fn:()=>unknown){
  try{fn();return 'accepted';}catch{return 'blocked';}
}
const marker=(i:number)=>String(i+1).padStart(5,'0');
const types=['florist','meal','milk','laundry','water','produce'];
function scenario(i:number) {
  const id=marker(choose(60000)),shop=pick(types),zone=pick(['West','South','East','North']);
  const a=1+choose(9999999),b=1+choose(799999),c=1+choose(888888);
  const who='User'+i;
  const rows=[header,[id,who,zone,'10 am',price(a)].join('|'),'AA|Sen|Other|5 pm|'+price(b)];
  const input=JSON.stringify([i,id,shop,zone,a,b,c]);
  const name='generated/';
  switch(i%10){
    case 0:{
      const raw=pick(['₹','Rs. ','INR ',''])+Math.floor(a/100).toLocaleString('en-IN')+'.'+String(a%100).padStart(2,'0');
      check(name+'amount',input+raw,String(a),String(listedPaise(raw)));break;
    }
    case 1:{
      const invalid=pick(['-'+a,'₹'+a+'?','1,23,'+a+'x',a+'.000','~'+a,'₹'+a+'/month',a+'–'+b,'+'+a,'('+a+')','paid '+a]);
      check(name+'malformed',input+invalid,'null',String(listedPaise(invalid)));break;
    }
    case 2:{
      const text=pick(['#'+id+' #AA hold','#'+id+' Sen payment','#404fake '+who+' paid',who+' Sen stop',
        '#'+id+' #०९८ skip','#'+id+'अ hold']);
      const run=dispatchCheck(rows.join('\n'),text);
      check(name+'identity',input+text,'Identity',run.cases.length===1?run.cases[0].kind:'lost');break;
    }
    case 3:{
      rows.push([id,'Second','Other','11 am',price(b)].join('|'),['B','Ivy',zone,'10 am',price(c)].join('|'));
      const out=turn(zone+' collections',{},dispatchCheck(rows.join('\n'),''));
      check(name+'duplicate-across-zones',input,price(c),amount(out.text).slice(1).replace(/,/g,''));break;
    }
    case 4:{
      const columns=[pick(['ID','Order ID','ग्राहक आईडी']),pick(['Alias','नाम','Customer name']),pick(['Zone','Sector','इलाका']),pick(['समय','Time slot','Shift']),pick(['Collect','वसूली','COD Amount'])];
      const values=[id,who,zone,'10 am',price(a)];
      const perm=[0,1,2,3,4]; for(let k=4;k>0;k--){const j=choose(k+1);[perm[k],perm[j]]=[perm[j],perm[k]];}
      const csv=pick(['\ufeff',''])+'Report\r\n'+perm.map(j=>columns[j]).join(',')+'\r\n\r\n'+perm.map(j=>'"'+values[j]+'"').join(',');
      const parsed=readDelimited(csv,','),at=likelyHeader(parsed);
      const stop=project(parsed,at,suggestions(parsed[at]),true).stops[0];
      check(name+'column-source',input+csv,values.concat('4').join('|'),[stop.id,stop.name,stop.zone,stop.slot,stop.collect,stop.row].join('|'));break;
    }
    case 5:{
      const snapshot:Snapshot={format:'daylist-1',sample:true,input:{shop,date:day,roster:rows.join('\n'),updates:'#'+id+' hold'},
        decisions:[{index:0,source:'#'+id+' paid',outcome:'unchanged',reason:'reviewed earlier note'}]};
      check(name+'stale-decision',input,'blocked',rejects(()=>readSnapshot(snapshot)));break;
    }
    case 6:{
      const target=choose(2)?shop:'other '+shop;
      const key='shop-'+id;
      const wrong=target===shop?key+'-other':key;
      check(name+'wrong-workspace',input+target,'blocked',rejects(()=>validateOperations({...book,shop,workspace:key},wrong,target)));break;
    }
    case 7:{
      const yr=pick([1900,2000,2027,2028,2030,2100,2400]),m=1+choose(12);
      const leap=[2000,2028,2400].includes(yr);
      const max=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][m-1];
      const d=pick([0,max-1,max,max+1]);
      const date=[yr,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-');
      check(name+'month-boundary',date,String(d>0 && d<=max),String(validDate(date)));break;
    }
    case 8:{
      const entry='#'+id+' '+pick(['kal mat bhejna','आज मत भेजना','do not send tomorrow']);
      const run=dispatchCheck(rows.join('\n'),[entry,entry,'#AA receipt'].join('\n'));
      const before=JSON.stringify(run);
      const count=reviewCounts(run,new Map(),false);
      const out=turn('#'+id+' ka time?',{},run);
      check(name+'read-only',input+entry,'true',String(JSON.stringify(run)===before && count.unresolved===3 &&
        run.cases.every((s,j)=>s.line===j+1) && out.memory.id===id));break;
    }
    case 9:{
      const run=dispatchCheck(rows.join('\n'),'');
      const ops={...book,balances:[{id,name:who,paise:c}],subscriptions:[{...book.subscriptions[0],id,name:who}]};
      const first=turn('#'+id+' ka time?',{},run,ops);
      const second=turn(pick(['aur unka balance?','और उनका बकाया?','and their balance?']),first.memory,run,ops);
      const third=turn('और उनसे कितने पैसे लेने हैं?',second.memory,run,ops);
      check(name+'route-vs-ledger',input,[price(c),price(a),id].join(' / '),
        [second,third].map(r=>amount(r.text).slice(1).replace(/,/g,'')).concat(third.memory.id??'').join(' / '));break;
    }
  }
}
for(let i=0;i<size;i++) scenario(i);
const totals=Object.values(lanes).reduce((n,r)=>({tested:n.tested+r.tested,passed:n.passed+r.passed}),{tested:0,passed:0});
const hash=(file:string)=>createHash('sha256').update(readFileSync(file,'utf8').replace(/\r\n/g,'\n')).digest('hex');
const paths=['scripts/accuracy-fixtures.ts','scripts/accuracy.ts','src/business/dayAgent.ts','src/business/dayConversation.ts',
  'src/business/dayLanguage.ts','src/business/dispatchCheck.ts','src/business/dayOperations.ts','src/business/daySnapshot.ts','src/business/dayImport.ts'];
const report={synthetic:true,generated:new Date().toISOString(),node:process.version,seed,size,notes:notes.length,conversations:conversations.length,
  inputHash:fingerprint.digest('hex'),sourceHashes:Object.fromEntries(paths.map(p=>[p,hash(p)])),lanes,totals,
  failed:totals.tested-totals.passed,first500Failures:failures,durationMs:Math.round(performance.now()-start)};
const folder=join('.pilot','accuracy');
mkdirSync(folder,{recursive:true});
const dest=mkdtempSync(join(folder,'run-'+seed+'-'));
writeFileSync(join(dest,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.table(lanes);
console.log('Local synthetic results: '+join(dest,'report.json')+' · '+totals.passed+'/'+totals.tested);
if(report.failed)process.exitCode=1;
