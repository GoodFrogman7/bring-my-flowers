import {addDays,todayIST} from './dates';
import {Language,say} from './dayLanguage';
import {validDate} from './daySnapshot';
import {parseStops} from './dispatchCheck';

export const horizon=7;
export type Contract={
  ref:number; id:string; name:string; plan:string; status:'ACTIVE'|'HOLD'|'CLOSED';
  gift:boolean; renewalAfter:string|null;
};
export type Balance={id:string; name:string; paise:number};
export type Visit={date:string; id:string; name:string; zone:string; slot:string; paise:number|null};
export type Operations={
  format:'daylist-ops-1'; workspace:string; shop:string; asOf:string; exportedAt:string;
  preview:boolean; warnings:string[]; subscriptions:Contract[]; balances:Balance[]; visits:Visit[];
};
export type View='subscriptions'|'renewals'|'balances'|'visits';

export function connection(code:string) {
  const match=typeof code==='string' && /^DL1:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):([^\u0000-\u001f]{1,60})$/.exec(code.trim());
  if(!match || !match[2].trim()) throw Error('Copy the workspace code from Daylist → Operations.');
  return {workspace:match[1],shop:match[2]};
}

function requireValid(pass:boolean) {
  if(!pass) throw Error('Invalid operations file. Export a fresh copy from the owner console.');
}
function line(s:string,max=160,required=false) {
  requireValid(typeof s==='string' && s.length<=max && (!required || !!s.trim()) && !/[\u0000-\u001f]/.test(s));
  return s.trim();
}
const key=(id:string)=>line(id,80,true);
const amount=(p:number)=>Number.isSafeInteger(p) && p>0;

export function money(paise:number) {
  return '₹'+(paise/100).toLocaleString('en-IN',{maximumFractionDigits:2,minimumFractionDigits:paise%100 ? 2:0});
}

// The portable reader and local SQLite writer share the same allowlist.
export function validateOperations(raw:Operations,workspace:string,shop:string):Operations {
  if(raw?.workspace!==workspace || raw.shop!==shop) throw Error('Wrong business. Use this workspace’s code in the owner console.');
  const {asOf,exportedAt,preview}=raw;
  requireValid(raw.format==='daylist-ops-1' && validDate(asOf) && !asOf.startsWith('0000') &&
    typeof exportedAt==='string' && Number.isFinite(Date.parse(exportedAt)) &&
    new Date(exportedAt).toISOString()===exportedAt && typeof preview==='boolean');
  for (const group of [raw.subscriptions,raw.visits,raw.balances,raw.warnings]) {
    requireValid(Array.isArray(group) && group.length<=20000);
  }
  const earliest=addDays(asOf,-21), latest=addDays(asOf,horizon);
  const unique=new Set<number>(),active=new Set<string>();
  const subscriptions=raw.subscriptions.map(({ref,id,name,plan,status,gift,renewalAfter})=>{
    requireValid(Number.isSafeInteger(ref) && ref>0 && !unique.has(ref) && typeof gift==='boolean' &&
      ['ACTIVE','HOLD','CLOSED'].includes(status));
    requireValid(renewalAfter===null || (status==='ACTIVE' && validDate(renewalAfter) &&
      renewalAfter>=earliest && renewalAfter<asOf));
    unique.add(ref);
    if(status==='ACTIVE') active.add(key(id));
    return {ref,id:key(id),name:line(name),plan:line(plan),status,gift,renewalAfter};
  });
  const seen=new Set<string>();
  let total=0;
  const balances=raw.balances.map(({id,name,paise})=>{
    requireValid(active.has(key(id)) && !seen.has(key(id)) && amount(paise));
    seen.add(key(id));
    total+=paise;
    requireValid(Number.isSafeInteger(total));
    return {id:key(id),name:line(name),paise};
  });
  const visits=raw.visits.map(({date,id,name,zone,slot,paise})=>{
    requireValid(validDate(date) && date>=asOf && date<=latest && (paise===null || amount(paise)));
    return {date,id:key(id),name:line(name),zone:line(zone),slot:line(slot),paise};
  });
  return {format:raw.format,workspace,shop,asOf,exportedAt,preview,subscriptions,visits,balances,
    warnings:raw.warnings.map(s=>line(s,500,true))};
}

export function operationRows(book:Operations,date:string) {
  const renewals=book.subscriptions.filter(s=>s.renewalAfter!==null)
    .sort((a,b)=>b.renewalAfter!.localeCompare(a.renewalAfter!));
  const visits=book.visits.filter(v=>v.date===date);
  return {subscriptions:book.subscriptions,renewals,balances:book.balances,visits};
}

