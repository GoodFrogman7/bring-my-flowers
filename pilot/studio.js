import {readExcel} from './excel';
import {readDelimited} from '../src/business/dayImport';
import {fields,columns,discover,guess,mapSheet,cleanDataset,service,plausible} from '../src/business/studioImport';
import {study,insight,makePlan,decide,refresh,ref,weekdays} from '../src/business/studio';
import {todayIST,addDays} from '../src/business/dates';
import {discoveryLab} from './discovery';
import {businessExamples} from './workflow';

const $=id=>document.getElementById(id);
const node=(tag,cls,...children)=>{
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  n.append(...children.filter(c=>c!==null&&c!==undefined&&c!==false));
  return n;
};
const div=(cls,...c)=>node('div',cls,...c);
const row=(...c)=>div('row',...c);
const spread=(...c)=>div('row spread',...c);
const stack=(...c)=>div('stack',...c);
const box=(...c)=>div('sfDom',...c);
const small=text=>node('p','small dim',text);
const bold=text=>node('b','',text);
const heading=text=>node('h2','',text);
const label=(text,control)=>node('label','',text,control);
const badge=(text,flag=false)=>node('span','badge'+(flag?' example':''),text);
const textInput=(value='',type='text',max=120)=>{
  const field=node('input');
  field.type=type;field.value=value;field.maxLength=max;field.autocomplete='off';field.spellcheck=false;
  return field;
};
const select=(items,current)=>{
  const field=node('select');
  for(const [key,name] of items)field.add(new Option(name,key));
  field.value=String(current);
  return field;
};
const roleLabels={register:'Customer register',visits:'Service schedule',feedback:'Feedback & reports'};
const examples=[
  ['Flower subscriptions','Marigold & Co.','A standing order, a paused plan and a payment discrepancy.','Bloom'],
  ['Lunch subscriptions','Table for Noon','A weekly lunch route with a changed time slot.','Tiffin'],
  ['Laundry pickup','Fold & Return','A recurring pickup, a missing ID and a driver note.','Bag']
];
function demonstration(index,day){
  const type=examples[index][3], code=['M','T','L'][index];
  const a=['9 am','12 pm','5 pm'][index],b=['11 am','1 pm','6 pm'][index];
  const ids=[1,2,3,4,5].map(i=>code+'0'+i);
  const visits=[['Customer ID','Service date','Time slot','Collect','Note']];
  for(const ago of [21,14,7]){
    for(const i of [0,1,2])visits.push([ids[i],addDays(day,-ago),i===1&&ago===14?a:i===1?b:a,i===0?'250':'0','']);
  }
  visits.push([ids[2],day,a,'0',''],[ids[3],day,b,'100',''],[ids[4],day,b,'150','check the UPI receipt with owner']);
  const people=[['Member ID','Name','Status','Area','Slot','Balance'],
    ...['Asha','Noor','Vik','Ira','Kabir'].map((n,i)=>[ids[i],n+' '+type,i===3?'Hold':'Active',i%2?'East':'West',i%2?b:a,i===0?'499':i===4?'150':'0'])];
  const feedback=[['Code','Date','Received','Feedback'],[ids[0],addDays(day,-7),'150','Short report, check receipt'],
    [ids[1],addDays(day,-7),'0','Please check the afternoon window'],[code+'90',addDays(day,-7),'0','Unknown customer']];
  return cleanDataset({tables:[people,visits,feedback].map((rows,i)=>{
    const title=['Members','Bookings','Feedback'][i];
    const m=discover(rows,title);
    return mapSheet(rows,m.at,m.role,m.mapping,title);
  })});
}

