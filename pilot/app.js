import '../src/local/unlock';
import { dispatchCheck, parseStops, reviewCounts } from '../src/business/dispatchCheck';
import { todayIST, addDays } from '../src/business/dates';
import { askDay, followUp, priority } from '../src/business/dayAgent';
import { readSnapshot, reviewSignals } from '../src/business/daySnapshot';
import {classifier} from '../src/business/fitLocal';
import { asksForRules, describeRules } from '../src/business/dayRules';
import { setupImport } from './import';
import { operationsPanel } from './operations';
import { startStudio } from './studio';
import { startPlanner } from './planner';
import {prepareTurn,rememberTurn} from '../src/business/dayConversation';
import {say} from '../src/business/dayLanguage';

const $ = id => document.getElementById(id);
const el = (tag, text, cls = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  return node;
};
const example = {
  shop: 'Petal & Stem',
  date: addDays(todayIST(), 1),
  roster: `ID | Name | Zone | Time Slot | Collect
A17 | Mira Petal | North | 9–11 am | 0
A18 | Noor Fern | North | 9–11 am | 0
A19 | Ravi Bloom | South | 11–1 pm | 250
B21 | Dev Leaf | West | 2–4 pm | 0
B22 | Tara Moss | West | 2–4 pm | 0
B23 | Dev Leaf | South | 4–6 pm | 0`,
  updates: `#A18 Noor Fern — away this week, please skip. Keep my box for next week.
#A19 Ravi Bloom — paid ₹250 by UPI. Can you check before sending?
Dev Leaf — change to office delivery, after 3 pm.`
};
const samples = [example,{
  shop:'Lunchbox Kitchen',date:example.date,
  roster:'ID|Name|Zone|Time Slot|Collect\nT1|Ash|East|12–1 pm|125\nT2|Bee|North|12–1 pm|0\nT3|Sky|East|1–2 pm|160',
  updates:'Bee — no onion in the lunch box today\n#T1 paid via UPI, please verify\n#T3 skip lunch this week'
},{
  shop:'Morning Milk',date:example.date,
  roster:'ID|Name|Zone|Time Slot|Collect\nD1|Sage|West|6 am|200\nD2|Reed|South|6 am|0\nD3|Kit|South|7 am|',
  updates:'Reed — mat bhejna, travelling\n#D1 change to two litres\n#D4 please resume'
}];
const decisions = new Map();
let view = 'ask', conversation={}, lastReply, model = null, generation = 0;
let input, result, selected, sample, studioSource;
let pastLearned=null;
function learnedHint(){
  const hint=$('priorJudgment');
  const item=result.cases[selected];
  hint.hidden=true;hint.textContent='';
  if(!pastLearned||!item||decisions.has(selected))return;
  const resultHint=pastLearned.predict(reviewSignals(item));
  if(!resultHint)return;
  hint.hidden=false;
  hint.textContent='From '+pastLearned.count+' earlier decisions · Similar checks tended to be '+
    (resultHint.label==='edit'?'flagged for edits':'left unchanged')+'. Verify this source independently.';
}
const canPlan=document.documentElement.dataset.local==='on' && location.hostname==='127.0.0.1';
const storage=canPlan && document.documentElement.dataset.storage==='on';
const vault=storage ? window.openLocalVault('LocalDaybook') : null;
let active=null, draftShop=null, draftLayout=null, dirty=false;
const stats = () => reviewCounts(result, decisions, sample);
const tag = kind => 'badge ' + (kind === 'Hold / skip' || kind === 'Payment' ? 'flag' : 'neutral');
const ref = check => check.line === null ? 'Source list' : 'Staff update · line ' + check.line;
function begin(data, isSample, restored = [], workspace=null, changed=!isSample,source=null) {
  const {saved,result:next,prior}=readSnapshot({format:'daylist-1',sample:isSample,input:data,decisions:restored});
  input = saved.input;
  studioSource=input.origin==='studio'?source:null;
  result = next;
  sample = isSample;
  active = sample ? null : workspace;
  pastLearned=null;
  const loaded=input;
  if(active?.id&&storage){
    const {id,version}=active;
    workspaceRead({action:'reviewModel',id,version,name:input.shop,date:input.date}).then(({model})=>{
      if(input!==loaded || active?.id!==id)return;
      pastLearned={predict:classifier(model),count:model.samples};learnedHint();
    }).catch(()=>{/* optional context, never block review */});
  }
  draftShop = draftLayout = null;
  decisions.clear();
  prior.forEach((value,i)=>decisions.set(i,value));
  resetChat();
  $('shop').textContent = data.shop;
  $('find').value = '';
  $('question').value = '';
  selected = 0;
  markChanged(changed);
  $('intake').reset();
  $('workspace').replaceChildren();
  $('messageForm').reset();
  $('what').textContent='';
  $('routeRows').replaceChildren();
  for (const id of ['hint','source','title','kind','check','candidates','feedback','ref','label','numbers']) $(id).textContent='';
  $('date').textContent = 'Service date · ' + data.date;
  $('input').textContent = data.roster + '\n\nStaff messages\n' + data.updates;
  $('raw').open = false;
  $('records').replaceChildren();
  $('queue').scrollTop = 0;
  render();
  show('ask');
  connectRules();
  operations.reset(active,input,sample,result.stops,studioSource);
}
function markChanged(value=true){
  dirty=value;
  $('mode').textContent=sample?'Fictional example':dirty?'Unsaved workday':active?.update?'Saved on this PC':'Private review';
  $('mode').className=sample || dirty ? 'badge example':'badge';
  $('persist').hidden=!storage || sample;
  $('persist').disabled=!dirty;
}
window.addEventListener('bmf-lock',()=>{dirty=false;});
window.addEventListener('beforeunload',e=>{
  if(dirty && !sample){ e.preventDefault(); e.returnValue=true; }
});
function render(message = '') {
  const counts = stats();
  $('stops').textContent = counts.stops;
  $('total').textContent = counts.checks;
  $('pending').textContent = counts.unresolved;
  $('editCount').textContent = counts.flaggedForEdit;
  $('badge').textContent = counts.unresolved;
  refreshBrief();
  $('detail').hidden = counts.checks === 0;
  if (!counts.checks) {
    $('queue').replaceChildren(el('p','No checks yet. Add a staff update to get started.','pad dim'));
    $('progress').textContent = '';
    $('reason').value = '';
    return;
  }
  $('progress').textContent = decisions.size + ' of ' + counts.checks + ' checked';
  $('queue').replaceChildren(...result.cases.map((item, i) => {
    const button = el('button', '', 'case');
    button.setAttribute('aria-current', String(i === selected));
    const state = decisions.get(i)?.outcome;
    const top = el('div', '', 'row spread');
    top.append(el('span', item.kind, tag(item.kind)), el('span', state === 'edit' ? 'Edit flagged' : state ? 'Checked' : 'Open', 'small dim'));
    button.append(top, el('strong', item.title), el('span',item.source,'snippet dim small'));
    button.onclick = () => inspect(i);
    return button;
  }));
  const item = result.cases[selected];
  $('title').textContent = item.title;
  $('kind').textContent = item.kind;
  $('kind').className = tag(item.kind);
  $('ref').textContent = ref(item);
  $('source').textContent = item.source;
  $('check').textContent = followUp(item,input.date);
  refreshRule();
  $('triage').hidden=!canPlan || item.line===null;
  $('interpret').disabled=false;
  $('hint').textContent='Checks this line only. Suggestions cannot clear a review or change a stop.';
  $('candidates').replaceChildren(...item.candidates.map(stop => {
    const row = el('div', '', 'cardrow');
    for (const [label, value] of [
      ['Row ' + stop.row + ' · ' + (stop.id ? '#' + stop.id : 'No ID'), stop.name || 'No name'],
      [stop.zone || 'Zone not given', stop.slot || 'Slot not given'],
      ['Collect · as listed', stop.collect || 'Not specified']
    ]) {
      const cell = el('div', '');
      cell.append(el('span',label,'small dim'),el('b',value));
      row.append(cell);
    }
    return row;
  }));
  if (!item.candidates.length) $('candidates').textContent = 'No ID or alias match. Check the original order.';
  $('candidates').scrollTop = 0;
  const existing = decisions.get(selected);
  learnedHint();
  $('undo').hidden = !existing;
  $('reason').value = existing?.reason ?? '';
  $('feedback').textContent = message || (existing ? 'Reviewed. You can change or reopen this decision.' :
    'Check the source and the service date. Your decision updates only this checklist.');
}
$('decision').onsubmit = e => {
  e.preventDefault();
  const outcome = e.submitter?.value;
  const reason = $('reason').value.trim();
  if (!reason || !['edit','unchanged'].includes(outcome)) return;
  decisions.set(selected, { outcome, reason });
  markChanged();
  const next = result.cases.findIndex((_,i) => !decisions.has(i));
  if (next === -1) {
    render('All checks reviewed. Confirm edits in the original sheet.');
    report();
  } else {
    selected = next;
    render('Decision recorded. Showing the next open check.');
    const current = $('queue').children[selected];
    $('queue').scrollTop = current.offsetTop - $('queue').children[0].offsetTop;
    $('title').focus();
  }
};
$('undo').onclick = () => { decisions.delete(selected); markChanged(); render('Reopened for review.'); };
const fields=['code','alias','area','slot','cash'];
const hasEntry=()=>fields.some(id=>$(id).value.trim());
$('manual').onclick=()=>{
  $('fields').hidden=false;
  $('code').focus();
};
$('put').onclick=()=>{
  try{
    const row=fields.map(id=>$(id).value.trim());
    if(!row[0]||!row[1]||row.some(v=>/["|\t]/.test(v))) throw Error('Include the ID and alias, without quotes, tabs or pipes.');
    const table=$('roster').value;
    const stops=table.trim()?parseStops(table):[];
    if(stops.some(s=>s.id===row[0])) throw Error('ID already on the list. Check the earlier entry first.');
    const lines=[['ID','Name','Zone','Time Slot','Collect']];
    for(const s of stops) lines[s.row-1]=[s.id,s.name,s.zone,s.slot,s.collect];
    lines.push(row);
    const next=lines.map(line=>line.join('\t')).join('\n');
    parseStops(next);
    $('roster').value=next;
    fields.forEach(id=>$(id).value='');
    $('fields').hidden=true;
    $('stopError').textContent='';
    $('manual').focus();
  }catch(e){$('stopError').textContent=e.message;}
};
const resetSheet=setupImport({
  storage, business:()=>draftShop,
  accepted:(roster,layout)=>{ $('roster').value=roster; draftLayout=layout; }
});
$('start').onclose=()=>{
  resetSheet();
  $('intake').reset();
  $('workspace').replaceChildren();
  draftShop=draftLayout=null;
};
$('roster').oninput=()=>{ draftLayout=null; $('importNote').hidden=true; };
function newDay(reuse,blank=false) {
  $('intake').reset();
  $('service').readOnly=false;
  draftShop=draftLayout=null;
  $('workspace').replaceChildren();
  $('pickBusiness').hidden=true;
  $('importNote').hidden=true;
  $('fields').hidden=true;
  $('stopError').textContent='';
  $('error').textContent = '';
  $('business').readOnly=false;
  $('business').value = blank || (sample && !reuse) ? '' : input.shop;
  $('service').value = reuse ? addDays(input.date,1) : example.date;
  $('roster').value = reuse ? input.roster : '';
  $('updates').value = '';
  $('template').hidden=reuse;
  $('start').scrollTop=0;
  $('start').showModal();
  if(!storage) return;
  if(reuse && active?.id){
    draftShop={...active,name:input.shop};
    $('business').readOnly=true;
    return;
  }
  if(reuse || blank) return;
  const token=++loading;
  workspace({action:'list'}).then(({shops})=>{
    if(token!==loading || !$('start').open || !shops.length) return;
    const selector=$('workspace');
    selector.replaceChildren(new Option('+ New business',''),...shops.map(s=>new Option(s.name,s.id)));
    $('pickBusiness').hidden=false;
    selector.onchange=()=>{
      if(($('roster').value || $('updates').value || hasEntry()) && !confirm('Clear the draft before switching business?')){
        selector.value=draftShop?.id || '';
        return;
      }
      draftShop=shops.find(s=>s.id===selector.value) ?? null;
      let suggested=example.date;
      while(draftShop?.dates.includes(suggested)) suggested=addDays(suggested,1);
      $('service').value=suggested;
      $('business').readOnly=!!draftShop;
      $('business').value=draftShop?.name ?? '';
      $('template').hidden=!!draftShop;
      $('roster').value=$('updates').value='';
      $('roster').oninput();
      fields.forEach(id=>$(id).value='');
      $('error').textContent=$('stopError').textContent='';
    };
    if(active?.id && !$('roster').value && !$('updates').value && !hasEntry() && $('business').value===input.shop){
      selector.value=active.id;
      selector.onchange();
    }
  }).catch(e=>{ if(token===loading) $('error').textContent=e.message; });
}
$('open').onclick = () => newDay(false);
$('reuse').onclick = () => newDay(true);
$('template').onclick = () => {
  $('roster').oninput();
  $('business').value = example.shop;
  $('roster').value = example.roster;
  $('updates').value = example.updates;
};
$('sample').onclick = () => $('examples').showModal();
function replaceDay() {
  return !dirty || confirm('Replace this workday and lose any unsaved changes? Cancel to save or export first.');
}
for (const [index,data] of samples.entries()) {
  const btn=el('button',['Flower shop','Meal delivery','Milk delivery'][index]+' · '+data.shop);
  btn.onclick=()=>{ if (replaceDay()) {begin({...data}, true); $('examples').close();} };
  $('options').append(btn);
}
$('intake').onsubmit = e => {
  e.preventDefault();
  const data = {shop:$('business').value.trim(),date:$('service').value, roster:$('roster').value, updates:$('updates').value};
  try {
    if (!data.shop) throw Error('Provide a business name.');
    if (hasEntry()) throw Error('Add your typed stop to the list or clear its fields first.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) throw Error('Choose a service date with a four-digit year.');
    if (draftShop?.dates?.includes(data.date)) throw Error('This date is saved. Use Workspaces to open it or choose another date.');
    if (!replaceDay()) return;
    const space={id:draftShop?.id??null,version:draftShop?.version??0,layout:draftShop?.layout,
      pending:draftLayout,update:false};
    begin(data, samples.some(s => data.roster.trim() === s.roster || data.updates.trim() === s.updates),[],space);
    $('start').close();
  } catch (error) {
    $('error').textContent = error.message;
  }
};
function report() {
  const c = stats();
  $('label').textContent = c.scope + ' · ' + input.date + ' · ' + (c.unresolved ? 'Incomplete' : 'Reviewed');
  $('numbers').textContent = c.stops + ' rows · ' + c.checks + ' checks\n' + c.flaggedForEdit +
    ' flagged for edit · ' + c.markedUnchanged + ' unchanged · ' + c.unresolved + ' open';
  $('records').replaceChildren(...result.cases.map((check,i) => {
    const d = decisions.get(i);
    const section = el('div','','record');
    const state = !d ? 'Open' : d.outcome === 'edit' ? 'Flag for edit' : 'No change';
    section.append(el('strong',state + ' · ' + check.title), el('p',ref(check) + ': ' + check.source),
      el('p','Candidate rows: ' + (check.candidates.map(s=>s.row).join(', ') || 'none'), 'small dim'),
      el('p',d?.reason || 'Needs review'));
    return section;
  }));
  $('summary').showModal();
}
function download(contents, name) {
  const blob = new Blob([JSON.stringify(contents,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = el('a','Save counts');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
$('save').onclick = () => download(stats(),sample ? 'fictional-example.json' : 'dispatch-counts.json');
$('report').onclick = report;
$('print').onclick = () => window.print();
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();

function records(){
  return [...decisions].map(([index,d])=>({index,...d,source:result.cases[index].source}));
}
const snapshot=()=>({format:'daylist-1',sample,input,decisions:records()});
let loading=0;
async function workspace(payload) {
  if(!storage) throw Error('Launch with Open Daylist.cmd to use workspaces.');
  const res=await fetch('/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-BMF-Session':await vault.unlock()},
    body:JSON.stringify(payload),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)})
    .catch(()=>{throw Error('Cannot reach Daylist. Export your day before restarting the launcher.');});
  if(res.status===401) vault.expired();
  const response=await res.json();
  if(!res.ok) throw Error(response.error || 'Could not access the workspace. Export a private copy first.');
  return response;
}
const workspaceRead=workspace;
if(storage){
  $('spaces').hidden=false;
  $('storageNote').textContent='Review only. No automatic edits, payments or messages. Save to this PC to return through Workspaces.';
}
$('saving').oncancel=e=>e.preventDefault();
$('persist').onclick=async()=>{
  if(sample || !dirty || !storage) return;
  const {id=null,version=0,update=false,pending=null}=active ?? {};
  if(!confirm((update?'Update ':'Save ')+input.shop+' · '+input.date+' on this PC?\n\n'+
    'Stores your route, notes'+(pending?', column choices':'')+' and decisions in this encrypted vault. Saved decisions help train suggestions for later days. Anyone with the unlocked vault can read them.')) return;
  $('saving').showModal();
  try{
    const saved=await workspace({action:'save',id,version,update,layout:pending,day:snapshot()});
    active={...saved,layout:pending ?? active?.layout,update:true,book:active?.book};
    markChanged(false);
    connectRules();
    operations.reset(active,input,sample,result.stops,studioSource);
  }catch(error){alert(error.message);}
  finally{$('saving').close();}
};
$('library').onclose=()=>{
  ++loading;
  $('savedShop').replaceChildren();
  $('savedShop').onchange=null;
  $('savedDate').replaceChildren();
};
$('spaces').onclick=async()=>{
  const turn=++loading;
  $('savedFields').hidden=true;
  $('resume').disabled=true;
  $('spaceError').textContent='Looking for saved days…';
  $('library').showModal();
  try{
    const {shops}=await workspace({action:'list'});
    if(turn!==loading || !$('library').open) return;
    if(!shops.length){
      $('spaceError').textContent='No saved days yet. Start a new business, open its first day and choose Save to this PC.';
      return;
    }
    $('spaceError').textContent='';
    $('savedFields').hidden=false;
    $('savedShop').replaceChildren(...shops.map(s=>new Option(s.name,s.id)));
    if(shops.some(s=>s.id===active?.id)) $('savedShop').value=active.id;
    $('savedShop').onchange=()=>{
      const shop=shops[$('savedShop').selectedIndex];
      $('savedDate').replaceChildren(...shop.dates.map(date=>new Option(date,date)));
      $('resume').disabled=!shop.dates.length;
    };
    $('savedShop').onchange();
  }catch(e){if(turn===loading) $('spaceError').textContent=e.message;}
};
$('newShop').onclick=()=>{
  $('library').close();
  newDay(false,true);
};
$('resume').onclick=async()=>{
  if(!replaceDay()) return;
  const turn=++loading;
  $('resume').disabled=$('savedShop').disabled=$('savedDate').disabled=true;
  try{
    const data=await workspace({action:'open',id:$('savedShop').value,date:$('savedDate').value});
    if(turn!==loading || !$('library').open) return;
    begin(data.day.input,false,data.day.decisions,{id:data.id,version:data.version,layout:data.layout,update:true},false);
    $('library').close();
  }catch(e){if(turn===loading) $('spaceError').textContent=e.message;}
  finally{$('resume').disabled=$('savedShop').disabled=$('savedDate').disabled=false;}
};
$('saveDay').onclick = () => {
  if(!confirm('Save a private, unencrypted copy including the route, staff messages and saved decisions? Choose a local folder outside cloud sync.')) return;
  download(snapshot(),'PRIVATE-daylist-'+input.date+'.json');
};
$('restore').onclick = ()=>$('file').click();
$('file').onchange=async()=>{
  const file=$('file').files[0];
  $('file').value='';
  if(!file) return;
  try{
    if(file.size>4000000) throw Error();
    const {saved}=readSnapshot(JSON.parse(await file.text()));
    if(replaceDay()) begin(saved.input,saved.sample,saved.decisions);
  }catch {alert('Open an unchanged PRIVATE-daylist JSON file saved by this app. A counts summary cannot restore a route.');}
};
function show(next) {
  view=next;
  for(const name of ['ask','review','route','operations']) $(name).hidden=next!==name;
  for(const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed',String(button.dataset.view===next));
  if(next==='route') renderRoute();
  if(next==='operations') operations.display();
  if(next==='review' && result.cases.length) $('queue').querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest'});
}
for(const button of document.querySelectorAll('[data-view]')) button.onclick=()=>show(button.dataset.view);
function inspect(i) {
  selected=i;
  show('review');
  render();
  $('title').focus();
}
function renderRoute(highlight) {
  const search=$('find').value.trim().toLowerCase();
  const list=result.stops.filter(s=>[s.id,s.name,s.zone].some(v=>v.toLowerCase().includes(search)));
  $('routeRows').replaceChildren(...list.map(stop=>{
    const button=el('button','','routeCard'+(stop.row===highlight?' highlight':''));
    for(const [label,detail] of [[stop.name||'No name','Row '+stop.row+' · '+(stop.id?'#'+stop.id:'Missing ID')],
      [stop.zone||'No zone',stop.slot||'No slot'],[stop.collect||'Not specified','Collect as listed']]){
      const cell=el('span','');cell.append(el('b',label),el('small',detail));button.append(cell);
    }
    button.onclick=()=>{
      if(!stop.id){inspect(result.cases.findIndex(item=>item.candidates.includes(stop)));return;}
      show('ask');
      ask('#'+stop.id);
    };
    return button;
  }));
  if(!list.length) $('routeRows').textContent='No matching stop. Try another ID or alias.';
  $('routeRows').querySelector('.highlight')?.scrollIntoView({block:'center'});
}
$('find').oninput=()=>renderRoute();
function inspectRow(row){
  $('find').value='';
  show('route');
  renderRoute(row);
}
function refreshBrief(){
  generation++;
  $('askButton').disabled=false;
  const c=stats();
  const pending=result.cases.map((item,i)=>({...item,i})).filter(item=>!decisions.has(item.i));
  pending.sort((a,b)=>priority.indexOf(a.kind)-priority.indexOf(b.kind));
  $('priorities').replaceChildren(...pending.slice(0,3).map(item=>{
    const b=el('button','','priority');
    b.append(el('span',item.kind,tag(item.kind)),el('strong',item.title),el('span',item.source,'dim small'));
    b.onclick=()=>inspect(item.i);
    return b;
  }));
  if(!pending.length) $('priorities').textContent=c.checks?'All checks reviewed. Verify edits on the original list.':'No updates yet. Add a message to start checking this route.';
  $('goReview').textContent=pending.length?'Review '+pending.length+' open →':'See summary →';
  $('goReview').onclick=()=>pending.length?inspect(pending[0].i):report();
  resetChat();
  ask('Day brief',true);
}

$('interpret').onclick=async()=>{
  const item=result.cases[selected];
  const status=$('hint');
  $('interpret').disabled=true;
  status.textContent='Reading this note on your computer. First load can take up to a minute…';
  try{
    const response=await fetch('/triage',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({question:item.source}),signal:AbortSignal.timeout(62000),redirect:'error'});
    if(!response.ok)throw Error();
    const {hint}=await response.json();
    if(item!==result.cases[selected])return;
    status.textContent=hint && item.source.includes(hint.quote)
      ? 'Possible '+hint.topic+' · “'+hint.quote+'” — '+hint.question+' Check the source before deciding.'
      : 'No supported interpretation. Ask the dispatcher about the original message.';
  }catch{
    if(item===result.cases[selected])status.textContent='Local model unavailable or busy. Use the question above to review manually.';
  }finally{
    if(item===result.cases[selected])$('interpret').disabled=false;
  }
};
async function modelStatus() {
  if (!canPlan) return;
  try {
    const response=await fetch('/status',{cache:'no-store',redirect:'error'});
    model=(await response.json()).model;
  }catch{ model=null; }
  $('engine').textContent=model?'Local AI · '+model:'Local tools';
}
const prompts=['What first?','Show collections','By zone','Which skips?','Plan my day','Renewals due','Pending balances','Delivery plan'];
const askRules=el('button','Our rules');
const alternatives={
  hi:['पहले क्या देखूँ?','कितने पैसे लेने हैं?','इलाके के हिसाब से','किसकी डिलीवरी रोकनी है?','ड्राइवर को क्या बताऊँ?','किसका रिन्यूअल है?','कुल बकाया कितना है?','डिलीवरी प्लान'],
  hinglish:['Pehle kya dekhun?','Kitna lena hai?','Zone wise','Kiski delivery rokni hai?','Driver ko kya bataun?','Kiski renewal hai?','Kitna baaki hai?','Delivery plan']
};
function resetChat(){
  generation++;
  conversation={};
  lastReply=null;
  setPrompts($('language').value);
  $('pastLines').replaceChildren();
  $('past').open=false;
  $('forget').hidden=$('past').hidden=true;
  $('question').value='';
  $('askButton').disabled=false;
}
$('forget').onclick=()=>{
  resetChat();
  ask('Day brief',true);
  $('question').focus();
};
askRules.onclick=()=>ask('Our rules');
const ruleFields=new Map();
for(const kind of priority){
  const label=el('label',kind);
  const field=el('textarea','');
  field.maxLength=300;
  field.spellcheck=false;
  field.rows=2;
  field.placeholder=kind==='Payment'?'Example: Check the bank reference with the owner before clearing a UPI claim.':'Optional · up to 300 characters';
  label.append(field);
  $('ruleFields').append(label);
  ruleFields.set(kind,field);
}
function refreshRule() {
  const kind=result.cases[selected]?.kind;
  const note=active?.book?.notes[kind];
  $('instruction').hidden=!note;
  $('ruleText').textContent=note || '';
  $('instructionLabel').textContent=note ? 'Owner rule · '+kind+' · '+active.book.approved.slice(0,10) : '';
}
async function connectRules(){
  $('rules').hidden=askRules.hidden=!active?.id;
  $('rules').textContent='Owner rules';
  refreshRule();
  if (!active?.id || active.book) return;
  const space=active;
  $('rules').disabled=true;
  try{
    const book=await workspace({action:'rules',id:space.id,version:space.version,name:input.shop});
    if(space!==active) return;
    space.book=book;
    refreshRule();
  }catch(e){
    if(space===active) {
      space.ruleError=e.message;
      $('rules').textContent='Rules unavailable';
    }
  }finally{ $('rules').disabled=false; }
}
$('rules').onclick=async()=>{
  if(!active?.id) return;
  if(!active.book) await connectRules();
  if(!active?.book) {
    if(active?.ruleError) alert(active.ruleError);
    return;
  }
  $('rulesTitle').textContent='Owner rules · '+input.shop;
  $('ruleError').textContent='';
  $('ruleScope').textContent=active.book.approved?'Last saved: '+new Date(active.book.approved).toLocaleString():'No rules saved yet.';
  for(const [kind,field] of ruleFields) field.value=active.book.notes[kind] || '';
  $('authorized').checked=false;
  $('playbook').showModal();
  $('playbook').scrollTop=0;
};
$('playbook').onclose=()=>{
  $('ruleForm').reset();
  $('rulesTitle').textContent='Owner rules';
  $('ruleScope').textContent='';
};
$('playbook').oncancel=e=>{ if($('applyRules').disabled) e.preventDefault(); };
$('ruleForm').onsubmit=async e=>{
  e.preventDefault();
  if(!$('authorized').checked || !active?.book || $('applyRules').disabled) return;
  const notes=Object.fromEntries(Array.from(ruleFields,([kind,field])=>[kind,field.value.trim()]));
  $('applyRules').disabled=$('exitRules').disabled=true;
  try{
    const {version,...book}=await workspace({action:'approve',name:input.shop,id:active.id,version:active.version,confirmed:true,notes});
    active.version=version;
    active.book=book;
    refreshRule();
    $('playbook').close();
    if(view==='ask') ask('Our rules');
  }catch(err){$('ruleError').textContent=err.message;}
  finally{$('applyRules').disabled=$('exitRules').disabled=false;}
};
function setPrompts(lang){
  const choices=alternatives[lang] || prompts;
  $('prompts').replaceChildren(...choices.map((label,index)=>{
    const b=el('button',label);
    b.onclick=()=>ask(prompts[index],false,label);
    return b;
  }),askRules);
  askRules.textContent=say(lang,'Our rules','हमारे नियम','Hamare rules');
  $('question').placeholder=say(lang,'Ask about a stop, a payment or a route…','डिलीवरी, समय या बकाया के बारे में पूछिए…','Delivery, time ya balance ke baare mein poochhiye…');
}
setPrompts('en');
$('language').onchange=()=>{
  const lang=$('language').value;
  setPrompts(lang);
  if(lastReply) ask(lastReply.question,false,lastReply.label,true);
  else ask('Day brief',true);
};
async function ask(question,initial=false,label=question,replay=false){
  const turn=++generation;
  const prior=replay?lastReply.prior:conversation;
  const mode=$('language').value;
  const query=prepareTurn(result.stops,question,input.date,prior,mode);
  const lang=mode==='auto' && label!==question ? conversation.lang??query.lang : query.lang;
  query.lang=lang;
  const t=(en,hi,roman)=>say(lang,en,hi,roman);
  const finish=(focus,account)=>{
    conversation=rememberTurn(query,result.stops,focus,account);
    if(initial)return;
    if(!replay && lastReply){
      const block=el('div','');
      block.append(el('b',lastReply.label),el('p',lastReply.text,'dim'));
      $('pastLines').prepend(block);
      if($('pastLines').children.length>4) $('pastLines').lastElementChild.remove();
      $('past').hidden=false;
    }
    lastReply={prior,question,label,text:$('reply').textContent};
    $('forget').hidden=false;
    if(mode==='auto') setPrompts(lang);
  };
  const ruleQuestion=!query.reply && asksForRules(query.question);
  const answer=plan=>askDay(result,decisions,query.question,input.date,prior.row,plan,lang,query.detail);
  let response=query.reply ? {tool:query.draft?'preview':'conversation',text:query.reply,draft:query.draft,sources:[]} :
    ruleQuestion ? {tool:'owner rules',sources:[],text:active?.book ? describeRules(active.book,lang) :
    active?.id ? t('Rules not loaded. Open Owner rules to retry.','नियम नहीं मिले। Owner rules फिर खोलिए।','Rules nahi mile. Owner rules phir kholiye.') :
    t('Save or open a business workspace on this PC to use owner rules.','नियम देखने के लिए इस कंप्यूटर पर कारोबार सेव करें या खोलें।','Rules dekhne ke liye is PC par business save ya open kijiye.')} : answer();
  let planner=false, unavailable=false;
  $('reply').lang=lang==='hinglish'?'hi-Latn':lang;
  $('asked').textContent=(initial?t('Day brief','दिन का सारांश','Din ka plan'):label)+' · '+input.date;
  $('sources').replaceChildren();
  $('askButton').disabled=false;
  $('method').textContent='';
  const lookup=query.reply||ruleQuestion ? null : operations.lookup(query.question,lang);
  if(lookup){
    $('asked').textContent=label+' · Operations';
    $('reply').textContent='Checking owner records…';
    const info=await lookup;
    if(turn!==generation) return;
    if(!info){ $('reply').textContent='Workspace refreshed. Ask again to check the latest copy.';return; }
    $('reply').textContent=info.text;
    finish(undefined,info.source?.id??info.registerId);
    $('method').textContent='Local tools · '+(info.registerId?'Studio register':sample?'fictional example':'owner snapshot')+' · No automatic changes';
    if(info.source){
      const button=el('button',t('Open Operations →','रिकॉर्ड देखें →','Record dekhein →'));
      button.onclick=()=>operations.open(info.source);
      $('sources').append(button);
    }
    return;
  }
  if(response.tool==='unknown' && canPlan){
    $('reply').textContent='Checking on this computer…';
    $('askButton').disabled=true;
    if(!model) await modelStatus();
    if(turn!==generation) return;
    if(model) try{
      const result=await fetch('/plan',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({question}),signal:AbortSignal.timeout(62000),redirect:'error'});
      if(result.ok){
        const choice=await result.json();
        if(turn!==generation) return;
        response=answer(choice);
        planner=response.tool!=='unknown';
      } else unavailable=true;
    }catch{ unavailable=true; }
  }
  if(turn!==generation) return;
  $('askButton').disabled=false;
  $('reply').textContent=response.text;
  finish(response.focus);
  if(ruleQuestion && active?.id) {
    const button=el('button','Owner rules · '+input.shop);
    button.onclick=()=>$('rules').click();
    $('sources').append(button);
  }
  if(unavailable) $('engine').textContent='AI unavailable · tools on';
  else if(planner) $('engine').textContent='Local AI · '+model;
  $('method').textContent=(unavailable?'Model unavailable. ': '')+(planner?'Local model selected: ':'Local tools · ')+response.tool+
    ' · '+result.stops.length+' route '+(result.stops.length===1?'row':'rows')+' · '+result.cases.length+
    (result.cases.length===1?' check':' checks')+' · No automatic changes';
  if(response.draft){
    const button=el('button',t('Preview update →','संदेश जाँचें →','Update check karein →'));
    button.onclick=()=>{
      $('add').click();
      $('message').value=response.draft;
      $('message').oninput();
    };
    $('sources').append(button);
  }
  for(const source of response.sources){
    const button=el('button',source.label);
    button.onclick=()=>source.row?inspectRow(source.row):inspect(source.check);
    $('sources').append(button);
  }
}
$('askForm').onsubmit=e=>{
  e.preventDefault();
  const question=$('question').value.trim();
  if(!question)return;
  $('question').value='';
  ask(question);
};
function previewUpdate(){
  const text=$('message').value.trim();
  if(!text) throw Error('Type an update to preview it.');
  // Two blank lines break the previous list's scope. Re-check earlier sources.
  const data={...input,updates:[input.updates,text].filter(Boolean).join('\n\n\n')};
  const next=dispatchCheck(data.roster,data.updates);
  if(next.cases.length!==result.cases.length+1 ||
      result.cases.some((c,i)=>next.cases[i]?.source!==c.source)) {
    throw Error('Add a complete instruction, including a name or ID, on one line.');
  }
  const item=next.cases.at(-1);
  $('what').textContent=item.kind+' · '+item.title+' — '+item.detail;
  return data;
}
$('add').onclick=()=>{
  $('message').value='';
  $('what').textContent='The assistant will suggest a match as you type.';
  $('queueIt').disabled=true;
  $('newMessage').showModal();
  $('message').focus();
};
$('message').oninput=()=>{
  try{previewUpdate();$('queueIt').disabled=false;}
  catch(e){$('what').textContent=e.message;$('queueIt').disabled=true;}
};
$('messageForm').onsubmit=e=>{
  e.preventDefault();
  try{
    const data=previewUpdate();
    begin(data,sample,records(),active,true,studioSource);
    $('newMessage').close();
    inspect(result.cases.length-1);
  }catch(error){$('what').textContent=error.message;}
};
const operations=operationsPanel({
  workspace,storage,openSource:()=>show('operations'),showAnswer:q=>{resetChat();ask(q);},
  openDraft:(day,roster,shop)=>{
    newDay(true);
    draftShop=shop;
    $('service').value=day;
    $('service').readOnly=true;
    $('roster').value=roster;
    $('importNote').hidden=false;
    $('importNote').textContent='Owner plan draft for '+day+'. Check the source, pending instructions and dates before opening. No order has changed.';
  }
});
begin({...example},true);
const openStudio=()=>startStudio({workspace,storage,canPlan,desk:()=>active,canReplace:replaceDay,
  open:(data,fake,space,source)=>begin(data,fake,[],space,!fake,source)});
function boot(){
  openStudio();
  startPlanner({storage,workspace,canPlan,vault,model:()=>model});
}
if(vault) vault.unlock().then(boot); else boot();
if(canPlan) {
  modelStatus();
  setTimeout(modelStatus,3000);
  setTimeout(modelStatus,9000);
}
