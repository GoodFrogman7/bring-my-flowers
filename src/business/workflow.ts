/** Declarative, local checks. A cell can supply evidence, never a command. */
import type {DataRow,Grid} from './discovery';
import {isoDay,plain} from './studioImport';
import {addDays} from './dates';

export const clean=(s:string)=>s.replace(/([a-z])([A-Z])/g,'$1 $2').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{M}\d]+/gu,' ').trim();
const sensitive=/\b(password|secret|bank|email|e mail|phone|address|mobile|contact|whatsapp|ssn|token|tax|aadhaar|name|passport|credit card|account number)\b|नाम|फोन|पता/;
export const halted=/\b(paused|pause|closed|cancelled|canceled|cancel|blocked|suspended|inactive|delivered|void|hold|held|rejected|completed|complete|deleted|resolved|finished|done|stopped|archived|frozen|voided|refunded|deactivated|halted|stop|stopping|denied|declined|forbidden|failed|invalid|expired|revoked|unapproved|not (?:active|approved|cleared|allowed|authorized|permitted|verified|ready)|do not|onhold)\b|बंद|रुका|स्थगित|रद्द|रोकें/;
// An explicit sign-off is a gate. An "Approval ID" can be a lookup key.
export const stateHeader=/\b(status|stage|state|phase|queue|disposition)\b|\b(?:approval|sign ?off|authori[zs]ation|verification)$|स्थिति|अनुमति$/;
export const okStage=(s:string)=>!!clean(s)&&s.length<=80&&!/[\p{Cf}?？]/u.test(s)&&!halted.test(clean(s));
// A secondary status is evidence only if explicitly affirmative. The primary
// stage can still be Pending when the owner is routing a follow-up task.
export const clearStatus=(s:string)=>okStage(s)&&/^(?:active|open|clear|cleared|approved|authorized|authorised|verified|confirmed|valid|ready|released|allowed|yes|ok|paid|in progress|स्वीकृत|सक्रिय)$/u.test(s.normalize('NFKC').toLowerCase().trim());
export const validProof=(header:string,value:string)=>okStage(value)&&
  (!/\b(approval|release status|sign ?off|authorization|authorisation|verification)\b|अनुमति$/.test(clean(header))||clearStatus(value));