export function startStudio({workspace,storage,canPlan,desk,canReplace,open}){
  const page=$('studioView'), error=node('p','sfError');
  error.setAttribute('role','alert');
  let screen='start',shop=null,day=addDays(todayIST(),1),fake=false,sheets=[],extra='',busy=false;
  let epoch=0,proposedName='';
  const memory=()=>shop?.memory;
  function fail(e){
    error.hidden=false;error.textContent=e.message||'Please check the selected inputs.';
    if(!page.contains(error))page.prepend(error);
    error.scrollIntoView({block:'nearest'});
  }
  async function invoke(handler){
    if(busy)return;
    error.hidden=true;
    try{
      const pending=handler();
      if(pending?.then){
        busy=true;page.inert=true;
        $('deskTab').disabled=$('studioTab').disabled=true;
        await pending;
      }
    }catch(e){fail(e);}
    finally{busy=false;page.inert=false;$('deskTab').disabled=$('studioTab').disabled=false;}
  }
  function button(text,fn,cls=''){
    const b=node('button',cls,text);b.type='button';b.onclick=()=>invoke(fn);return b;
  }
  const link=(text,fn)=>button(text,fn,'sfLink');
  const lab=discoveryLab({page,error,node,div,stack,box,row,bold,small,heading,label,textInput,select,button,link,
    badge,spread,invoke,workspace,storage,desk,exit:()=>show('start')});
  function switchMode(studio){
    document.body.dataset.studio=studio?'on':'off';
    $('studioTab').setAttribute('aria-pressed',String(studio));
    $('deskTab').setAttribute('aria-pressed',String(!studio));
    page.hidden=!studio;
    $('deskView').hidden=studio;
    window.scrollTo(0,0);
  }
  $('deskTab').onclick=()=>switchMode(false);
  $('studioTab').onclick=()=>{
    switchMode(true);
    const active=desk();
    if(shop?.id&&active?.id===shop.id&&active.version>shop.version)shop.version=active.version;
  };
  function show(next){
    screen=next;
    const token=++epoch;
    page.replaceChildren(error);error.hidden=true;
    if(screen==='start')landing(token);
    else if(screen==='map')mapping();
    else{
      const data=study(memory(),day);
      toolbar(data);
      if(screen==='overview')overview(data);
      if(screen==='patterns')patterns(data);
      if(screen==='issues')issues(data);
      if(screen==='plan')plan(data);
      if(screen==='records')records(data);
    }
    window.scrollTo(0,0);
  }
  function reset(){
    if((sheets.length||extra)&&!confirm('Leave this business and discard unsaved imports or notes?'))return;
    shop=null;extra='';sheets=[];fake=false;proposedName='';
    day=addDays(todayIST(),1);show('start');
  }
  function sample(i){
    fake=true;
    shop={id:null,name:examples[i][1],version:0,memory:refresh(null,demonstration(i,day))};
    show('overview');
  }
  async function savedSpace(s){
    const saved=await workspace({action:'studio',id:s.id,name:s.name,version:s.version});
    shop=saved;fake=false;
    proposedName=s.name;
    show(memory()?'overview':'map');
  }
  function landing(token){
    const track=div('sfTrack',...[21,14,7,0].map(n=>{
      const d=addDays(day,-n);
      return div('',node('span','small',new Date(d+'T12:00Z').toLocaleString('en',{month:'short',timeZone:'UTC'})),
        node('strong','',d.slice(-2)),node('span','small',n?'Listed':'Review'));
    }));
    const welcome=div('studioLead',
      div('',node('span','tag','Business Studio  /  Local workspace'),
        node('h1','', 'What needs doing today?'),
        node('p','dim','Bring the spreadsheets you already use. Show which records need attention, check what’s missing and approve a daily list for your team.'),
        row(button('Discover my data →',()=>lab.start(),'primary'),button('Try the learning demo',()=>lab.demo()))),
      div('sfIllustration',spread(node('span','tag','Example  /  Weekly service'),node('span','small','3 matching weeks')),
        node('h2','',weekdays[new Date(day+'T12:00Z').getUTCDay()]+' · Weekly pickup'),track,
        div('sfProof',bold('Suggest a 9 am visit?'),badge('You decide',true))));
    const spaces=div('stack');
    const trials=div('sfCards',...businessExamples().map((ex,i)=>{
      const b=button('',()=>lab.tryWorkflow(i),'sfCard');
      b.append(node('span','tag',ex.name+' ↗'),bold(ex.headline),
        small(['Check a second list for approval','Set a deadline and find missing details','Compare quantities across two fields'][i]));
      return b;
    }));
    page.append(welcome,spaces,div('wfTrials',spread(heading('Try a working example'),small('Fictional records · nothing saved')),trials),
      spread(heading('Recurring services'),row(button('Connect your files →',()=>show('map')),button('Try a laundry pickup',()=>sample(2)))),
      small('Or explore fictional schedules · resets on exit'),
      div('sfCards',...examples.map(([type,name,desc],i)=>{
        const b=button('',()=>sample(i),'sfCard');
        b.append(node('span','tag',type+' ↗'),bold(name),small(desc));return b;
      })),div('sfIntro',small(storage?'Files are read on this PC. Only selected fields are saved when you confirm.':'Browser preview · launch Open Daylist.cmd to save businesses and corrections on this PC.')));
    if(storage)workspace({action:'list'}).then(({shops})=>{
      if(token!==epoch||!shops.length)return;
      spaces.append(heading('Saved on this PC'),div('sfCards',...shops.map(s=>{
        const b=button('',()=>s.lab?lab.start(s):savedSpace(s),'sfCard');
        b.append(bold(s.name),small((s.lab?'Discovery & model':s.studio?'Open studio':'Connect history')+' · '+s.dates.length+' saved days →'));
        return s.lab&&(s.studio||s.dates.length)?stack(b,link('Open service studio',()=>savedSpace(s))):b;
      })));
    }).catch(e=>{if(token===epoch)fail(e);});
  }
  function toolbar(s){
    const date=textInput(day,'date');
    date.onchange=()=>invoke(()=>{
      if(!date.value||date.value<'1901-01-01'||date.value>'2199-12-31'){date.value=day;throw Error('Select a valid date.');}
      if(extra&&!confirm('Clear this date’s unsaved staff notes and change date?')){date.value=day;return;}
      extra='';day=date.value;show(screen);
    });
    const title=div('',row(link('All businesses',reset),badge(fake?'Fictional · not saved':shop.id?'Saved locally':'Temporary session',fake)),
      node('h1','',shop.name));
    const controls=row(label('Plan for · India',date));
    if(!fake)controls.append(button('Refresh files',()=>{proposedName=shop.name;show('map');}));
    page.append(div('sfIntro',spread(title,controls)));
    const menu=div('sfStep');
    for(const [k,title] of [['overview','Overview'],['records','Records'],['patterns','Patterns · '+s.patterns.length],
      ['issues','Checks · '+s.issues.length],['plan','Daily plan · '+(s.direct.length+s.due.length)]]){
      const b=button(title,()=>show(k));b.setAttribute('aria-current',String(k===screen));menu.append(b);
    }
    page.append(menu);
  }
  function evidence(sources,title='Source rows'){
    const wrap=node('details','sfFacts',node('summary','',title+' · '+sources.length));
    for(const src of sources.slice(0,30)){
      const details=Object.entries(fields).filter(([k])=>src[k]).map(([k,title])=>title+': '+src[k]);
      wrap.append(div('sfLine',bold(ref(src)),small(details.join(' · '))));
    }
    if(sources.length>30)wrap.append(small('First 30 rows shown. Open Records to filter the rest.'));
    return wrap;
  }
  function overview(s){
    const pending=s.patterns.filter(p=>!p.decision).length;
    const metrics=div('metrics',...[[s.accounts.size,'Unique customers'],[s.visits.length,'Visit rows'],
      [s.issues.length,'Checks'],[s.due.length,'Suggested stops in draft']].map(([n,title])=>
        div('metric',node('strong','',String(n)),node('span','',title))));
    const input=textInput('','text',500);
    input.placeholder='Ask about a check or #ID…';
    input.setAttribute('aria-label','Ask about this business');
    const form=node('form','askBar row',input,node('button','primary','Ask →'));
    const reply=div('sfBox',s.counts.matched+' visits matched by customer ID. '+s.held+' held or closed accounts. '+
      s.direct.length+' dated stops for '+day+'. '+pending+' patterns need a decision.');
    reply.setAttribute('aria-live','polite');
    const ask=text=>{
      input.value=text;
      const a=insight(s,text);
      reply.replaceChildren(a.text);
      if(a.sources.length)reply.append(evidence(a.sources));
    };
    form.onsubmit=e=>{e.preventDefault();ask(input.value);};
    const first=s.accounts.keys().next().value;
    const prompts=row(...['What repeats weekly?','क्या गलत है?','Daily plan',...(first?['Why #'+first+'?','#'+first+' ka balance?']:[])].map(q=>button(q,()=>ask(q))));
    prompts.classList.add('chips');
    const agent=box(spread(heading('Ask about this business'),badge('Local records')),form,prompts,reply);
    const next=box(heading('Next steps'),
      button('Review '+pending+' new patterns →',()=>show('patterns'),'primary'),
      button('Inspect '+s.issues.length+' checks',()=>show('issues')),
      button('Preview the day →',()=>show('plan')),
      small('Nothing is sent. A schedule is not proof of delivery or payment.'));
    const ledger=box(heading('Connected records'),...memory().data.tables.map(t=>spread(div('',bold(t.title),small(roleLabels[t.role])),badge(t.facts.length+' rows'))));
    const learning=box(heading('Decision history'),small('Only your explicit approvals change future drafts. You can reset a decision under Patterns.'));
    const changes=memory().history;
    const learned=memory().learners;
    if(learned)learning.append(small('Training records: '+learned.action.samples+' active choices · '+
      (learned.time?.samples??0)+' time examples. Suggestions require at least two different outcomes.'));
    if(!changes.length)learning.append(small('No decisions yet.'));
    for(const entry of changes.slice(-10).reverse()){
      const [id,w]=entry.key.split(':');
      learning.append(div('sfLine',bold('#'+id+' · '+weekdays[Number(w)]+' · '+entry.choice),
        small(entry.reason+(entry.slot?' · '+entry.slot:'')+' · '+entry.at.slice(0,10))));
    }
    page.append(metrics,div('sfPane',stack(agent,ledger),stack(next,learning)));
  }
  async function teach(review){
    if(shop.id){
      const saved=await workspace({action:'teach',id:shop.id,version:shop.version,name:shop.name,date:day,review,confirmed:true});
      sync(saved);
    }else shop.memory=decide(memory(),day,review);
    show('patterns');
  }
  function sync(saved){
    const active=desk();
    if(active?.id===saved.id && active.version===saved.version-1)active.version=saved.version;
    shop=saved;
  }
  function browse(target,list,match,render){
    const search=textInput('','search',100);
    search.placeholder='Search by ID, name or source';
    search.setAttribute('aria-label','Search records');
    const body=stack(),foot=spread();
    let offset=0;
    function draw(){
      const q=search.value.toLowerCase().trim();
      const items=q?list.filter(v=>match(v).toLowerCase().includes(q)):list;
      const page=items.slice(offset,offset+12);
      body.replaceChildren(...page.map(render));
      foot.replaceChildren(small((items.length?offset+1:0)+'–'+(offset+page.length)+' of '+items.length));
      const go=n=>{offset+=n;draw();search.focus();};
      if(offset)foot.append(button('Previous',()=>go(-12)));
      if(items.length>offset+12)foot.append(button('Next',()=>go(12)));
    }
    search.oninput=()=>{offset=0;draw();};
    target.append(search,body,foot);draw();
  }
  function records(s){
    const tabs=select([['people','Customer register'],['visits','Visit schedule'],['feedback','Feedback & reports']],'people');
    const container=stack();
    tabs.onchange=()=>{
      container.replaceChildren();
      browse(container,s[tabs.value],r=>Object.values(r).join(' '),r=>evidence([r],'#'+r.id+' · '+(r.name||r.date)+' · '+ref(r)));
    };
    tabs.onchange();
    page.append(box(heading('Source register'),label('View',tabs),container));
  }
  function issues(s){
    const list=box(heading('Check the original records'),
      small('Conflicting IDs, held accounts and dates with feedback are left out of the draft. Amount differences require review, not automatic collection.'));
    if(!s.issues.length)list.append(div('sfBox','No conflicts found by these checks. Confirm the list before release.'));
    else browse(list,s.issues,x=>[x.id,x.reason,...x.sources.flatMap(r=>Object.values(r))].join(' '),
      x=>div('sfLine',spread(bold('#'+x.id+' · '+x.reason),small(x.date||'Register')),evidence(x.sources)));
    page.append(list);
  }
  function patterns(s){
    const pending=s.patterns.filter(p=>!p.decision).length;
    const queue=box(spread(heading('Weekly patterns'),badge(pending+' awaiting review',!!pending)),
      small('Three consecutive weeks on the same weekday suggest a visit. Approval adds a draft only for the following week. Never carries over an amount.'));
    if(s.patterns.length)browse(queue,s.patterns,p=>[p.who.name,p.key,p.decision?.choice||'new',weekdays[p.weekday]].join(' '),p=>{
      const previous=p.decision;
      const card=box(spread(node('h3','',p.who.name+' · #'+p.who.id),
        badge(previous?previous.choice==='approve'?'Approved':'Dismissed':'New suggestion',!previous)));
      card.append(bold(weekdays[p.weekday]+' · Next occurrence '+addDays(p.examples[2].date,7)),
        small(p.examples.map(e=>e.date+' · '+(e.slot||'no slot')).join('   /   ')),
        evidence([p.who,...p.examples],'Why this suggestion?'));
      if(previous)card.append(div('sfBox',previous.reason+(previous.slot?' · '+previous.slot:'')));
      if(p.hint||p.time)card.append(div('sfBox','Learned from prior decisions · '+
        [p.hint?.label,p.time?.label].filter(Boolean).join(' · ')+'. Verify before choosing.'));
      const slot=textInput(previous?.slot??p.usual,'text',60);
      slot.placeholder='Leave blank if unknown';
      const reason=textInput('','text',180);reason.placeholder='Optional · e.g. confirmed morning shift';
      const apply=choice=>teach({key:p.key,choice,slot:slot.value,
        reason:reason.value.trim()||(choice==='approve'?(slot.value!==p.usual?'Approved with a corrected slot':'Approved from the three listed visits'):
          choice==='dismiss'?'Do not suggest a visit':'Reopen for review')});
      const actions=row(button(previous?.choice==='approve'?'Save correction':'Approve weekly draft',()=>apply('approve'),'primary'));
      if(previous?.choice!=='dismiss')actions.append(button('Dismiss',()=>apply('dismiss')));
      if(previous)actions.append(link('Reset decision',()=>apply('reset')));
      card.append(div('sfGrid',label('Time window',slot),label('Decision note',reason)),actions);
      return card;
    });
    else queue.append(div('sfBox','No eligible repeats. Use three weekly dates before the selected day and a register with active service statuses.'));
    page.append(div('sfPane',queue,box(heading('For '+day),bold(s.direct.length+' listed + '+s.due.length+' approved'),
      button('Preview daily plan →',()=>show('plan'),'primary'),
      small('A dated visit takes priority over any suggestion. Holds and closed accounts cannot generate weekly stops.'),
      small(fake?'Changes are temporary in this example.':shop.id?'Actions save on this PC immediately. Reset to revoke.':'Session only.'))));
  }
  function plan(s){
    const preview=box(heading('Draft for '+day),small('Only dated rows and approved repeats. A blank amount is unknown, not zero.'));
    const entries=[...s.direct.map(v=>({item:v,who:s.accounts.get(v.id),slot:v.slot||s.accounts.get(v.id).slot,mode:'Listed'})),
      ...s.due.map(p=>({item:p.examples[2],who:p.who,slot:p.decision.slot,mode:'Weekly draft'}))];
    browse(preview,entries,x=>Object.values(x.who).join(' '),x=>div('sfLine',
      spread(bold(x.who.name+' · #'+x.who.id),badge(x.mode,x.mode!=='Listed')),
      small([x.item.zone&&x.mode==='Listed'?x.item.zone:x.who.zone,x.slot||'Verify time',x.mode==='Listed'&&x.item.collect?'Planned: '+x.item.collect:'Collection unknown'].filter(Boolean).join(' · ')),
      evidence([x.item,x.who])));
    const notes=node('textarea');
    notes.rows=5;notes.maxLength=100000;notes.spellcheck=false;notes.value=extra;notes.placeholder='One update per line · #M01 kal mat bhejna';
    notes.oninput=()=>{extra=notes.value;};
    const confirm=textInput('','checkbox');
    const go=button('Open in Daily Desk →',()=>{
      if(!confirm.checked)throw Error('Confirm the business and date first.');
      const data=makePlan(s,shop.name,extra);
      if(!canReplace())return;
      open(data,fake,shop.id?{id:shop.id,version:shop.version,layout:shop.layout,update:false}:null,s);
      extra='';notes.value='';confirm.checked=false;
      switchMode(false);
    },'primary');
    go.disabled=!entries.length;
    page.append(div('sfPane',preview,box(heading('Check before packing'),
      link(s.issues.length+' source checks →',()=>show('issues')),
      label('Staff messages for this date',notes),small('Notes and scheduled instructions become review items. No messages are sent.'),
      node('label','',confirm,'I checked this business, date and exclusions. Open a review copy only.'),go,
      small('This does not change the source files. Use a new date for a new saved day.'))));
  }
  function addSheet(title,rows){
    if(sheets.length>=12)throw Error('Connect up to twelve tables at a time.');
    if(rows.length>2000)throw Error(title+': provide a header and up to 1,999 data rows.');
    sheets.push({title,rows,...discover(rows,title)});
  }
  async function importFiles(files){
    const start=sheets.length;
    try{
      if(!files.length)return;
      if(files.length>12)throw Error('Choose up to 12 files.');
      for(const file of files){
        if(file.size>4000000)throw Error('Use a file under 4 MB.');
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(/\.xlsx$/i.test(file.name)){
          const tabs=readExcel(bytes,true);
          if(tabs.length>12-sheets.length)throw Error('Limit the input to 12 visible tabs.');
          for(const tab of tabs)addSheet(file.name+' / '+tab.name,tab.read());
        }else if(/\.(csv|tsv)$/i.test(file.name)){
          addSheet(file.name,readDelimited(new TextDecoder('utf-8',{fatal:true}).decode(bytes),/\.csv$/i.test(file.name)?',':'\t'));
        }else throw Error('Choose XLSX, CSV or TSV files.');
      }
      show('map');
    }catch(e){sheets.length=start;throw e;}
  }
  function sheetCard(sheet){
    if(sheet.rows.length<2)return box(bold(sheet.title),small('No data rows. Remove this cover or empty tab to continue.'),
      button('Remove tab',()=>{sheets=sheets.filter(s=>s!==sheet);show('map');}));
    const initial=sheet.rows[sheet.at]||[];
    const role=select(Object.entries(roleLabels),sheet.role);
    const head=select(Array.from({length:Math.min(40,sheet.rows.length)},(_,i)=>[i,'Row '+(i+1)+' · '+(sheet.rows[i]||[]).filter(Boolean).join(' / ').slice(0,65)]),sheet.at);
    const name=textInput(sheet.title,'text',140);
    name.oninput=()=>{sheet.title=name.value;};
    role.onchange=()=>{sheet.role=role.value;sheet.ai=false;sheet.mapping=guess(initial);show('map');};
    head.onchange=()=>{sheet.at=Number(head.value);sheet.ai=false;sheet.mapping=guess(sheet.rows[sheet.at]||[]);show('map');};
    const card=box(spread(node('h3','',sheet.title),link('Remove',()=>{sheets=sheets.filter(s=>s!==sheet);show('map');})),
      div('sfGrid',label('Source label',name),label('Record type',role),label('Column names',head)));
    const labels=Array.from(initial,h=>h??'');
    const options=[['','Not imported'],...labels.flatMap((h,i)=>h.trim()?[[i,(i+1)+' · '+h]]:[])];
    const group=div('sfGrid');
    const sample=div('sfBox');
    function preview(){
      try{
        const table=mapSheet(sheet.rows,sheet.at,sheet.role,sheet.mapping,sheet.title);
        const source=table.facts.slice(0,3).map(f=>({...f,title:table.title}));
        sample.className='sfBox';
        const r=source[0];
        sample.replaceChildren(bold(table.facts.length+(table.facts.length===1?' row':' rows')+' · sample #'+r.id),
          small(columns[sheet.role].filter(k=>k!=='id'&&r[k]).map(k=>fields[k]+': '+r[k]).join(' · ')),
          evidence(source,'See first records'));
        if(sheet.role==='register'){
          const missing=table.facts.filter(x=>service(x.status)==='unknown').length;
          if(missing)sample.append(small(missing+' without a recognized status. No weekly suggestions for these records.'));
        }
      }catch(e){sample.className='sfError';sample.textContent=e.message;}
    }
    for(const key of columns[sheet.role]){
      const col=select(options,sheet.mapping[key]??'');
      col.onchange=()=>{if(col.value==='')delete sheet.mapping[key];else sheet.mapping[key]=Number(col.value);preview();};
      group.append(label(fields[key]+(['id','date','name'].includes(key)?' *':''),col));
    }
    const status=small(sheet.ai?'Review the suggested columns. Money fields always need a known heading or manual mapping.':'Only mapped fields are included.');
    card.append(group,sample,status);preview();
    if(canPlan)card.append(link('Ask local AI about unmapped headers',async()=>{
      status.textContent='Reading headers on this PC…';
      try{
        const res=await fetch('/suggest',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({headers:labels,role:sheet.role}),signal:AbortSignal.timeout(65000),redirect:'error'});
        if(!res.ok)throw Error('No local suggestion. Pick the columns manually.');
        const {mapping}=await res.json();
        for(const k of columns[sheet.role]){
          const i=mapping[k];
          if(['balance','collect','received'].includes(k))continue;
          if(sheet.mapping[k]===undefined&&Number.isInteger(i)&&labels[i]&&!Object.values(sheet.mapping).includes(i)
            &&plausible(sheet.rows,sheet.at,i,k))sheet.mapping[k]=i;
        }
        sheet.ai=true;show('map');
      }catch(e){status.textContent='Local AI unavailable or ambiguous. Select the columns yourself.';}
    }));
    return card;
  }
  function mapping(){
    const name=textInput(proposedName,'text',60);
    name.placeholder='e.g. The Lunch Room';name.readOnly=!!shop?.id;
    name.oninput=()=>{proposedName=name.value;};
    const date=textInput(day,'date');
    date.oninput=()=>{day=date.value;};
    const title=div('sfIntro',link(shop&&memory()?'← Back to business':'← All businesses',()=>{
      if(shop&&memory()){if(sheets.length&&!confirm('Discard this import?'))return;sheets=[];show('overview');}else reset();
    }),node('h1','',shop?.memory?'Refresh records':'Connect your business'));
    const file=node('input');file.type='file';file.multiple=true;file.accept='.xlsx,.csv,.tsv';
    file.onchange=()=>invoke(()=>importFiles([...file.files]));
    const text=node('textarea');text.rows=5;text.spellcheck=false;text.placeholder='Paste a table with column headings';
    const add=button('Add pasted table',()=>{
      if(!text.value.trim()||text.value.length>1000000)throw Error('Paste a non-empty table under one million characters.');
      let i=1;while(sheets.some(s=>s.title==='Table '+i))i++;
      addSheet('Table '+i,readDelimited(text.value,text.value.includes('\t')?'\t':','));show('map');
    });
    const intake=box(heading('1 · Choose your sources'),div('sfGrid',label('Business name',name),label('First date to plan',date)),
      label('Select files together or add them one by one',file),
      small('XLSX, UTF-8 CSV or TSV · 4 MB per file · up to 12 tables. Use values only and keep IDs as text.'),
      node('details','sfFacts',node('summary','','Or paste columns from a spreadsheet'),stack(text,add)));
    const controls=stack(intake,...sheets.map(sheetCard));
    const side=box(heading('What to bring'),bold('01  Customer register'),small('One row per ID with a name. Active, Hold and Closed are recognized. Add an area or balance if useful.'),
      bold('02  Dated schedule'),small('One visit per ID and date. Include the last three weeks for weekly suggestions.'),
      bold('03  Optional feedback'),small('ID, service date and reported amount or note. Reported money never clears a balance.'),
      div('sfBox','Dates: YYYY-MM-DD or DD/MM/YYYY. Use the same exact IDs everywhere. Amounts are in rupees.'));
    page.append(title,div('sfPane',controls,side));
    if(sheets.length){
      const approved=textInput('','checkbox');
      const commit=button(storage?'Save & discover →':'Discover in this tab →',async()=>{
        const title=proposedName.trim();
        if(!title||!day||day<'1901-01-01'||day>'2199-12-31')throw Error('Enter a business name and a valid planning date.');
        if(!approved.checked)throw Error('Confirm that the source tables and columns are correct.');
        const data=cleanDataset({tables:sheets.map(s=>mapSheet(s.rows,s.at,s.role,s.mapping,s.title))});
        const draft=refresh(memory()??null,data);
        study(draft,day);
        if(storage){
          const saved=await workspace({action:'connect',name:title,id:shop?.id??null,version:shop?.version??0,confirmed:true,data});
          sync(saved);
        }else shop={id:null,version:0,name:title,memory:draft};
        fake=false;sheets=[];extra='';show('overview');
      },'primary');
      controls.append(box(heading('2 · Confirm the mappings'),small(storage?
        'Selected fields, source labels, row numbers and later decisions are saved in this encrypted vault. Lock it before leaving the computer.':
        'Temporary review. Reloading the page will discard this business.'),
        shop?.memory?div('sfError','Full refresh: replace the previous tables, including history. Existing workdays stay separate. Changed customers need new approvals.'):null,
        node('label','',approved,'All tables belong to this business. I checked the dates, columns and money fields.'),commit));
    }
  }
  show('start');switchMode(true);
}
