import {addDays,weekdayOf} from './dates';
import {cleanDataset,Dataset,Fact,isoDay,plain,service} from './studioImport';
import {dispatchCheck} from './dispatchCheck';
import {listedPaise} from './dayAgent';
import {conversationGuard,dispatchSignals,invalidTag,replyLanguage,say,words,wantsBalance,wantsMoney} from './dayLanguage';
import {money} from './dayOperations';
import {fit,classifier,Predictor,Hint} from './fitLocal';

export const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
export type Source=Fact & {title:string};
export const ref=(r:Source)=>r.title+' · row '+r.row;
export type Choice='approve'|'dismiss'|'reset';
export type Review={key:string;choice:Choice;slot:string;reason:string};
export type Audit=Review & {at:string;identity:string;features?:string[]};
type Learners={action:Predictor;time:Predictor|null};
export type Memory={data:Dataset;history:Audit[];learners?:Learners};
type Issue={id:string;reason:string;sources:Source[];date?:string};
export type Pattern={key:string;who:Source;weekday:number;examples:Source[];usual:string;decision?:Audit;hint?:Hint|null;time?:Hint|null};
function patternSignals(p:Pattern){
  return ['day: '+weekdays[p.weekday], 'timing: '+(p.usual?'consistent':'variable'),
    ...(p.who.zone?['area: '+p.who.zone]:[]),...(p.usual?['prior slot: '+p.usual]:[])];
}
function learnHistory(history:Audit[]):Learners{
  const rows=[...new Map(history.map(r=>[r.key,r])).values()].filter(r=>r.features&&r.choice!=='reset');
  const slots=rows.filter(r=>r.choice==='approve'&&r.slot);
  return {action:fit(rows.map(r=>({features:r.features!,label:r.choice}))),
    time:new Set(slots.map(r=>r.slot)).size>40?null:fit(slots.map(r=>({features:r.features!,label:r.slot})))};
}
const byDate=(a:Source,b:Source)=>a.date!.localeCompare(b.date!);
const signature=(r:Fact)=>JSON.stringify([r.id,r.name,r.zone,r.slot,r.status]);
const amount=(v?:string)=>v?listedPaise(v):null;
const unique=<T>(values:T[])=>Array.from(new Set(values));
function group(rows:Source[],key:(row:Source)=>string){
  const groups=new Map<string,Source[]>();
  for(const row of rows){
    const k=key(row);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k)!.push(row);
  }
  return groups;
}

/** Join exact IDs. A schedule line is evidence of planning, not fulfilment.
 * Find one cadence per customer + weekday, using strictly earlier rows. */
