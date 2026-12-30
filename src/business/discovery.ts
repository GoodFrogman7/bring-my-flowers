/** Generic, local-only discovery. No sector, workbook name or required business roles. */
import type {Origin} from './ownerInput';
import type {RefreshState} from './refresh';
import type {Routine,Entry} from './workQueue';
import {fit,classifier,Predictor,Example} from './fitLocal';
import {words} from './dayLanguage';
import {validDate} from './daySnapshot';
import {isoDay,plain} from './studioImport';
import type {Sheet} from './dayImport';

export type DataRow={row:number;cells:string[]};
export type Grid={title:string;headers:string[];rows:DataRow[]};
export type Shape='identifier'|'date'|'numeric'|'category'|'text'|'empty';
export type Profile={
  col:number;name:string;shape:Shape;filled:number;unique:number;
  top:[string,number][];examples:number[];outliers:number[];range?:[number,number];
};
export type Relation={from:number;field:number;to:number;key:number;matches:number;filled:number;missing:number[]};
const normalized=(s:string)=>words(s).replace(/\s+/g,' ');
const unique=<T>(values:T[])=>Array.from(new Set(values));
const idName=(h:string)=>/(^| )(?:id|code|identifier|key|sku|uuid|serial|ticket|ref|reference|कोड|आईडी)( |$)/.test(normalized(h));
const privateName=(h:string)=>/(^| )(?:phone|address|contact|mobile|email|mail|whatsapp|password|token|secret|aadhaar|pan|ssn|name|नाम|पता|फोन)( |$)/.test(normalized(h));
const dateOf=(v:string)=>{
  if(!/^(?:\d{4}-\d\d-\d\d|\d{1,2}[/-]\d{1,2}[/-]\d{4})$/.test(v))return '';
  try{return isoDay(v);}catch{return '';}
};

const metric=(v:string)=>/^-?(?:0|[1-9]\d{0,12})(?:\.\d{1,6})?$/.test(v);
const median=(list:number[])=>{
  const a=[...list].sort((x,y)=>x-y);
  const mid=Math.floor(a.length/2);
  return a.length%2?a[mid]:(a[mid-1]+a[mid])/2;
};
export function headerRow(rows:Sheet){
  let row=0,score=-Infinity;
  for(let i=0;i<Math.min(30,rows.length-1);i++){
    const h=rows[i]?.filter(Boolean) as string[]|undefined;
    if(!h?.length)continue;
    // Retain an early multi-column header so extra cells below it cannot silently move the header down.
    if(h.length>=2&&h.filter(s=>/\p{L}/u.test(s)&&s.length<=100).length>=2)return i;
    // Keep the first equally plausible heading. A blank in the next record
    // must not make a later data row look like a better header.
    const quality=h.filter(s=>s.length<=80&&/\p{L}/u.test(s)).length+unique(h).length;
    if(quality>score){score=quality;row=i;}
  }
  return row;
}

export function keepColumns(title:string,rows:Sheet,at:number,selected:number[],rectangular=false):Grid{
  if(!rows[at]||!selected.length||new Set(selected).size!==selected.length||
    selected.some(i=>!Number.isInteger(i)||i<0||!rows[at][i]?.trim()))throw Error('Choose named, different columns.');
  const headers=selected.map(i=>rows[at][i]!);
  const out:DataRow[]=[];
  rows.forEach((r,i)=>{
    if(i<=at||!r?.length||!r.some(v=>v===null||v?.trim()))return;
    const header=rows[at];
    if((rectangular&&r.length!==header.length)||r.slice(header.length).some(v=>v===null||v?.trim()))
      throw Error(title+' · row '+(i+1)+' does not match the header width. Check separators, blank fields and the selected header.');
    if(header.every((v,j)=>!v?.trim()||r[j]?.trim()===v.trim()))
      throw Error(title+' · row '+(i+1)+' repeats the header. Review and remove the extra heading.');
    const cells=selected.map(j=>{
      if(r[j]===null)throw Error(title+' · row '+(i+1)+' contains a formula or unsupported format. Import values only.');
      return r[j]??'';
    });
    if(cells.some(v=>v.trim()))out.push({row:i+1,cells});
  });
  return validateGrids([{title,headers,rows:out}])[0];
}

