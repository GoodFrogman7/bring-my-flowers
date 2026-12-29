/** Owner-approved, local work queues. Never update a source row, infer a
 * payment or dispatch, or execute instructions from a spreadsheet. */
import type {Archive,Grid} from './discovery';
import {isoDay,plain} from './studioImport';
import {clean,clearStatus,collisionKey,stateHeader,validProof,usableColumn,stableKey,units as number,businessDay,validateWorkflow,
  compileWorkflow,Workflow} from './workflow';
export {usableColumn} from './workflow';

export const queues={
  due:'Check due work', stock:'Review low stock', balance:'Reconcile outstanding balances', stage:'Route work by status',
  custom:'Build my own check'
};
export type Kind=keyof typeof queues;
export type Rule={table:number;kind:Kind;id:number;status:number;stage:string;value:number;limit:number;team:string;zone?:string;workflow?:Workflow};
export type Routine=Rule & {number:number;enabled:boolean;retired?:boolean};
export type Entry={number:number;row:number;linkedRow?:number;event:'enable'|'pause'|'resume'|'done'|'reopen'|'retire';at:string};
export type Action={event:Entry['event'];number?:number;row?:number;rule?:Rule};
type Roles='id'|'status'|'due'|'stock'|'limit'|'balance';
const fields:Record<Roles,RegExp>={
  id:/\b(id|identifier|number|sku|code|ref|reference|uuid|ticket|serial)\b|कोड|आईडी/,
  status:stateHeader,
  due:/\b(due|deadline|scheduled|expires|expiry|appointment date|delivery date|service date|return date|next visit|renewal date|pickup date|ship date|check out|follow up date)\b|नियत|तारीख/,
  stock:/^(?:(?:available|current|remaining|physical) )?(?:stock|inventory|units|in stock|on hand|quantity|qty)(?: on hand| available| count)?$|स्टॉक/,
  limit:/\b(reorder|min|minimum|threshold|safety stock|par level|low stock)\b|न्यूनतम/,
  balance:/\b(outstanding|balance|amount due|receivable|unpaid amount)\b|बकाया/
};
const isKind=(kind:unknown):kind is Kind=>typeof kind==='string'&&Object.prototype.hasOwnProperty.call(queues,kind);
export function choices(t:Grid,col:number){
  if (!t.headers[col]||!usableColumn(t.headers[col])) return [];
  const stages=new Set<string>();
  for (const row of t.rows) {
    const v=row.cells[col];
    if(validProof(t.headers[col],v)) stages.add(v);
    if(stages.size>60)return [];
  }
  return [...stages];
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
  if(id<0){
    const keys=t.headers.filter((h,i)=>{
      if(!usableColumn(h)||t.rows.length<2)return false;
      const data=t.rows.map(r=>stableKey(r.cells[i]));
      return data.every(v=>v&&!date(v))&&new Set(data).size===data.length;
    });
    const codeLike=keys.filter(h=>t.rows.every(r=>/\d/.test(r.cells[t.headers.indexOf(h)])));
    const candidates=codeLike.length?codeLike:keys;
    questions.push(candidates.length?'Which field stays the same across updates? Unique in this file: '+candidates.slice(0,4).join(', ')+'.':
      'Which column uniquely identifies a job, order or item? Include one stable ID per row.');
  }
  else {
    const values=t.rows.map(r=>stableKey(r.cells[id]));
    if(values.includes('')||new Set(values).size!==values.length)
      questions.push('Can you supply one current record per '+t.headers[id]+'? Blank and duplicate IDs are held for review.');
  }
  if(status<0)questions.push('Does one field mark holds or cancellations? Map it if present. A custom check also works without a stage.');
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
  if(!suggestions.length)questions.push('What triggers work here? Show two examples or combine fields in your own check.');
  return {suggestions,questions,id,status};
}
export function validateRule(tables:Grid[],r:Rule):Rule {
  if(!r||!isKind(r.kind)||!Number.isSafeInteger(r.table)||!tables[r.table])throw Error('Choose an existing table and a supported routine.');
  const {table,kind,id,status,value,limit}=r;
  const t=tables[table],team=plain(r.team,60),stage=plain(r.stage,80);
  if(!team)throw Error('Choose a local queue name or responsible team.');
  const noValue=kind==='stage'||kind==='custom';
  if ((noValue&&value!==-1)||(kind!=='stock'&&limit!==-1)||
    (status===-1&&(stage!==''||!['stock','custom'].includes(kind)||options(t,'status').length>0))||
    (status!==-1&&(!Number.isInteger(status)||!choices(t,status).includes(stage))))
    throw Error('Choose one observed, active stage. Closed or held work cannot be enabled.');
  const cols=[id,...(status===-1?[]:[status]),...(noValue?[]:[value]),...(kind==='stock'?[limit]:[])];
  if (new Set(cols).size!==cols.length||cols.some(i=>!Number.isInteger(i)||!t.headers[i]||!usableColumn(t.headers[i])))
    throw Error('Map each role to a separate, non-contact column.');
  const result:Rule={table,kind,id,status,stage,value,limit,team};
  if(r.zone!==undefined){businessDay(r.zone);result.zone=r.zone;}
  if(kind==='custom')result.workflow=validateWorkflow(tables,table,id,r.workflow);
  return result;
}