export function study(memory:Memory,day:string){
  if(isoDay(day)!==day)throw Error('Choose a valid planning date.');
  const rows=(role:string)=>memory.data.tables.filter(t=>t.role===role)
    .flatMap(t=>t.facts.map(r=>({...r,title:t.title})));
  const people=rows('register'),visits=rows('visits'),feedback=rows('feedback');
  const byId=group(people,r=>r.id);
  const key=(r:Source)=>r.id+':'+r.date;
  const schedule=group(visits,key),outcome=group(feedback,key);
  const accounts=new Map<string,Source>();
  const issues:Issue[]=[];
  const warn=(reason:string,refs:Source[])=>issues.push({reason,sources:refs,id:refs[0].id,date:refs[0].date});
  for(const [id,list] of byId){
    if(list.length!==1){warn('Repeated customer ID',list);continue;}
    accounts.set(id,list[0]);
    if(service(list[0].status)==='unknown')warn('Check service status before use',[list[0]]);
  }
  const matched:Source[]=[];
  const notes:Source[]=[];
  const uncertain=new Set<string>();
  function note(r:Source){
    if(!r.note)return;
    notes.push(r);
    const signals=dispatchSignals(r.note);
    if(signals.hold||signals.reverse){
      warn('Check pause or reversal in staff note',[r]);
      uncertain.add(key(r));
    }
  }
  const counts={unmatched:0,matched:0,skipped:0};
  for(const [k,list] of schedule){
    const visit=list[0],person=accounts.get(visit.id);
    if(!person){warn('Visit without one clear customer',list);counts.unmatched+=list.length;continue;}
    if(list.length>1){warn('Multiple visits on one date · verify separately',list);continue;}
    counts.matched++;
    note(visit);
    if(visit.date!>=day && ['hold','closed'].includes(service(person.status))){
      warn('Scheduled while on hold or closed',[visit,person]);counts.skipped++;continue;
    }
    matched.push(visit);
    if(visit.date===day && visit.collect && person.balance &&
       amount(visit.collect)!==amount(person.balance))warn('Plan differs from balance · check collection instructions',[visit,person]);
    if(visit.date===day && outcome.has(k))warn('Feedback already exists for this date · verify before repeating',[visit,...outcome.get(k)!]);
  }
  for(const [k,list] of outcome){
    const actual=list[0],planned=schedule.get(k);
    if(!accounts.has(actual.id)||!planned||planned.length!==1){warn('Feedback without one matching visit',list);continue;}
    if(list.length!==1){warn('Multiple feedback rows · do not sum',list);continue;}
    note(actual);
    if(actual.received && planned[0].collect && amount(actual.received)!==amount(planned[0].collect))
      warn('Reported amount differs from plan',[actual,planned[0]]);
    if(!actual.received && (amount(planned[0].collect)??0)>0)
      warn('No reported amount · payment unknown',[actual,planned[0]]);
  }
  const latest=new Map(memory.history.map(x=>[x.key,x]));
  const patterns:Pattern[]=[];
  const suggest=memory.learners&&classifier(memory.learners.action);
  const time=memory.learners?.time&&classifier(memory.learners.time);
  const history=matched.filter(v=>v.date!<day);
  for(const [k,list] of group(history,v=>v.id+':'+weekdayOf(v.date!))){
    const who=accounts.get(list[0].id)!;
    if(service(who.status)!=='active'||list.length<3)continue;
    const examples=list.sort(byDate).slice(-3);
    if(examples.some(v=>uncertain.has(key(v))))continue;
    if(examples.some((s,i)=>i>0&&s.date!==addDays(examples[i-1].date!,7)))continue;
    if(addDays(examples[2].date!,7)<day)continue;
    const times=unique(examples.map(s=>s.slot??''));
    const usual=times.length===1?times[0]:'';
    const last=latest.get(k);
    const decision=last && last.identity===signature(who)&&last.choice!=='reset'?last:undefined;
    const pattern:Pattern={key:k,who,weekday:weekdayOf(list[0].date!),examples,usual,decision};
    if(!decision&&suggest){
      pattern.hint=suggest(patternSignals(pattern));
      pattern.time=time?.(patternSignals(pattern));
    }
    patterns.push(pattern);
  }
  patterns.sort((a,b)=>Number(b.weekday===weekdayOf(day))-Number(a.weekday===weekdayOf(day))||a.who.id.localeCompare(b.who.id));
  const direct=matched.filter(v=>v.date===day&&!outcome.has(key(v)));
  const due=patterns.filter(p=>p.weekday===weekdayOf(day)&&p.decision?.choice==='approve'&&
    !schedule.has(p.who.id+':'+day)&&!outcome.has(p.who.id+':'+day));
  const held=people.filter(r=>['hold','closed'].includes(service(r.status))).length;
  return {people,visits,feedback,accounts,patterns,issues,counts,held,notes,history,direct,due,day};
}