export function validateGrids(raw:Grid[]):Grid[]{
  if(!Array.isArray(raw)||!raw.length||raw.length>12)throw Error('Select 1–12 tables.');
  let total=0,cells=0;
  const tables=raw.map(t=>{
    const title=plain(t.title,140);
    if(!title||!Array.isArray(t.headers)||!t.headers.length||t.headers.length>64||
      !Array.isArray(t.rows)||!t.rows.length||t.rows.length>10000)throw Error('Each table needs a title, 1–64 columns and data.');
    const headers=t.headers.map(h=>plain(h,100));
    if(headers.some(h=>!normalized(h))||unique(headers.map(normalized)).length!==headers.length)
      throw Error(title+': check for duplicate or missing column names.');
    total+=t.rows.length;cells+=t.rows.length*headers.length;
    if(total>10000||cells>150000)throw Error('Limit the import to 10,000 rows and 150,000 cells.');
    let previous=0;
    const rows=t.rows.map(r=>{
      if(!Number.isSafeInteger(r.row)||r.row<=previous||r.row>1000000||!Array.isArray(r.cells)||r.cells.length!==headers.length)
        throw Error(title+': check row numbers and column counts.');
      previous=r.row;
      const values=r.cells.map(v=>plain(v,500));
      if(!values.some(Boolean))throw Error('Empty record.');
      return {row:r.row,cells:values};
    });
    return {title,headers,rows};
  });
  if(unique(tables.map(t=>normalized(t.title))).length!==tables.length)throw Error('Use distinct table names.');
  if(JSON.stringify(tables).length>2600000)throw Error('Choose fewer fields or rows.');
  return tables;
}

export function profile(t:Grid):Profile[]{
  return t.headers.map((name,col)=>{
    const counts=new Map<string,number>(),f=t.rows.filter(r=>r.cells[col]);
    for(const r of f){const v=r.cells[col];counts.set(v,(counts.get(v)??0)+1);}
    const values=[...counts.keys()];
    const n=values.length;
    const sparse=n>3 && n>=f.length*.95;
    let shape:Shape='text';
    if(!n)shape='empty';
    else if(values.every(v=>!!dateOf(v)))shape='date';
    else if(idName(name)||values.every(v=>/^[A-Za-z]+[-_]\d+$/.test(v))||values.every(v=>/^0\d+$/.test(v)))shape='identifier';
    else if(values.every(metric))shape='numeric';
    else if(n<=40&&n<f.length&&!sparse&&values.every(v=>v.length<=64))shape='category';
    const p:Profile={name,col,shape,filled:f.length,unique:n,outliers:[],
      examples:f.slice(0,3).map(r=>r.row),top:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,5)};
    if(shape==='numeric'){
      const ns=f.map(r=>Number(r.cells[col]));
      p.range=[Math.min(...ns),Math.max(...ns)];
      if(ns.length>=7){
        const mid=median(ns),mad=median(ns.map(v=>Math.abs(v-mid)));
        p.outliers=f.filter((_,i)=>Math.abs(ns[i]-mid)>(mad?6*mad:Math.max(1,Math.abs(mid)*.5))).map(r=>r.row);
      }
    }
    return p;
  });
}

// Candidate connections are evidence, not permissions. Require a unique parent
// and at least three distinct, exact overlapping strings. Keep leading zeroes.
export function relationships(tables:Grid[],profiles:Profile[][]){
  const links:Relation[]=[];
  const indexes=tables.map((t,i)=>profiles[i].filter(p=>p.shape==='identifier'&&!privateName(p.name)
    && p.filled===t.rows.length&&p.unique===p.filled&&p.unique>=3)
    .map(p=>({p,set:new Set(t.rows.map(r=>r.cells[p.col]))})));
  for(const [from,t] of tables.entries()){
    for(const f of profiles[from].filter(p=>p.shape==='identifier'&&!privateName(p.name))){
      const filled=t.rows.filter(r=>r.cells[f.col]);
      for(const [to,candidates] of indexes.entries()){
        if(from===to)continue;
        for(const {p,set} of candidates){
          const distinct=new Set<string>(),missing:number[]=[];
          for(const r of filled){
            const id=r.cells[f.col];
            if(set.has(id))distinct.add(id);else missing.push(r.row);
          }
          if(distinct.size<3||missing.length>.25*filled.length)continue;
          if(filled.length===t.rows.length && f.unique===f.filled && missing.length===0 &&
            set.size===f.unique && from<to)continue;
          links.push({from,field:f.col,to,key:p.col,filled:filled.length,matches:filled.length-missing.length,missing});
          if(links.length>=64)return links;
        }
      }
    }
  }
  return links;
}