export const collisionKey=(s:string)=>s.normalize('NFKC').replace(/\p{Cf}/gu,'').trim().toLowerCase();
export const usableColumn=(h:string)=>!sensitive.test(clean(h));
export const stableKey=(s:string)=>{
  const v=s.normalize('NFKC').trim().toLowerCase();
  return v.length<=120&&!/[\p{Cf}]/u.test(v)?v:'';
};
export function units(s:string) {
  if(!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/.test(s))return null;
  const [whole,part='']=s.split('.');
  const n=Number(whole+part.padEnd(4,'0'));
  return Number.isSafeInteger(n)?n:null;
}
export function businessDay(zone='Asia/Kolkata',now=new Date()){
  if(typeof zone!=='string'||zone.length>80||!/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2})$/.test(zone))
    throw Error('Choose a business time zone, such as Europe/London.');
  try {
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
    return isoDay(['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value).join('-'));
  } catch {throw Error('Choose a valid business time zone, such as Europe/London.');}
}

export const operators={
  equals:'is exactly',missing:'is blank',present:'is filled in',atMost:'is at most',atLeast:'is at least',
  belowField:'is less than another field',aboveField:'is greater than another field',
  differs:'differs from another field',due:'is due within this many days, including overdue'
};
export type Condition={field:number;op:keyof typeof operators;arg:string};
export type Link={field:number;table:number;key:number;verify:number;expected:string};
export type Workflow={task:string;all:Condition[];link?:Link};
const compares=(op:string)=>['belowField','aboveField','differs'].includes(op);
function column(t:Grid,n:number){
  if(!Number.isInteger(n)||!t.headers[n]||!usableColumn(t.headers[n]))throw Error('Choose an available non-contact field.');
}
export function fieldValues(t:Grid,n:number){
  column(t,n);
  const values=new Set<string>();
  for(const r of t.rows){
    const v=r.cells[n];
    if(v&&v.length<=80)values.add(v);
    if(values.size>60)return [];
  }
  return [...values];
}
export function validateWorkflow(tables:Grid[],table:number,id:number,raw?:Workflow):Workflow{
  if(!raw||!Array.isArray(raw.all)||raw.all.length>6||(!raw.link&&!raw.all.length))
    throw Error('Choose a check or a supporting list. Combine up to six checks.');
  const task=plain(raw.task,140), t=tables[table];
  if(!task)throw Error('Describe the local task for the person reviewing it.');
  const seen=new Set<string>();
  const all=raw.all.map(({field,op,arg})=>{
    column(t,field);
    if(field===id||!Object.prototype.hasOwnProperty.call(operators,op)||typeof arg!=='string')
      throw Error('Choose a supported check on a field other than the ID.');
    const value=plain(arg,80);
    if(op==='equals'&&!fieldValues(t,field).includes(value))throw Error('Choose an observed value from a field with at most 60 choices.');
    if((op==='atMost'||op==='atLeast')&&units(value)===null)throw Error('Supply a nonnegative limit with up to four decimal places.');
    if(op==='due'&&(!/^(0|[1-9]\d{0,2})$/.test(value)||Number(value)>365))throw Error('Use 0–365 calendar days. Zero means through today.');
    if((op==='missing'||op==='present')&&value)throw Error('A blank or filled check takes no comparison value.');
    if(compares(op)){
      const other=Number(value);
      if(String(other)!==value||other===field||other===id)throw Error('Choose two different comparison fields.');
      column(t,other);
    }
    const key=JSON.stringify([field,op,value]);
    if(seen.has(key))throw Error('Remove the repeated check.');
    seen.add(key);
    return {field,op,arg:value};
  });
  if(raw.link===undefined)return {task,all};
  const {field,table:to,key,verify,expected}=raw.link,ref=tables[to];
  if(!Number.isInteger(to)||!ref||to===table||key===verify)throw Error('Choose another table and separate key and approval fields.');
  column(t,field);column(ref,key);column(ref,verify);
  const value=plain(expected,80);
  if(!validProof(ref.headers[verify],value)||
      !fieldValues(ref,verify).includes(value))throw Error('Choose a confirmed, active value observed on the supporting list.');
  return {task,all,link:{field,table:to,key,verify,expected:value}};
}

export function describeCondition(t:Grid,c:Condition){
  const name=t.headers[c.field];
  if(c.op==='due')return name+(c.arg==='0'?' through today':' through today + '+c.arg+' days');
  if(compares(c.op))return name+' '+({belowField:'<',aboveField:'>',differs:'≠'} as Record<string,string>)[c.op]+' '+t.headers[Number(c.arg)];
  return name+' '+operators[c.op]+(c.arg?' '+c.arg:'');
}

type Match={state:'match'|'other'|'held';reason?:string;linkedRow?:number;needsInput?:boolean};
function test(v:string[],{op,field,arg}:Condition,today:string):boolean|null {
  const value=v[field];
  if(op==='missing')return !value;
  if(op==='present')return !!value;
  if(!value)return null;
  if(op==='equals')return value===arg;
  if(op==='due'){
    try{return isoDay(value)<=addDays(today,Number(arg));}catch{return null;}
  }
  if(op==='differs')return v[Number(arg)]?value!==v[Number(arg)]:null;
  const a=units(value),b=units(compares(op)?v[Number(arg)]:arg);
  if(a===null||b===null)return null;
  switch(op){
    case 'belowField': return a<b;
    case 'aboveField': return a>b;
    case 'atMost': return a<=b;
    case 'atLeast': return a>=b;
    default: return null;
  }
}

/** An exact, unique lookup is required. Width/case collisions are ambiguous,
 * even if one of those spellings would match the primary list exactly. */
export function compileWorkflow(tables:Grid[],table:number,workflow:Workflow,today:string){
  const {all,link}=workflow,source=tables[table];
  const index=new Map<string,DataRow|null>();
  const ref=link?tables[link.table]:undefined;
  const statuses=ref?.headers.flatMap((h,i)=>i!==link?.verify&&stateHeader.test(clean(h))?[i]:[])??[];
  if(link&&ref)for(const row of ref.rows){
    const key=collisionKey(row.cells[link.key]);
    if(key)index.set(key,index.has(key)?null:row);
  }
  return (cells:string[]):Match=>{
    let missing='';
    for(const c of all){
      const verdict=test(cells,c,today);
      if(verdict===false)return {state:'other'};
      if(verdict===null&&!missing)missing='Check missing or invalid data · '+describeCondition(source,c);
    }
    if(missing)return {state:'held',reason:missing,needsInput:true};
    if(!ref||!link)return {state:'match'};
    const id=cells[link.field],found=index.get(stableKey(id));
    if(!found||found.cells[link.key]!==id)return {state:'held',
      reason:(found===null?'Duplicate key in ':'Missing exact match in ')+ref.title+' · '+ref.headers[link.key]};
    const linkedRow=found.row;
    if(found.cells[link.verify]!==link.expected||!validProof(ref.headers[link.verify],found.cells[link.verify])||statuses.some(i=>!clearStatus(found.cells[i])))
      return {state:'held',reason:'Verify '+ref.title+' · '+ref.headers[link.verify]+' and status',linkedRow};
    return {state:'match',linkedRow};
  };
}

/** Two examples can point to alternatives, never establish the owner's policy.
 * Suggest repeated categories and fields with gaps. Do not extrapolate cutoffs. */
export function contrast(t:Grid,id:number,status:number,include:number,exclude:number) {
  const yes=t.rows.find(r=>r.row===include),no=t.rows.find(r=>r.row===exclude);
  if(!yes||!no||yes===no)throw Error('Choose two different example records.');
  const hints:{condition:Condition;count:number}[]=[];
  for(const [field,name] of t.headers.entries()){
    if([id,status].includes(field)||!usableColumn(name)||stateHeader.test(clean(name)))continue;
    const a=yes.cells[field],b=no.cells[field];
    if(a===b)continue;
    const count=t.rows.filter(r=>r.cells[field]===a).length;
    if(!a||!b){
      hints.push({condition:{field,op:a?'present':'missing',arg:''},count:a?t.rows.filter(r=>r.cells[field]).length:count});
    }else if(count>1&&fieldValues(t,field).includes(a)&&units(a)===null&&!/^\d{4}-\d\d-\d\d$/.test(a)){
      hints.push({condition:{field,op:'equals',arg:a},count});
    }
  }
  return hints.slice(0,6);
}