export function decide(memory:Memory,day:string,raw:Review,at=new Date().toISOString()):Memory{
  const p=study(memory,day).patterns.find(p=>p.key===raw.key);
  if(!p||!['approve','dismiss','reset'].includes(raw.choice))throw Error('Reopen the suggestion and check its source.');
  const reason=plain(raw.reason,180),slot=raw.choice==='approve'?plain(raw.slot,60):'';
  if(!reason || slot.includes('"'))throw Error('Enter a decision reason and a plain time window.');
  if(memory.history.length>=2000)throw Error('Workspace decision limit reached. Start a new business copy.');
  const change:Audit={choice:raw.choice,key:p.key,slot,reason,at,identity:signature(p.who),features:patternSignals(p)};
  const history=[...memory.history,change];
  return {data:memory.data,history,learners:learnHistory(history)};
}

export function refresh(memory:Memory|null,input:Dataset):Memory{
  const data=cleanDataset(input);
  if(!memory)return {data,history:[]};
  const fresh=data.tables.filter(t=>t.role==='register').flatMap(t=>t.facts);
  const active=new Set(fresh.map(signature));
  const ids=new Map<string,number>();
  for(const row of fresh)ids.set(row.id,1+(ids.get(row.id)??0));
  const seen=new Map(memory.history.map(e=>[e.key,e]));
  const resets:Audit[]=[];
  for(const previous of seen.values()){
    if(previous.choice==='reset')continue;
    const id=previous.key.split(':')[0];
    if(!active.has(previous.identity)||ids.get(id)!==1){
      resets.push({...previous,choice:'reset',slot:'',reason:'Register changed · review again',at:new Date().toISOString()});
    }
  }
  const history=memory.history.concat(resets);
  return {data,history,learners:learnHistory(history)};
}

export type Study=ReturnType<typeof study>;
export function makePlan(s:Study,shop:string,extra=''){
  const stops:string[][]=[];
  const messages:string[]=[];
  for(const v of s.direct){
    const who=s.accounts.get(v.id)!;
    const slot=v.slot||who.slot||'';
    stops.push([v.id,who.name!,v.zone||who.zone||'',slot,v.collect||'']);
    if(service(who.status)!=='active')messages.push('#'+v.id+' Verify status before dispatch · '+ref(who));
    if(v.note)messages.push('#'+v.id+' '+v.note+' · '+ref(v));
    for(const issue of s.issues){
      if(issue.id===v.id&&issue.date===s.day)messages.push('#'+v.id+' '+issue.reason+' · '+ref(v));
    }
  }
  for(const p of s.due){
    const r=p.who;
    stops.push([r.id,r.name!,r.zone||'',p.decision!.slot,'']);
    messages.push('#'+r.id+' Weekly suggestion · verify date and time. No amount set. See Studio for history.');
  }
  if(!stops.length)throw Error('No eligible stops. Pick a date with a plan or approve a weekly suggestion.');
  const roster=[['ID','Name','Zone','Time Slot','Collect'],...stops].map(r=>r.join('\t')).join('\n');
  const updates=[...messages,extra.trim()].filter(Boolean).join('\n');
  dispatchCheck(roster,updates);
  return {shop,date:s.day,roster,updates,origin:'studio' as const};
}

