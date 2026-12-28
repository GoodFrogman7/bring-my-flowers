/** Owner-approved, local work queues. Never update a source row, infer a
 * payment or dispatch, or execute instructions from a spreadsheet. */
import type {Archive,Grid} from './discovery';
import {isoDay,plain} from './studioImport';
import {todayIST} from './dates';

export const queues={
  due:'Check due work', stock:'Review low stock', balance:'Reconcile outstanding balances', stage:'Route work by status'
};
export type Kind=keyof typeof queues;
export type Rule={table:number;kind:Kind;id:number;status:number;stage:string;value:number;limit:number;team:string};
export type Routine=Rule & {number:number;enabled:boolean;retired?:boolean};
export type Entry={number:number;row:number;event:'enable'|'pause'|'resume'|'done'|'reopen'|'retire';at:string};
export type Action={event:Entry['event'];number?:number;row?:number;rule?:Rule};
type Roles='id'|'status'|'due'|'stock'|'limit'|'balance';
const fields:Record<Roles,RegExp>={
  id:/\b(id|identifier|number|sku|code|ref|reference|uuid|ticket|serial)\b|कोड|आईडी/,
  status:/\b(status|stage|state|phase|queue|disposition)\b|स्थिति/,
  due:/\b(due|deadline|scheduled|expires|expiry|appointment date|delivery date|service date|return date|next visit|renewal date|pickup date|ship date|check out|follow up date)\b|नियत|तारीख/,
  stock:/^(?:(?:available|current|remaining|physical) )?(?:stock|inventory|units|in stock|on hand|quantity|qty)(?: on hand| available| count)?$|स्टॉक/,
  limit:/\b(reorder|min|minimum|threshold|safety stock|par level|low stock)\b|न्यूनतम/,
  balance:/\b(outstanding|balance|amount due|receivable|unpaid amount)\b|बकाया/
};
const clean=(s:string)=>s.replace(/([a-z])([A-Z])/g,'$1 $2').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{M}\d]+/gu,' ').trim();
const sensitive=/\b(password|secret|bank|email|phone|address|mobile|contact|ssn|token|tax|aadhaar|name)\b|नाम|फोन|पता/;
const halted=/\b(paused|pause|closed|cancelled|canceled|cancel|blocked|suspended|inactive|delivered|void|hold|held|rejected|completed|complete|deleted|resolved|finished|done|stopped|archived|frozen|voided|refunded|deactivated|halted|not active|do not|onhold)\b|बंद|रुका|स्थगित/;
const okStage=(v:string)=>!!clean(v)&&v.length<=80&&!halted.test(clean(v));
const isKind=(kind:unknown):kind is Kind=>typeof kind==='string'&&Object.prototype.hasOwnProperty.call(queues,kind);
export function usableColumn(name:string){return !sensitive.test(clean(name));}
export function choices(t:Grid,col:number){
  if (!t.headers[col]||!usableColumn(t.headers[col])) return [];
  const stages=new Set<string>();
  for (const row of t.rows) {
    const v=row.cells[col];
    if(okStage(v)) stages.add(v);
    if(stages.size>60)return [];
  }
  return [...stages];
}
function number(s:string) {
  // Nonnegative units only. Never interpret commas, currency marks or blanks.
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/.test(s)) return null;
  const [whole,part='']=s.split('.');
  const result=Number(whole+part.padEnd(4,'0'));
  return Number.isSafeInteger(result)?result:null;
}
function date(s:string){try{return isoDay(s);}catch{return '';}}
function options(t:Grid,role:Roles) {
  return t.headers.flatMap((h,i)=>usableColumn(h)&&fields[role].test(clean(h))&&
    !(role==='due'&&fields.balance.test(clean(h)))?[i]:[]);
}
export function understand(t:Grid,table:number) {
  const single=(role:Roles)=>{const list=options(t,role);return list.length===1?list[0]:-1;};
  const id=single('id'),status=single('status');
  const questions:string[]=[];
  const suggestions:Rule[]=[];
  if(id<0)questions.push('Which column uniquely identifies a job, order or item? Include one stable ID per row.');
  else {
    const values=t.rows.map(r=>r.cells[id]);
    if(values.includes('')||new Set(values).size!==values.length)
      questions.push('Can you supply one current record per '+t.headers[id]+'? Blank and duplicate IDs are held for review.');
  }
  if(status<0)questions.push('Which field shows the current stage? Include holds, cancellations and completed work.');
  else questions.push('Which values of '+t.headers[status]+' mean the work can proceed? Choose one per rule.');
  for(const kind of ['due','stock','balance','stage'] as const){
    const value=kind==='stage'?-1:single(kind);
    const limit=kind==='stock'?single('limit'):-1;
    if (kind==='stage'?status<0:!options(t,kind).length) continue;
    if(kind!=='stage'&&value<0)questions.push('Which of the possible '+kind+' fields should control this queue?');
    if(kind==='stock'&&limit<0)questions.push('What is the reorder point per item? Supply a separate threshold column in the same units.');
    if(kind==='due'&&value>=0) {
      const missing=t.rows.filter(r=>!date(r.cells[value])).length;
      if(missing) questions.push('Can you confirm '+missing+' missing or invalid '+(missing===1?'date':'dates')+' in '+t.headers[value]+'? Use YYYY-MM-DD.');
    }
    if((kind==='balance'||kind==='stock') && value>=0){
      const missing=t.rows.filter(r=>number(r.cells[value])===null||(limit>=0&&number(r.cells[limit])===null)).length;
      if(missing)questions.push('Can you verify '+missing+' unclear '+kind+' '+(missing===1?'record':'records')+'? Use nonnegative numbers without symbols or grouping commas.');
    }
    if(kind==='balance')questions.push('Are balances in a single currency and already adjusted for receipts? Only positive amounts are flagged.');
    suggestions.push({kind,table,id,status,stage:'',value,limit,team:''});
  }
  if(!suggestions.length)questions.push('What triggers work here? Add a due date, stock and reorder level, outstanding balance or stage.');
  return {suggestions,questions};
}
export function validateRule(tables:Grid[],r:Rule):Rule {
  if(!r||!isKind(r.kind)||!Number.isSafeInteger(r.table)||!tables[r.table])throw Error('Choose an existing table and a supported routine.');
  const {table,kind,id,status,value,limit}=r;
  const t=tables[table],team=plain(r.team,60),stage=plain(r.stage,80);
  if(!team)throw Error('Choose a local queue name or responsible team.');
  if ((kind==='stage'&&value!==-1)||(kind!=='stock'&&limit!==-1)||
    (status===-1&&(stage!==''||kind!=='stock'||options(t,'status').length>0))||
    (status!==-1&&(!Number.isInteger(status)||!choices(t,status).includes(stage))))
    throw Error('Choose one observed, active stage. Closed or held work cannot be enabled.');
  const cols=[id,...(status===-1?[]:[status]),...(kind==='stage'?[]:[value]),...(kind==='stock'?[limit]:[])];
  if (new Set(cols).size!==cols.length||cols.some(i=>!Number.isInteger(i)||!t.headers[i]||!usableColumn(t.headers[i])))
    throw Error('Map each role to a separate, non-contact column.');
  return {table,kind,id,status,stage,value,limit,team};
}