export function runQueue(a:Archive,r:Rule,today=businessDay(r.zone),ruleNumber?:number,needsInput?:Set<number>) {
  today=isoDay(today);
  const t=a.tables[r.table],counts=new Map<string,number>(),done=new Map<number,number|undefined>();
  const check=r.kind==='custom'?compileWorkflow(a.tables,r.table,r.workflow!,today):null;
  for(const e of a.journal??[])if(e.number===ruleNumber){
    if(e.event==='done')done.set(e.row,e.linkedRow);
    if(e.event==='reopen')done.delete(e.row);
  }
  const active:number[]=[],finished:number[]=[],held=new Map<string,number[]>();
  const add=(msg:string,n:number)=>{if(!held.has(msg))held.set(msg,[]);held.get(msg)!.push(n);};
  const otherStates=options(t,'status').filter(i=>i!==r.status);
  const key=stableKey;
  for(const row of t.rows){const k=collisionKey(row.cells[r.id]);counts.set(k,1+(counts.get(k)??0));}
  let other=0;
  for(const {row,cells:c} of t.rows) {
    const k=key(c[r.id]);
    if(!k||counts.get(k)!==1){add('Missing, ambiguous or repeated ID',row);continue;}
    if(r.status!==-1){
      if(!c[r.status]) {add('No status',row);continue;}
      if(c[r.status]!==r.stage) {other++;continue;}
      if(!validProof(t.headers[r.status],c[r.status])){add('Stage needs review',row);continue;}
    }
    if(otherStates.some(i=>!clearStatus(c[i]))){add('Missing or conflicting secondary status',row);continue;}
    if(r.kind==='due'){
      const day=date(c[r.value]);
      if(!day){needsInput?.add(row);add('Missing or invalid due date',row);continue;}
      if(day>today){other++;continue;}
    }
    if(r.kind==='stock'||r.kind==='balance'){
      const n=number(c[r.value]),limit=r.kind==='stock'?number(c[r.limit]):0;
      if(n===null||limit===null){needsInput?.add(row);add('Missing or unclear units or amount',row);continue;}
      if(r.kind==='stock'?n>limit:n===0){other++;continue;}
    }
    const result=check?.(c);
    if(result?.state==='other'){other++;continue;}
    if(result?.state==='held'){if(result.needsInput)needsInput?.add(row);add(result.reason!,row);continue;}
    (done.has(row)&&done.get(row)===result?.linkedRow?finished:active).push(row);
  }
  return {active,finished,held:[...held].map(([reason,rows])=>({reason,rows})),other};
}

export function operate(a:Archive,action:Action,now=new Date()):Archive {
  const rules=a.routines??[],journal=a.journal??[];
  const {event}=action;
  if(journal.length>=10000)throw Error('The activity log is full. Preserve the vault and start a new workspace.');
  const at=now.toISOString();
  let number=action.number??0,row=0,routines=rules;
  let linkedRow:number|undefined;
  if(event==='enable'){
    const rule=validateRule(a.tables,action.rule!);
    if(rules.filter(r=>!r.retired).length>=12||rules.length>=250)throw Error('Limit to 12 current routines and 250 total per workspace.');
    const signature=(r:Rule)=>JSON.stringify([r.workflow?.all.map(c=>JSON.stringify(c)).sort(),r.workflow?.link,r.zone??'Asia/Kolkata']);
    if(rules.some(r=>!r.retired&&r.table===rule.table&&r.kind===rule.kind&&r.stage===rule.stage&&r.status===rule.status&&
      (rule.kind!=='custom'||signature(r)===signature(rule))))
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
      const day=businessDay(r.zone,now),q=runQueue(a,r,day,number);
      if(!(event==='done'?q.active:q.finished).includes(row)) throw Error('That task is not available.');
      if(event==='done'&&r.workflow?.link){
        const cells=a.tables[r.table].rows.find(x=>x.row===row)!.cells;
        linkedRow=compileWorkflow(a.tables,r.table,r.workflow,day)(cells).linkedRow;
      }
    } else throw Error('Choose a valid local action.');
  }
  return {...a,routines,journal:[...journal,{number,row,event,at,...(linkedRow?{linkedRow}:{})}]};
}