export type Finding={table:number;field:number;title:string;description:string;rows:number[]};
export type Flow={table:number;entity:number;date:number;stage:number;trajectories:number;
  steps:{from:string;to:string;count:number;total:number;rows:[number,number]}[];ambiguous:number};
function timeline(t:Grid,ps:Profile[],table:number):Flow|null{
  const entity=ps.find(p=>p.shape==='identifier'&&p.unique<p.filled&&!privateName(p.name));
  const date=ps.find(p=>p.shape==='date');
  const cats=ps.filter(p=>p.shape==='category'&&!privateName(p.name));
  const stage=cats.find(p=>/status|stage|phase|event|step|state|action|स्थिति/.test(normalized(p.name)))??(cats.length===1?cats[0]:null);
  if(!entity||!date||!stage)return null;
  const paths=new Map<string,DataRow[]>();
  for(const r of t.rows){
    const key=r.cells[entity.col];
    if(!key)continue;
    if(!paths.has(key))paths.set(key,[]);
    paths.get(key)!.push(r);
  }
  const edges=new Map<string,Flow['steps'][number]>(),totals=new Map<string,number>();
  let ambiguous=0,trajectories=0;
  const day=(r:DataRow)=>dateOf(r.cells[date.col]);
  for(const events of paths.values()){
    if(events.length<2)continue;
    if(events.some(r=>!day(r)||!r.cells[stage.col])||unique(events.map(day)).length!==events.length){
      ambiguous++;continue;
    }
    events.sort((a,b)=>day(a).localeCompare(day(b)));trajectories++;
    for(let i=1;i<events.length;i++){
      const a=events[i-1],b=events[i],from=a.cells[stage.col],to=b.cells[stage.col];
      const key=JSON.stringify([from,to]);
      totals.set(from,(totals.get(from)??0)+1);
      if(!edges.has(key))edges.set(key,{from,to,count:0,total:0,rows:[a.row,b.row]});
      edges.get(key)!.count++;
    }
  }
  const steps=[...edges.values()].map(e=>({...e,total:totals.get(e.from)!})).sort((a,b)=>b.count-a.count);
  return {table,entity:entity.col,date:date.col,stage:stage.col,steps,ambiguous,trajectories};
}

export function inspectTables(tables:Grid[],today:string){
  if(!validDate(today))throw Error('Choose a valid reference date.');
  const profiles=tables.map(profile);
  const links=relationships(tables,profiles);
  const findings:Finding[]=[],flows:Flow[]=[];
  for(const [i,t] of tables.entries()){
    const ps=profiles[i],flow=timeline(t,ps,i);
    if(flow)flows.push(flow);
    const state=ps.find(p=>p.shape==='category'&&/stage|status|state|स्थिति/.test(normalized(p.name)));
    for(const p of ps){
      const add=(title:string,description:string,rows:number[])=>{
        if(rows.length)findings.push({table:i,field:p.col,title,description,rows});
      };
      if(p.filled<t.rows.length)
        add('Missing '+p.name,'Empty cells are unknown, not zero.',t.rows.filter(r=>!r.cells[p.col]).map(r=>r.row));
      if(p.outliers.length)add('Unusual '+p.name,'Far from the column median. Check the unit and value; not a confirmed error.',p.outliers);
      if(p.shape==='date'&&/\b(?:due|deadline|expires|expiry)\b|नियत/.test(normalized(p.name))){
        const rows=t.rows.filter(r=>r.cells[p.col]&&dateOf(r.cells[p.col])<today&&
          !(state&&/^(closed|completed|complete|done|resolved|cancelled|canceled|paid|बंद)$/.test(normalized(r.cells[state.col]))));
        add('Past '+p.name,'Before '+today+' without a recognized terminal status. Verify current state.',rows.map(r=>r.row));
      }
    }
    const duplicates=new Map<string,number[]>(),repeated:number[]=[];
    for(const r of t.rows){
      const key=JSON.stringify(r.cells);
      const prior=duplicates.get(key);
      if(prior){if(prior.length===1)repeated.push(prior[0]);prior.push(r.row);repeated.push(r.row);}
      else duplicates.set(key,[r.row]);
    }
    if(repeated.length)findings.push({table:i,field:0,title:'Identical rows',description:'All selected fields match. Confirm before removing anything.',rows:repeated});
  }
  for(const l of links)if(l.missing.length)findings.push({table:l.from,field:l.field,title:'Unmatched '+tables[l.from].headers[l.field],
    description:'Not found in '+tables[l.to].title+' · '+tables[l.to].headers[l.key]+'. Check the proposed link.',rows:l.missing});
  return {profiles,links,flows,findings};
}