export function runQueue(a:Archive,r:Rule,today=todayIST(),ruleNumber?:number) {
  today=isoDay(today);
  const t=a.tables[r.table],counts=new Map<string,number>(),done=new Set<number>();
  for(const e of a.journal??[])if(e.number===ruleNumber){
    if(e.event==='done')done.add(e.row);
    if(e.event==='reopen')done.delete(e.row);
  }
  const active:number[]=[],finished:number[]=[],held=new Map<string,number[]>();
  const add=(msg:string,n:number)=>{if(!held.has(msg))held.set(msg,[]);held.get(msg)!.push(n);};
  const otherStates=options(t,'status').filter(i=>i!==r.status);
  const key=(s:string)=>s.normalize('NFKC').trim().toLowerCase();
  for(const row of t.rows){const k=key(row.cells[r.id]);counts.set(k,1+(counts.get(k)??0));}
  let other=0;
  for(const {row,cells:c} of t.rows) {
    const k=key(c[r.id]);
    if(!k||k.length>120||/[\p{Cf}]/u.test(k)||counts.get(k)!==1){add('Missing, ambiguous or repeated ID',row);continue;}
    if(r.status!==-1){
      if(!c[r.status]) {add('No status',row);continue;}
      if(c[r.status]!==r.stage) {other++;continue;}
    }
    if(otherStates.some(i=>!c[i]||halted.test(clean(c[i])))){add('Missing or conflicting secondary status',row);continue;}
    if(r.kind==='due'){
      const day=date(c[r.value]);
      if(!day){add('Missing or invalid due date',row);continue;}
      if(day>today){other++;continue;}
    }
    if(r.kind==='stock'||r.kind==='balance'){
      const n=number(c[r.value]),limit=r.kind==='stock'?number(c[r.limit]):0;
      if(n===null||limit===null){add('Missing or unclear units or amount',row);continue;}
      if(r.kind==='stock'?n>limit:n===0){other++;continue;}
    }
    (done.has(row)?finished:active).push(row);
  }
  return {active,finished,held:[...held].map(([reason,rows])=>({reason,rows})),other};
}

export function operate(a:Archive,action:Action):Archive {
  const rules=a.routines??[],journal=a.journal??[];
  const {event}=action;
  if(journal.length>=10000)throw Error('The activity log is full. Preserve the vault and start a new workspace.');
  const at=new Date().toISOString();
  let number=action.number??0,row=0,routines=rules;
  if(event==='enable'){
    const rule=validateRule(a.tables,action.rule!);
    if(rules.filter(r=>!r.retired).length>=12||rules.length>=250)throw Error('Limit to 12 current routines and 250 total per workspace.');
    if(rules.some(r=>!r.retired&&r.table===rule.table&&r.kind===rule.kind&&r.stage===rule.stage&&r.status===rule.status))
      throw Error('This table and stage already have that routine.');
    number=rules.length+1;
    routines=[...rules,{...rule,number,enabled:true}];
  } else {
    const r=rules.find(x=>x.number===number);
    if(!r||r.retired)throw Error('Choose a current routine.');
    if(event==='retire'&&!r.enabled){
      routines=rules.map(x=>x===r?{...r,retired:true}:x);
    } else if(event==='pause'||event==='resume'){
      if(r.enabled===(event==='resume'))throw Error('The routine already has that state.');
      routines=rules.map(x=>x===r?{...r,enabled:!r.enabled}:x);
    } else if(r.enabled&&(event==='done'||event==='reopen')){
      row=action.row??0;
      const q=runQueue(a,r,todayIST(),number);
      if(!(event==='done'?q.active:q.finished).includes(row)) throw Error('That task is not available.');
    } else throw Error('Choose a valid local action.');
  }
  return {...a,routines,journal:[...journal,{number,row,event,at}]};
}
