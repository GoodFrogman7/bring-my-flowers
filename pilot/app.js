import { dispatchCheck, parseStops, reviewCounts } from '../src/business/dispatchCheck';
import { todayIST, addDays } from '../src/business/dates';
import { askDay, followUp, priority } from '../src/business/dayAgent';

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
let view = 'ask', previousRow, model = null, generation = 0;
let input, result, selected, sample;
const stats = () => reviewCounts(result, decisions, sample);
const tag = kind => 'badge ' + (kind === 'Hold / skip' || kind === 'Payment' ? 'flag' : 'neutral');
const ref = check => check.line === null ? 'Source list' : 'Staff update · line ' + check.line;
function begin(data, isSample, restored = []) {
  const next = dispatchCheck(data.roster, data.updates);
  if (!Array.isArray(restored) || restored.length > next.cases.length) throw Error('Invalid decisions.');
  const prior = new Map();
  for (const item of restored) {
    if (!Number.isInteger(item.index) || !next.cases[item.index] || prior.has(item.index) ||
        !['edit','unchanged'].includes(item.outcome) || typeof item.reason !== 'string' ||
        !item.reason.trim() || item.reason.length > 200 ||
        item.source !== next.cases[item.index].source) throw Error('The saved decision no longer matches its source.');
    prior.set(item.index, {outcome:item.outcome,reason:item.reason});
  }
  input = data;
  result = next;
  sample = isSample;
  decisions.clear();
  prior.forEach((value,i)=>decisions.set(i,value));
  previousRow = undefined;
  $('shop').textContent = data.shop;
  $('find').value = '';
  $('question').value = '';
  selected = 0;
  $('mode').textContent = sample ? 'Fictional example' : 'Private review';
  $('mode').className = sample ? 'badge example' : 'badge';
  $('date').textContent = 'Service date · ' + data.date;
  $('input').textContent = data.roster + '\n\nStaff messages\n' + data.updates;
  $('raw').open = false;
  $('records').replaceChildren();
  $('queue').scrollTop = 0;
  render();
  show('ask');
}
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
$('undo').onclick = () => { decisions.delete(selected); render('Reopened for review.'); };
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
    const lines=[['ID','Name','Zone','Time Slot','Collect'],...stops.map(s=>[s.id,s.name,s.zone,s.slot,s.collect]),row];
    const next=lines.map(line=>line.join('\t')).join('\n');
    parseStops(next);
    $('roster').value=next;
    fields.forEach(id=>$(id).value='');
    $('fields').hidden=true;
    $('stopError').textContent='';
    $('manual').focus();
  }catch(e){$('stopError').textContent=e.message;}
};
function newDay(reuse) {
  $('intake').reset();
  $('fields').hidden=true;
  $('stopError').textContent='';
  $('error').textContent = '';
  $('business').value = sample && !reuse ? '' : input.shop;
  $('service').value = reuse ? addDays(input.date,1) : example.date;
  $('roster').value = reuse ? input.roster : '';
  $('updates').value = '';
  $('start').showModal();
}
$('open').onclick = () => newDay(false);
$('reuse').onclick = () => newDay(true);
$('template').onclick = () => {
  $('business').value = example.shop;
  $('roster').value = example.roster;
  $('updates').value = example.updates;
};
$('sample').onclick = () => $('examples').showModal();
function replaceDay() {
  return (sample && !decisions.size) || confirm('Replace this workday and any unsaved decisions? Save day first if you need to return.');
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
    if (!replaceDay()) return;
    begin(data, samples.some(s => data.roster.trim() === s.roster || data.updates.trim() === s.updates));
    $('start').close();
    $('intake').reset();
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
$('saveDay').onclick = () => {
  if(!confirm('Save a private, unencrypted copy including the route, staff messages and saved decisions? Choose a local folder outside cloud sync.')) return;
  download({format:'daylist-1',sample,input,decisions:records()},'PRIVATE-daylist-'+input.date+'.json');
};
$('restore').onclick = ()=>$('file').click();
$('file').onchange=async()=>{
  const file=$('file').files[0];
  $('file').value='';
  if(!file) return;
  try{
    if(file.size>4000000) throw Error();
    const saved=JSON.parse(await file.text());
    const {shop,date,roster,updates}=saved.input;
    if(saved.format!=='daylist-1'||typeof saved.sample!=='boolean'||typeof shop!=='string'||!shop.trim()||shop.length>60||
       !/^\d{4}-\d{2}-\d{2}$/.test(date)||addDays(date,0)!==date||typeof roster!=='string'||typeof updates!=='string') throw Error();
    if(replaceDay()) begin({shop,date,roster,updates},saved.sample,saved.decisions);
  }catch {alert('Open an unchanged PRIVATE-daylist JSON file saved by this app. A counts summary cannot restore a route.');}
};
function show(next) {
  view=next;
  for(const name of ['ask','review','route']) $(name).hidden=next!==name;
  for(const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed',String(button.dataset.view===next));
  if(next==='route') renderRoute();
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
  previousRow=undefined;
  ask('Day brief');
}

const canPlan=document.documentElement.dataset.local==='on' && location.hostname==='127.0.0.1';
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
const prompts=['What first?','Show collections','By zone','Which skips?','Plan my day'];
for(const question of prompts){
  const b=el('button',question);
  b.onclick=()=>ask(question);
  $('prompts').append(b);
}
async function ask(question){
  const turn=++generation;
  const answer=plan=>askDay(result,decisions,question,input.date,previousRow,plan);
  let response=answer();
  let planner=false, unavailable=false;
  $('asked').textContent=question+' · '+input.date;
  $('sources').replaceChildren();
  $('askButton').disabled=false;
  $('method').textContent='';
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
  previousRow=response.focus;
  $('reply').textContent=response.text;
  if(unavailable) $('engine').textContent='AI unavailable · tools on';
  else if(planner) $('engine').textContent='Local AI · '+model;
  $('method').textContent=(unavailable?'Model unavailable. ': '')+(planner?'Local model selected: ':'Local tools · ')+response.tool+
    ' · '+result.stops.length+' route rows · '+result.cases.length+' checks · No automatic changes';
  if(response.draft){
    const button=el('button','Preview update →');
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
    begin(data,sample,records());
    $('newMessage').close();
    inspect(result.cases.length-1);
  }catch(error){$('what').textContent=error.message;}
};
begin({...example},true);
if(canPlan) {
  modelStatus();
  setTimeout(modelStatus,3000);
  setTimeout(modelStatus,9000);
}