export type Task={table:number;target:number;inputs:number[]};
export type Change={row:number;label:string;at:string};
export type Watch={signal:string;label:string};
export type Archive={tables:Grid[];task:Task|null;changes:Change[];model:Predictor|null;watches?:Watch[];routines?:Routine[];journal?:Entry[];origins?:Origin[];previous?:RefreshState;highWater?:Record<number,number>;plan?:import('./planner').Plan};
export type Lesson={row:number;label:string};
export function candidate(p:Profile){
  return !privateName(p.name)&&p.shape==='category'&&p.unique>=2&&p.unique<=40;
}
export function inputAllowed(p:Profile){
  return !privateName(p.name)&&p.shape!=='empty'&&p.shape!=='identifier';
}
export function suggestTask(ps:Profile[][]):Task|null{
  const options:Task[]=[];
  for(const [table,fields] of ps.entries()){
    const choices=fields.filter(candidate);
    for(const p of choices){
      const inputs=fields.filter(f=>f.col!==p.col&&inputAllowed(f)&&f.shape!=='numeric').slice(0,5).map(f=>f.col);
      if(inputs.length)options.push({table,target:p.col,inputs});
    }
  }
  const priority=(task:Task)=>{
    const p=ps[task.table][task.target];
    return Number(/team|queue|destination|action|category|department|priority|निर्णय/.test(normalized(p.name)))*10+
      Number(p.filled>=6)*2+Math.min(1,p.filled/100);
  };
  return options.sort((a,b)=>priority(b)-priority(a))[0]??null;
}
export function resetModel(a:Archive):Archive{
  return {...a,...newArchive(a.tables),watches:undefined};
}
export function newArchive(raw:Grid[]):Archive{
  return {tables:validateGrids(raw),task:null,changes:[],model:null};
}

function setup(a:Archive,task:Task){
  const t=a.tables[task.table];
  if(!Number.isInteger(task.table)||!t||!Number.isInteger(task.target)||task.target< -1||task.target>=t.headers.length||
    !Array.isArray(task.inputs)||task.inputs.length<1||task.inputs.length>8||unique(task.inputs).length!==task.inputs.length)
    throw Error('Choose a table, category and 1–8 different signals.');
  const ps=profile(t);
  if(task.target!==-1&&!candidate(ps[task.target]))throw Error('Choose a repeated category or add your own review labels.');
  if(task.inputs.some(c=>!Number.isInteger(c)||c===task.target||!ps[c]||!inputAllowed(ps[c])))
    throw Error('The outcome, identifiers and contact fields cannot be model inputs.');
  const truth=task.target;
  if(truth!==-1&&task.inputs.some(i=>t.rows.filter(r=>r.cells[truth]).every(r=>normalized(r.cells[i])===normalized(r.cells[truth]))))
    throw Error('A selected input copies the target. Remove the duplicate column.');
  return {table:task.table,target:task.target,inputs:[...task.inputs]};
}