export function plannedRoster(book:Operations,date:string,today=todayIST()) {
  if(book.preview || book.asOf!==today) throw Error('Use a current owner export, not a preview or earlier snapshot.');
  const visits=operationRows(book,date).visits;
  if(!visits.length) throw Error('No eligible visits for this date.');
  const lines=visits.map(v=>[v.id,v.name,v.zone,v.slot,v.paise===null?'':(v.paise/100).toFixed(2)].join('\t'));
  const roster=['ID\tName\tZone\tTime Slot\tCollect',...lines].join('\n');
  parseStops(roster);
  return roster;
}

export type OperationQuery={view:View; date?:string; id?:string};
// Whole-query matching keeps instructions, date qualifiers and requests for
// proof out of the read-only tools. Never replace a scoped query with a total.
export function operationQuery(question:string,today=todayIST()):OperationQuery|null {
  const q=question.trim().replace(/[?.!]+$/,'').replace(/\s+/g,' ')
    .replace(/^(?:please )?(?:show me|show|list|what are|how many)(?: our| my| the)? /i,'');
  if (/^(?:(?:all|business|active|closed|held|on hold) )?(?:subscriptions?|memberships?)(?: do we have| are active| are on hold| are closed)?$/i.test(q))
    return {view:'subscriptions'};
  if (/^(?:renewals?(?: due| list)?|who (?:needs? (?:a )?renewal|needs? to renew|is (?:up|due) for renewal|should (?:we|i) renew)|which (?:subscriptions|customers) (?:need renewal|are due for renewal)|kiski renewal (?:due )?hai|रिन्यूअल)$/i.test(q))
    return {view:'renewals'};
  if (/^(?:(?:pending|outstanding|unpaid|subscription) (?:collections?|amounts?|balances?|payments?)|who owes (?:us|money)|kitna (?:paisa )?baaki hai|बकाया)$/i.test(q))
    return {view:'balances'};
  const byId=q.replace(/^#([a-z0-9][a-z0-9_-]{0,39})(?:'s)? (balance|subscription|next delivery)$/i,'$2 #$1');
  const individual=/^(?:what is )?(balance|subscription|next delivery)(?: for| of)? #([a-z0-9][a-z0-9_-]{0,39})$/i.exec(byId);
  if(individual) return {view:individual[1].toLowerCase()==='balance'?'balances':
    individual[1].toLowerCase()==='subscription'?'subscriptions':'visits',id:individual[2]};
  const visit=/^(?:scheduled deliveries|delivery plan|planned visits|plan deliveries)(?: (?:for )?(tomorrow|today|kal|aaj|\d{4}-\d{2}-\d{2}))?$/i.exec(q);
  if(visit) return {view:'visits',date:!visit[1] ? undefined :
    /^(tomorrow|kal)$/i.test(visit[1]) ? addDays(today,1) : /^(today|aaj)$/i.test(visit[1]) ? today : visit[1]};
  return null;
}

export function needsOperationScope(question:string){
  return /\b(?:renew(?:al)?s?|subscri(?:ptions?|bers?)|memberships?|balances?|next delivery|(?:pending|outstanding|unpaid) (?:payments?|collections?|amounts?)|delivery plan|scheduled deliveries|planned visits|plan deliveries)\b/i.test(question);
}

export function operationAnswer(book:Operations,query:OperationQuery,day:string,today=todayIST(),lang:Language='en'){
  const t=(en:string,hi:string,roman:string)=>say(lang,en,hi,roman);
  const {view,id}=query;
  const date=query.date??day;
  const groups=operationRows(book,date);
  const matches=(row:{id:string})=>!id || row.id===id;
  const prefix=(book.preview?'Preview · ':'')+(book.asOf!==today?t('Older or future snapshot · ','आज का रिकॉर्ड नहीं है · ','Aaj ka record nahi hai · '):'')+
    t('Owner records · ','मालिक का रिकॉर्ड · ','Owner ka record · ')+book.asOf+' IST'+(id?' · #'+id:'')+
    (book.warnings.length?t(' · Check source notes in Operations',' · Operations में नोट देखें',' · Operations ke notes dekhein'):'')+'\n';
  const missing=t('No matching record in this snapshot. Check the owner console.',
    'इस कॉपी में रिकॉर्ड नहीं मिला। मालिक के रिकॉर्ड में जाँच लें।','Is copy mein record nahi mila. Owner ke records check kijiye.');
  const summary=(rows:{name:string;id:string}[])=>rows.length?'\n'+rows.slice(0,4).map(r=>(r.name||'No name')+' #'+r.id).join(' · ')+
    (rows.length>4?' · +'+(rows.length-4)+' more':''):'';
  let text:string;
  if(view==='balances'){
    const rows=groups.balances.filter(matches);
    if(id && !rows.length && !book.subscriptions.some(matches)) return {text:prefix+missing,source:null};
    const sum=rows.reduce((n,row)=>n+row.paise,0);
    text=rows.length ? money(sum)+t(' pending across '+rows.length+' active '+(rows.length===1?'account':'accounts')+'. '+
      'These are cycle balances, not cash collected or amounts to collect on this route.',
      ' बकाया है ('+rows.length+(rows.length===1?' खाता':' खाते')+')। यह सदस्यता का बकाया है, इस रूट की वसूली नहीं।',
      ' baaki hain ('+rows.length+(rows.length===1?' account':' accounts')+'). Ye subscription balance hai, is route ka collection nahi.')+summary(rows) :
      t('No positive pending balance listed for active subscriptions. This does not confirm payment.',
      'सक्रिय सदस्यता पर बकाया नहीं दिख रहा। इससे भुगतान साबित नहीं होता।',
      'Active subscription par balance nahi dikh raha. Ye payment ka proof nahi hai.');
  }else if(view==='renewals'){
    text=groups.renewals.length+t(' renewal '+(groups.renewals.length===1?'check':'checks')+
      ' · last scheduled date in the preceding 21 days. Confirm completion, gifts and holds before contacting anyone.',
      ' सदस्यताओं का रिन्यूअल जाँचें। पिछले 21 दिनों की आखिरी तय तारीख के आधार पर। पहले डिलीवरी, गिफ़्ट और होल्ड जाँच लें।',
      ' renewals check karne hain. Pichhle 21 din ki last planned date ke hisaab se. Pehle delivery, gifts aur holds verify kijiye.')+summary(groups.renewals);
  }else if(view==='subscriptions'){
    const rows=book.subscriptions.filter(matches);
    if(id && !rows.length) return {text:prefix+missing,source:null};
    const counts=['ACTIVE','HOLD','CLOSED'].map(state=>rows.filter(s=>s.status===state).length);
    text=!rows.length ? missing : rows.length+t((rows.length===1?' subscription':' subscriptions')+' · '+counts[0]+' active · '+counts[1]+' on hold · '+counts[2]+' closed.',
      ' सदस्यताएँ · '+counts[0]+' चालू · '+counts[1]+' होल्ड पर · '+counts[2]+' बंद।',
      ' subscriptions · '+counts[0]+' active · '+counts[1]+' hold par · '+counts[2]+' band.')+
      (id ? '\n'+rows.slice(0,5).map(r=>r.name+' · '+r.plan+' · S'+r.ref).join('\n') : '');
  }else if(id){
    const next=book.visits.filter(v=>matches(v) && v.date>=today).sort((a,b)=>a.date.localeCompare(b.date))[0];
    return {text:prefix+(next?t('Next listed visit: ','अगली तय डिलीवरी: ','Agli planned delivery: ')+next.date+' · '+next.name+' · '+
      (next.slot||t('no time listed','समय नहीं लिखा है','time nahi likha hai'))+t('. Not proof of delivery.','। यह सिर्फ़ प्लान है।','. Ye sirf plan hai.'):missing),
      source:next ? {...query,date:next.date} : null};
  }else{
    if(!validDate(date)||date<book.asOf||date>addDays(book.asOf,horizon))
      return {text:prefix+t('Choose a date from ','इन तारीखों के बीच की तारीख चुनिए: ','In dates ke beech ki date chuniye: ')+book.asOf+' – '+addDays(book.asOf,horizon)+'.',source:null};
    text=groups.visits.length+t(' planned '+(groups.visits.length===1?'visit':'visits')+
      ' listed for '+date+'. Check current changes before dispatch. No delivery confirmed.',
      ' डिलीवरी '+date+' के प्लान में हैं। भेजने से पहले बदलाव जाँच लें।',
      ' deliveries '+date+' ke plan mein hain. Bhejne se pehle changes check kar lijiye.')+summary(groups.visits);
  }
  return {text:prefix+text,source:{...query,date}};
}
