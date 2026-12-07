export const PREPARE_HTML = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prepare delivery sheet · Bring My Flowers</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;background:#f3f5f0;color:#20352b;margin:0}main{max-width:1100px;margin:auto;padding:24px}a{color:#225b43}h1{font-size:32px;margin-bottom:4px}p{max-width:850px}button,.link{background:#24543e;color:white;border:0;padding:11px 16px;border-radius:7px;cursor:pointer;display:inline-block}button:disabled{opacity:.45;cursor:not-allowed}.secondary{background:#e6e9e1;color:#20352b}input,select,textarea{font:inherit;padding:9px;border:1px solid #9daea1;border-radius:5px;box-sizing:border-box;max-width:100%}textarea{width:100%;min-height:70px}label{display:flex;flex-direction:column;gap:4px;font-size:14px}.toolbar,.fields,.actions{display:flex;gap:14px;flex-wrap:wrap;align-items:end}.fields>*{flex:1;min-width:160px}.card{background:white;padding:20px;margin:16px 0;border:1px solid #d2ddd4;border-radius:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f6f3;padding:12px;font:14px/1.5 system-ui}#notice{padding:12px 0;font-weight:600;white-space:pre-wrap}.error{color:#a22222}.muted{color:#58665d}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px;border-bottom:1px solid #ddd}.tablewrap{overflow:auto}.actions{margin-top:12px}details{margin:12px 0}
</style></head><body><main>
<a href="/">← Owner console</a><h1>Prepare delivery sheet</h1>
<p>Review proposed changes, check the delivery list, then save a final version. Late instructions create a new draft; previous final versions remain available.</p>
<div class="toolbar"><label>Delivery date<input id="date" type="date"></label><button id="load">Load draft</button><button id="stage" class="secondary">Bring in new messages</button><button id="enable" class="secondary">Enable assisted review</button></div>
<p id="mode" class="muted"></p><div id="notice" role="status" aria-live="polite"></div>
<div class="card"><h2 id="summary">Loading…</h2><p id="freshness"></p><div class="actions"><a id="draft" class="link secondary">Download draft</a><button id="finalize" disabled>Confirm final sheet</button></div><p class="muted">Finalizing saves a dispatch plan. It does not record deliveries or payments and does not send a WhatsApp message.</p><div id="versions"></div></div>
<p id="legacy-reviews" hidden>Earlier staff updates still need review. <a href="/">Open owner console → Review queue</a>, resolve each item after checking its evidence, then reload this draft.</p>
<h2>Needs a decision</h2><p>Confirm the customer and effective date. Holds and resumes take effect today. Skip moves planned deliveries from the chosen date; reschedule moves the next delivery to that date. Use Delivery instruction for collection or timing notes.</p><div id="proposals"></div>
<details><summary>Handled items</summary><div id="handled"></div></details>
<h2>Delivery list</h2><div class="tablewrap"><table><thead><tr><th>ID</th><th>Customer</th><th>Zone</th><th>Instructions</th></tr></thead><tbody id="rows"></tbody></table></div>
</main><script>
let state,customers=[],today='';const $=id=>document.getElementById(id);
function el(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function notice(text,error=false){$('notice').textContent=text;$('notice').className=error?'error':'';}
async function api(url,body){const r=await fetch(url,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(r.status===401){location.href='/login';throw Error('Sign in to continue');}const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed');return j;}
async function run(fn){try{await fn();}catch(e){notice(e.message,true);}}
function field(label,input){const n=el('label',label);n.append(input);return n;}
function renderProposal(p){
 const box=el('section');box.className='card';box.append(el('h3',p.suggested_name||'Customer needs identification'));
 box.append(el('p','Message #'+p.message_id+' · '+p.received_at));box.append(el('pre',p.source_text));
 if(p.requiresDispatchReview){const warning=el('p','Delivery condition: check the payment or owner clearance before resolving this item. An ordinary note cannot clear it. Only choose Hold if an ongoing subscription hold is intended. If the condition was resolved or superseded, use Ignore and record the evidence in the decision reason.');warning.className='error';box.append(warning);}
 const source=el('details');source.append(el('summary','Full message and reply context'));source.append(el('pre',p.message_text));if(p.quoted_text)source.append(el('pre','Quoted message:\n'+p.quoted_text));box.append(source);
 const fields=el('div');fields.className='fields';const customer=el('select');customer.append(new Option('Select customer',''));customers.forEach(c=>customer.append(new Option(c.name+' (#'+c.id+')',c.id)));customer.value=p.customer_id;
 const action=el('select');[['REVIEW','Choose action'],['HOLD','Hold subscription'],['RESUME','Resume subscription'],['SKIP','Skip weeks'],['RESCHEDULE','Reschedule next delivery'],['NOTE','Delivery instruction']].filter(a=>!p.requiresDispatchReview||a[0]!=='NOTE').forEach(a=>action.append(new Option(a[1],a[0])));action.value=p.requiresDispatchReview&&p.action==='NOTE'?'REVIEW':p.action;
 const date=el('input');date.type='date';date.value=['HOLD','RESUME'].includes(p.action)?today:p.effective_date;
 action.onchange=()=>{if(['HOLD','RESUME'].includes(action.value))date.value=today;};
 const weeks=el('input');weeks.type='number';weeks.min='1';weeks.max='12';weeks.value=p.weeks;
 fields.append(field('Customer',customer),field('Action',action),field('Effective date',date),field('Weeks to skip',weeks));box.append(fields);
 const note=el('textarea');note.value=p.note;box.append(field('Delivery instruction (for notes)',note));
 const reason=el('input');reason.placeholder='Why is this correct, or why should it be ignored?';box.append(field('Decision reason',reason));
 const actions=el('div');actions.className='actions';
 for(const decision of ['APPLY','IGNORE']){const b=el('button',decision==='APPLY'?'Confirm change':'Ignore');if(decision==='IGNORE')b.className='secondary';b.onclick=()=>run(async()=>{b.disabled=true;try{await api('/api/preparation/proposals/'+p.id,{decision,customerId:customer.value,action:action.value,effectiveDate:date.value,weeks:Number(weeks.value),note:note.value,reason:reason.value});await load();notice('Decision saved.');}finally{b.disabled=false;}});actions.append(b);}box.append(actions);return box;
}
async function load(){state=await api('/api/preparation?date='+$('date').value);today=state.today;customers=state.customers;
 $('mode').textContent=state.enabled?'Assisted review is on: incoming updates wait for confirmation.':'Assisted review is off. Enable it to stop automatic application of incoming updates and automatic sheet sending.';
 $('enable').hidden=state.enabled;$('summary').textContent=state.rows.length+' deliveries · '+state.pending+' decisions pending · '+state.legacyReviews+' earlier review items';
 $('legacy-reviews').hidden=!state.legacyReviews;
 $('freshness').textContent=state.unprocessed+' new messages awaiting intake. Latest stored message: '+(state.lastMessage||'none')+'. Latest feedback date: '+(state.freshness?.deliveryLog?.latestDate||'unknown')+'. '+(state.freshness?.warnings||[]).join(' ');
 $('finalize').disabled=!state.enabled||state.pending>0||state.unprocessed>0||state.legacyReviews>0;
 $('draft').href='/api/sheet?date='+state.date;
 $('proposals').replaceChildren(...state.proposals.filter(p=>p.status==='PENDING').map(renderProposal));
 if(!state.pending)$('proposals').append(el('p',state.legacyReviews?'No new proposals. Earlier review items still block finalization.':'No pending decisions. Check the delivery list before finalizing.'));
 $('handled').replaceChildren(...state.proposals.filter(p=>p.status!=='PENDING').map(p=>el('p','#'+p.id+' '+p.status+' · '+p.source_text+' · '+p.decision_reason)));
 $('rows').replaceChildren(...state.rows.map(r=>{const tr=el('tr');[r.id,r.name,r.zone,r.extraInstruction].forEach(t=>tr.append(el('td',t)));return tr;}));
 $('versions').replaceChildren(...state.versions.map(v=>{const p=el('p');const a=el('a','Final v'+v.version+' · '+v.created_at);a.href='/api/preparation/final/'+v.id;p.append(a);if(v.input_token===state.token)p.append(el('span',' — matches current draft'));return p;}));
}
$('load').onclick=()=>run(load);
$('stage').onclick=()=>run(async()=>{await api('/api/preparation/stage',{date:$('date').value});await load();notice('Messages split into proposals. Confirm the effective date on each item.');});
$('enable').onclick=()=>run(async()=>{await api('/api/preparation/enable',{});await load();notice('Assisted review enabled. New updates will wait for confirmation.');});
$('finalize').onclick=()=>run(async()=>{const result=await api('/api/preparation/finalize',{date:state.date,token:state.token});await load();notice('Final version saved. Download it below.');});
run(async()=>{const initial=await api('/api/preparation');$('date').value=initial.date;await load();});
</script></body></html>`;