export function insight(s:Study,raw:string){
  const lang=replyLanguage(raw);
  const t=(en:string,hi:string,roman:string)=>say(lang,en,hi,roman);
  const reply=(text:string,sources:Source[]=[])=>({text,sources});
  const q=words(raw);
  const guard=conversationGuard(raw,lang);
  if(guard)return reply(guard);
  const tags=Array.from(raw.matchAll(/#([a-zA-Z0-9_-]+)/g),m=>m[1]);
  const id=tags[0];
  if(invalidTag(raw)||tags.length>1||id&&!s.accounts.has(id))
    return reply(t('Give one exact customer ID from the register.','रजिस्टर का एक सही #ID बताइए।','Register ka ek exact #ID bataiye.'));
  if(id){
    const who=s.accounts.get(id)!;
    const patterns=s.patterns.filter(p=>p.who.id===id);
    const linked=s.visits.filter(v=>v.id===id).sort(byDate);
    const issues=s.issues.filter(i=>i.id===id);
    const listed=s.direct.find(v=>v.id===id);
    const due=s.due.find(p=>p.who.id===id);
    if(wantsBalance(q)||wantsMoney(q)||/बकाया|collection/.test(q)){
      const display=(v?:string)=>v?money(amount(v)!):t('not listed','दर्ज नहीं','listed nahi');
      return reply(['#'+id+' · '+who.name,
        t('Register balance: ','रजिस्टर में बकाया: ','Register balance: ')+display(who.balance),
        s.day+t(' · Planned collection: ',' · लिस्ट में लेना है: ',' · List mein lena hai: ')+display(listed?.collect),
        t('Neither confirms a payment.','इससे भुगतान की पुष्टि नहीं होती।','Ye payment ka proof nahi hai.')].join('\n'),
        listed?[who,listed]:[who]);
    }
    const text=[who.name+' #'+id+' · '+(who.status||'?'),
      t('Visit rows: ','विज़िट की पंक्तियाँ: ','Visit rows: ')+linked.length+
      t(' · Checks: ',' · जाँच: ',' · Checks: ')+issues.length,
      s.day+' · '+(listed?t('Listed','लिस्ट में है','List mein hai'):due?t('Approved weekly draft','साप्ताहिक ड्राफ़्ट','Weekly draft'):
        t('Not in this draft','इस ड्राफ़्ट में नहीं','Is draft mein nahi')),
      ...patterns.map(p=>weekdays[p.weekday]+' · '+(p.decision?.choice??'proposed')+' · '+p.examples.map(r=>r.date).join(', ')),
      ...issues.slice(0,3).map(i=>i.reason)];
    return reply(text.join('\n'),[who,...linked.slice(-4),...issues.slice(0,2).map(i=>i.sources[0])]);
  }
  if(/payment|received|cash|paid|कितन[ेा] पैसे|paise|kitna|balance|बकाया/.test(q))
    return reply(t('Review the source amounts below. A balance or reported amount is not a receipt.',
      'रकम की जाँच करें। बकाया या फीडबैक रसीद नहीं है।','Amounts check kijiye. Balance ya feedback receipt nahi hai.'));
  if(/issue|exception|wrong|problem|mismatch|check|risk|गलत|दिक्कत|जाँच|galat|dikkat|gadb[a]?d/.test(q))
    return reply(s.issues.length+t(' checks. ',' जाँच। ',' checks. ')+unique(s.issues.map(i=>i.reason)).join(' · '),
      s.issues.slice(0,6).flatMap(i=>i.sources));
  if(/प्लान|रूट|आज की लिस्ट|योजना|\b(?:plan|route|due|draft|scheduled|listing)\b/.test(q))
    return reply(s.day+t(' · Listed: ',' · सूची में: ',' · Listed: ')+s.direct.length+
      t(' · Approved additions: ',' · मंज़ूर सुझाव: ',' · Approved suggestions: ')+s.due.length+
      t('. This is a draft.','। यह सिर्फ़ ड्राफ़्ट है।','. Ye sirf draft hai.'),
      [...s.direct.slice(0,6),...s.due.slice(0,4).map(p=>p.examples[2])]);
  if(/learn|weekly|repeat|pattern|rules|recurr|हर हफ्त|नियम|सीख|sikh|seekh|hafte/.test(q))
    return reply(s.patterns.length+t(' weekly patterns from three consecutive weeks. Approved: ',
      ' साप्ताहिक पैटर्न, लगातार तीन हफ़्तों से। मंज़ूर: ',' weekly patterns, teen hafton se. Approved: ')+
      s.patterns.filter(p=>p.decision?.choice==='approve').length,s.patterns.slice(0,3).flatMap(p=>p.examples));
  return reply(t('Ask what repeats weekly, what looks wrong, or why a customer is here. Use their #ID.',
    'हफ़्ते का पैटर्न, जाँच या किसी ग्राहक का #ID पूछिए।','Weekly patterns, checks ya kisi ka #ID poochhiye.'));
}