// A bag of individual words cannot tell "replace" from "do not replace".
// Decline ambiguous notes before shortening them into model features.
const uncertain=/\b(?:not|never|no|neither|cancel(?:led|ed)?|resolved|fixed|repaired|solved|sorted|withdrawn|ignore|don t|do not|nahi|nahin|mat|instead|already|on hold|is fine|tested ok|working now|works now)\b|ठीक है|नहीं|मत कर|रद्द/u;
function unclear(inputs:number[],cells:string[]){
  return inputs.some(i=>{
    const s=normalized(cells[i]||'');
    return s.includes(' ')&&uncertain.test(s);
  });
}

// If distinct features independently favor different classes, ask a human.
// The cache is limited to terms in the current workspace vocabulary.
export function reviewReader(m:Predictor){
  const predict=classifier(m),seen=new Map<string,string|undefined>(),known=new Set(m.vocabulary);
  return (keys:string[])=>{
    const hint=predict(keys);
    if(!hint)return null;
    for(const k of keys){
      if(!known.has(k))continue;
      if(!seen.has(k))seen.set(k,predict([k])?.label);
      const other=seen.get(k);
      if(other&&other!==hint.label)return null;
    }
    return hint;
  };
}

// Represent selected words and buckets, not source IDs, row order or the label.
export function signals(t:Grid,inputs:number[],cells:string[],forLabel=false){
  if(!forLabel&&unclear(inputs,cells))return [];
  const tokens:string[]=[];
  for(const i of inputs){
    const prefix=t.headers[i]+': ',v=cells[i]?.trim();
    if(!v)continue;
    const d=dateOf(v);
    if(d){tokens.push(prefix+['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(d+'T12:00:00Z').getUTCDay()]);continue;}
    if(metric(v)){
      const n=Number(v);
      tokens.push(prefix+(n===0?'zero':(n<0?'negative ':'')+'10^'+Math.floor(Math.log10(Math.abs(n)))));
      continue;
    }
    const cleaned=normalized(v.replace(/\S+@\S+/g,' ').replace(/#\S+/g,' '));
    for(const w of unique(cleaned.split(' ')).filter(w=>w.length>0&&w.length<=36&&!/\d/.test(w)).slice(0,6))
      tokens.push(prefix+w);
  }
  return tokens;
}
export function effective(a:Archive){
  const last=new Map<number,string>();
  for(const c of a.changes)if(c.label)last.set(c.row,c.label);else last.delete(c.row);
  return last;
}
export function examples(a:Archive):Example[]{
  const task=a.task;
  if(!task)return [];
  const t=a.tables[task.table],labels=effective(a),out:Example[]=[];
  for(const r of t.rows){
    const label=labels.get(r.row)??r.cells[task.target];
    if(!label)continue;
    const features=signals(t,task.inputs,r.cells);
    if(features.length)out.push({features,label});
  }
  return out;
}
function refit(a:Archive){
  a.model=fit(examples(a));
  return a;
}
export function startTraining(a:Archive,raw:Task):Archive{
  if(a.task)throw Error('Reset the existing model first.');
  return refit({...a,task:setup(a,raw),changes:[],previous:a.previous?.table===raw.table?undefined:a.previous});
}
export function correct(a:Archive,change:Lesson,at=new Date().toISOString()):Archive{
  const task=a.task;
  if(!task||a.changes.length>=5000)throw Error('Choose a learning task with room for another correction.');
  const t=a.tables[task.table],r=t.rows.find(r=>r.row===change.row);
  if(!r)throw Error('Check the source row.');
  const label=plain(change.label,64),prev=effective(a);
  if(!label&&(!prev.has(r.row)||change.label!==''))throw Error('No correction to undo.');
  if(label&&(!normalized(label)||!signals(t,task.inputs,r.cells,true).length))throw Error('A label and usable signals are required.');
  if(label&&label===(prev.get(r.row)??r.cells[task.target]))throw Error('Choose a different label.');
  return refit({...a,changes:[...a.changes,{row:r.row,label,at}]});
}
export function scoreRow(a:Archive,cells:string[]){
  if(!a.task||!a.model)return null;
  return reviewReader(a.model)(signals(a.tables[a.task.table],a.task.inputs,cells));
}
export function appendRecords(a:Archive,index:number,incoming:Grid):Archive{
  const old=a.tables[index],next=validateGrids([incoming])[0];
  if(!Number.isInteger(index)||!old||JSON.stringify(old.headers)!==JSON.stringify(next.headers))
    throw Error('Column names and order must match the selected table exactly.');
  const offset=Math.max(old.rows[old.rows.length-1].row,a.highWater?.[index]??0);
  const rows=old.rows.concat(next.rows.map((r,i)=>({row:offset+i+1,cells:r.cells})));
  const tables=validateGrids(a.tables.map((t,i)=>i===index?{...t,rows}:t));
  const updated={...a,tables,previous:undefined};
  if(a.task?.table===index){
    setup(updated,a.task);
    return refit(updated);
  }
  return updated;
}

// Fixed split by feature vector (not by row). Duplicate vectors cannot leak
// between training and validation. Never score a model on its own training set.
export function evaluate(a:Archive){
  const data=examples(a),groups=new Map<string,Example[]>();
  for(const ex of data){
    const key=JSON.stringify([...ex.features].sort());
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(ex);
  }
  if(groups.size<8)return null;
  const train:Example[]=[],test:Example[]=[];
  [...groups.keys()].sort().forEach((key,i)=>(i%5===1?test:train).push(...groups.get(key)!));
  const m=fit(train);
  if(m.labels.length<2||!test.length)return null;
  const read=reviewReader(m);
  let answered=0,correct=0;
  for(const ex of test){
    const pred=read(ex.features);
    if(pred){answered++;if(pred.label===ex.label)correct++;}
  }
  return {train:train.length,test:test.length,groups:groups.size,answered,correct};
}

// Observed associations, not a causal claim. Recheck support after every
// correction and import. A watch can populate a queue, never set a label.
export function watchList(a:Archive){
  if(!a.task)return [];
  const {inputs,target,table}=a.task;
  const data=a.tables[table],labels=effective(a);
  type Stats={by:Map<string,number>;count:number;seen:number[];open:number[]};
  const counter=new Map<string,Stats>(),overall=new Map<string,number>();
  const allowed=new Set(a.model?.vocabulary);
  let total=0;
  for(const r of data.rows){
    const y=labels.get(r.row)??r.cells[target];
    if(y){overall.set(y,1+(overall.get(y)??0));total++;}
    for(const key of signals(data,inputs,r.cells)){
      if(!allowed.has(key))continue;
      if(!counter.has(key))counter.set(key,{by:new Map(),count:0,seen:[],open:[]});
      const stats=counter.get(key)!;
      if(!y){stats.open.push(r.row);continue;}
      stats.by.set(y,1+(stats.by.get(y)??0));stats.count++;stats.seen.push(r.row);
    }
  }
  const proposed:Watch[]=[];
  for(const [signal,s] of counter){
    if(s.count<3)continue;
    for(const [label,n] of s.by){
      if(n>=3&&n/s.count>=.8&&n/s.count-(overall.get(label)??0)/total>=.15)proposed.push({signal,label});
    }
  }
  const same=(p:Watch,q:Watch)=>p.signal===q.signal&&p.label===q.label;
  const combine=(w:Watch,enabled:boolean,eligible:boolean)=>{
    const s=counter.get(w.signal);
    return {...w,enabled,eligible,matching:s?.by.get(w.label)??0,seen:s?.seen??[],open:s?.open??[]};
  };
  const current=a.watches??[];
  const result=current.map(w=>combine(w,true,proposed.some(p=>same(w,p))));
  const additions=proposed.filter(p=>!current.some(w=>same(w,p))).map(p=>combine(p,false,true))
    .sort((a,b)=>b.open.length-a.open.length||b.matching-a.matching);
  return [...result,...additions.slice(0,12)];
}
export function toggleWatch(a:Archive,raw:Watch):Archive{
  const watch={signal:plain(raw.signal,220),label:plain(raw.label,64)};
  const watches=a.watches??[];
  const matches=(w:Watch)=>w.signal===watch.signal&&w.label===watch.label;
  if(watches.some(matches))return {...a,watches:watches.filter(w=>!matches(w))};
  if(watches.length>=12||!watchList(a).some(w=>matches(w)&&w.eligible))throw Error('Review the current evidence before enabling this watch.');
  return {...a,watches:[...watches,watch]};
}
