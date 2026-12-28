export const PREPARE_HTML = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prepare delivery sheet · Bring My Flowers</title>
<style>
[hidden]{display:none!important}
body{font:16px/1.5 system-ui,sans-serif;background:#f3f5f0;color:#20352b;margin:0}main{max-width:1100px;margin:auto;padding:24px}a{color:#225b43}h1{font-size:32px;margin-bottom:4px}p{max-width:850px}button,.link{background:#24543e;color:white;border:0;padding:11px 16px;border-radius:7px;cursor:pointer;display:inline-block}button:disabled{opacity:.45;cursor:not-allowed}.secondary{background:#e6e9e1;color:#20352b}input,select,textarea{font:inherit;padding:9px;border:1px solid #9daea1;border-radius:5px;box-sizing:border-box;max-width:100%}textarea{width:100%;min-height:70px}label{display:flex;flex-direction:column;gap:4px;font-size:14px}.toolbar,.fields,.actions{display:flex;gap:14px;flex-wrap:wrap;align-items:end}.fields>*{flex:1;min-width:160px}.card{background:white;padding:20px;margin:16px 0;border:1px solid #d2ddd4;border-radius:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f6f3;padding:12px;font:14px/1.5 system-ui}#notice{padding:12px 0;font-weight:600;white-space:pre-wrap}.error{color:#a22222}.muted{color:#58665d}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px;border-bottom:1px solid #ddd}.tablewrap{overflow:auto}.actions{margin-top:12px}details{margin:12px 0}
</style></head><body><main>
<a href="/">← Owner console</a><h1>Prepare delivery sheet</h1>
<p>Review proposed changes, check the delivery list, then save a final version. Late instructions create a new draft; previous final versions remain available.</p>
<div class="toolbar"><label>Delivery date<input id="date" type="date"></label><button id="load">Load draft</button><button id="stage" class="secondary">Bring in new messages</button><button id="enable" class="secondary">Enable assisted review</button></div>
<p id="mode" class="muted"></p><div id="notice" role="status" aria-live="polite"></div>
<div class="card"><h2 id="summary">Loading…</h2><p id="freshness"></p><div id="sheet-issues" role="alert"></div><div class="actions"><a id="draft" class="link secondary">Download draft</a><button id="finalize" disabled>Confirm final sheet</button></div><p class="muted">Finalizing saves a dispatch plan. It does not record deliveries or payments and does not send a WhatsApp message.</p><div id="versions"></div></div>
<p id="legacy-reviews" hidden>Earlier staff updates still need review. <a href="/">Open owner console → Review queue</a>, resolve each item after checking its evidence, then reload this draft.</p>
<section class="card" id="operation-section"><h2>Add or correct a delivery</h2>
<p>Choose the change, identify its source, and preview the exact result before confirming. These actions do not record payment received or delivery completion.</p>
<p id="operation-unsaved" class="error" hidden>This entry has not been confirmed. It is not included in the delivery sheet. Confirm it or clear the entry before finalizing.</p>
<form id="operation-form"><fieldset id="operation-fields" style="border:0;padding:0;margin:0">
<label>Change type<select id="operation-kind"><option value="">Choose a change</option><option value="NEW_ORDER">New one-time order</option><option value="REPLACEMENT">Replacement delivery</option><option value="CANCEL_ORDER">Cancel one-time order</option><option value="DATE_HOLD">Hold subscription for specific dates</option><option value="REVOKE_HOLD">Remove an existing dated hold</option></select></label>
<p id="operation-help" class="muted"></p><div id="operation-payload" class="fields"></div>
<div class="fields"><label>Source reference<input id="operation-source-ref" required minlength="3" maxlength="500" placeholder="Message ID or workbook version + row/item"></label><label>Reviewed by<input id="operation-reviewer" required minlength="2" maxlength="120" placeholder="Reviewer name"></label></div>
<p class="muted">For several items in one message, add a distinct line/item suffix to each reference. Check the change history before submitting an already handled source again.</p>
<label>Original instruction or evidence<textarea id="operation-source-text" required maxlength="16000" placeholder="Keep the original wording and relevant reply context"></textarea></label>
<label>Decision reason<textarea id="operation-reason" required minlength="3" maxlength="2000" placeholder="Explain the verified identity, dates and intended correction"></textarea></label>
</fieldset><div class="actions"><button id="operation-preview-button" type="submit">Preview change</button><button id="operation-clear" type="button" class="secondary">Clear entry</button></div></form>
<p id="operation-status" role="status" aria-live="polite"></p><div id="operation-preview" hidden></div><button id="operation-confirm" type="button" hidden disabled>Confirm this change</button>
</section>
<details class="card"><summary>Find the exact order, delivery, subscription or hold</summary><p>Use an ID from the source sheet or an exact customer name. Check the details before selecting a record; matching names may belong to different customers.</p>
<form id="lookup-form"><div class="fields"><label>Record type<select id="lookup-type"><option value="order">One-time order</option><option value="delivery">Delivery record</option><option value="subscription">Subscription</option><option value="hold">Dated hold</option></select></label><label>Match by<select id="lookup-field"><option value="id">Exact record ID</option><option value="customerId">Exact customer ID</option><option value="customerName">Exact customer name</option></select></label><label>Exact value<input id="lookup-value" required maxlength="200"></label><label id="lookup-date-label">Delivery date / hold coverage (optional)<input id="lookup-date" type="date"></label></div><div class="actions"><button type="submit" class="secondary">Find records</button></div></form>
<p id="lookup-status" role="status"></p><div id="lookup-results"></div></details>
<details class="card"><summary>Confirmed change history</summary><p>These are saved decisions and their sources. They are not proof of payment or completed delivery.</p><button id="operation-history-refresh" class="secondary">Refresh history</button><div id="operation-history"></div></details>
<h2>Needs a decision</h2><p>Confirm the customer and effective date. Holds and resumes take effect today. Skip moves planned deliveries from the chosen date; reschedule moves the next delivery to that date. Use Delivery instruction for collection or timing notes.</p><div id="proposals"></div>
<details><summary>Handled items</summary><div id="handled"></div></details>
<h2>Delivery list</h2><div class="tablewrap"><table><thead><tr><th>ID</th><th>Customer</th><th>Zone</th><th>Instructions</th></tr></thead><tbody id="rows"></tbody></table></div>
</main><script>
let state,customers=[],today='';const $=id=>document.getElementById(id);
function el(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function notice(text,error=false){$('notice').textContent=text;$('notice').className=error?'error':'';}
async function api(url,body){const r=await fetch(url,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(r.status===401){location.href='/login';throw Error('Sign in to continue');}const j=await r.json();if(!r.ok){const e=Error(j.error||'Request failed');e.status=r.status;throw e;}return j;}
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
let operationDirty=false,operationBusy=false,operationUnknown=false,operationApplied=false,operationNeedsReload=false,operationRevision=0,operationPreview=null,operationRequestKey=null;
const operationLabels={NEW_ORDER:'New one-time order',REPLACEMENT:'Replacement delivery',CANCEL_ORDER:'Cancel one-time order',DATE_HOLD:'Dated subscription hold',REVOKE_HOLD:'Remove dated hold'};
const operationDefinitions={
 NEW_ORDER:[['customerName','Recipient name','text',true],['phone','Recipient phone','tel',true],['address','Delivery address','text',true],['zone','Zone','text',true],['bookingDate','Booking date','date',true],['deliveryDate','Delivery date','date',true],['timeSlot','Time slot','text',true],['description','Flowers, quantities and colours','textarea',true],['chargeMode','Charge decision','charge',true],['amount','Amount (₹)','number',true]],
 REPLACEMENT:[['originalOrderId','Original order ID (choose below)','record'],['originalDeliveryId','Original delivery record ID (choose below)','recordNumber'],['deliveryDate','Replacement delivery date','date',true],['timeSlot','Time slot','text',true],['description','Replacement flowers, quantities and colours','textarea',true],['pickupInstructions','Collection instructions, or “No pickup needed”','textarea',true],['chargeMode','Charge decision','charge',true],['amount','Replacement amount (₹)','number',true]],
 CANCEL_ORDER:[['orderId','Order ID to cancel (choose below)','record',true]],
 DATE_HOLD:[['subscriptionId','Subscription ID (choose below)','recordNumber',true],['startDate','First held date (inclusive)','date',true],['endDate','Last held date (inclusive)','date',true]],
 REVOKE_HOLD:[['holdId','Dated hold ID to remove (choose below)','recordNumber',true]]
};
function operationStatus(text,error=false){$('operation-status').textContent=text;$('operation-status').className=error?'error':'';}
function updateFinalButton(){if(state)$('finalize').disabled=!state.enabled||state.pending>0||state.unprocessed>0||state.legacyReviews>0||state.blockers?.length>0||operationDirty||operationBusy||operationNeedsReload;}
function updateOperationButtons(){
 const enabled=Boolean(state&&state.enabled);$('operation-fields').disabled=!enabled||operationBusy||operationUnknown||operationApplied;
 $('operation-preview-button').disabled=!enabled||operationBusy||operationUnknown||operationApplied;
 $('operation-confirm').hidden=!operationPreview||operationApplied;$('operation-confirm').disabled=!enabled||operationBusy||!operationPreview||operationApplied;
 $('operation-clear').disabled=operationBusy;$('operation-unsaved').hidden=!operationDirty;updateFinalButton();
}
function invalidateOperation(){operationRevision++;operationDirty=true;operationPreview=null;operationRequestKey=null;operationUnknown=false;operationApplied=false;$('operation-preview').hidden=true;operationStatus('Entry changed. Preview it before confirming.');updateOperationButtons();}
function renderOperationFields(){
 const kind=$('operation-kind').value;const nodes=[];
 for(const [key,label,type,required] of operationDefinitions[kind]||[]){
  const input=el(type==='textarea'?'textarea':type==='charge'?'select':'input');input.id='operation-'+key;input.dataset.payloadKey=key;input.dataset.valueType=type;input.required=Boolean(required);
  if(type==='charge'){input.append(new Option('Choose charge decision',''),new Option('Charge this amount','CHARGE'),new Option('No charge / complimentary','NO_CHARGE'));}
  else if(type!=='textarea'){input.type=type==='record'||type==='recordNumber'?'text':type;if(type==='record'||type==='recordNumber'){input.readOnly=true;input.placeholder='Find and select the verified record below';}if(type==='number'){input.min='0';input.step='0.01';}}
  if(type==='date')input.value=key==='bookingDate'?today:($('date').value||today);
  if(key==='pickupInstructions')input.placeholder='Describe collection, or enter No pickup needed';
  if(type==='textarea')input.maxLength=12000;else if(type!=='charge'&&type!=='date')input.maxLength=2000;
  nodes.push(field(label,input));
 }
 $('operation-payload').replaceChildren(...nodes);
 const help={NEW_ORDER:'Enter one complete order. An explicit no-charge decision is required for a complimentary order.',REPLACEMENT:'Choose exactly one original order or delivery below. Confirm whether this is a new replacement or a reminder of a replacement already saved. Describe collection explicitly, or enter No pickup needed.',CANCEL_ORDER:'Choose the exact one-time order. Cancellation does not issue a refund or verify payment.',DATE_HOLD:'Both dates are inclusive. This only blocks deliveries in that interval; it does not renew subscriptions, move missed visits or carry credit automatically.',REVOKE_HOLD:'Choose an existing dated hold below. Removing it releases only today and future dates; previous held dates stay unchanged. Other holds and the subscription’s own status still apply.'};
 $('operation-help').textContent=help[kind]||'Choose a change type. Use record lookup below for replacements, cancellations and holds.';
}
function readOperation(){
 const kind=$('operation-kind').value;if(!operationDefinitions[kind])throw Error('Choose a change type');
 const payload={};for(const input of $('operation-payload').querySelectorAll('[data-payload-key]')){
  const key=input.dataset.payloadKey,value=input.value.trim(),type=input.dataset.valueType;
  if((type==='record'||type==='recordNumber')&&!value){if(input.required)throw Error('Find and select the verified record below');continue;}
  if((type==='number'||type==='recordNumber')&&!value)throw Error('Enter an explicit amount or select the record');
  payload[key]=type==='number'||type==='recordNumber'?Number(value):value;
 }
 if(kind==='REPLACEMENT'&&!payload.originalOrderId&&!payload.originalDeliveryId)throw Error('Find and select exactly one original order or delivery');
 return {kind,payload,sourceRef:$('operation-source-ref').value.trim(),sourceText:$('operation-source-text').value,reason:$('operation-reason').value.trim(),reviewer:$('operation-reviewer').value.trim()};
}
function newRequestKey(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return 'prepare-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
async function previewCurrentOperation(){
 if(operationBusy||operationUnknown||operationApplied||!$('operation-form').reportValidity())return;
 try{
  const input=readOperation(),revision=operationRevision;operationBusy=true;updateOperationButtons();operationStatus('Checking this change…');
  const result=await api('/api/preparation/operations/preview',input);
  if(revision!==operationRevision){operationStatus('Entry changed while checking. Preview again.');return;}
  operationPreview={input,fingerprint:JSON.stringify(input),token:result.token};operationRequestKey=newRequestKey();operationDirty=true;
  const box=$('operation-preview');box.replaceChildren(el('h3','Review the proposed change'),el('pre',typeof result.summary==='string'?result.summary:JSON.stringify(result.summary,null,2)));
  const details=el('details');details.append(el('summary','Compare the records before and after this change'),el('h4','Before'),el('pre',JSON.stringify(result.before,null,2)),el('h4','After'),el('pre',JSON.stringify(result.after,null,2)));box.append(details);box.hidden=false;operationStatus('Preview ready. Check the source, identity, dates and charge decision, then confirm.');
 }catch(e){operationPreview=null;operationStatus(e.message,true);}finally{operationBusy=false;updateOperationButtons();}
}
async function confirmCurrentOperation(){
 if(operationBusy||!operationPreview||operationApplied)return;
 if(JSON.stringify(readOperation())!==operationPreview.fingerprint){invalidateOperation();return;}
 const request={...operationPreview.input,token:operationPreview.token,requestKey:operationRequestKey};operationBusy=true;updateOperationButtons();
 let result;
 try{result=await api('/api/preparation/operations/apply',request);}
 catch(e){
  if(e.status&&e.status<500){operationPreview=null;operationRequestKey=null;operationUnknown=false;$('operation-preview').hidden=true;operationStatus(e.message+' Check the existing change history or correct the entry, then preview again.',true);}
  else{operationUnknown=true;operationStatus('Confirmation outcome is unknown. Retry this same confirmation to check whether it was saved. The same request reference will be reused. '+e.message,true);}
  operationBusy=false;updateOperationButtons();return;
 }
 operationBusy=false;operationUnknown=false;operationDirty=false;operationApplied=true;operationNeedsReload=true;operationPreview=null;operationRequestKey=null;updateOperationButtons();
 operationStatus((result.alreadyApplied?'This change was already saved':'Change saved')+' · operation #'+result.operationId+' · target '+result.targetId+'. Clear the entry to start another change.');
 try{await load();await loadOperationHistory();}catch(e){notice('Change was saved. Reload the draft before finalizing: '+e.message,true);}
}
function clearOperation(){
 if(operationBusy)return;const uncertain=operationUnknown;
 operationDirty=false;operationUnknown=false;operationApplied=false;operationPreview=null;operationRequestKey=null;operationRevision++;
 $('operation-kind').value='';for(const id of ['operation-source-ref','operation-source-text','operation-reason','operation-reviewer'])$(id).value='';renderOperationFields();$('operation-preview').hidden=true;
 operationStatus(uncertain?'Local entry cleared. This does not undo a possibly saved change. Check change history before creating another entry.':'Entry cleared. Saved changes have not been undone.');updateOperationButtons();
}
$('operation-form').onsubmit=event=>{event.preventDefault();previewCurrentOperation();};
$('operation-form').addEventListener('input',()=>{if(!operationBusy&&!operationUnknown&&!operationApplied)invalidateOperation();});
$('operation-form').addEventListener('change',event=>{
 if(operationBusy||operationUnknown||operationApplied)return;
 if(event.target.id==='operation-kind')renderOperationFields();
 if(event.target.id==='operation-chargeMode'){
  const amount=$('operation-amount');if(amount){amount.readOnly=event.target.value==='NO_CHARGE';if(amount.readOnly)amount.value='0';else if(amount.value==='0')amount.value='';}
 }invalidateOperation();
});
$('operation-confirm').onclick=()=>run(confirmCurrentOperation);$('operation-clear').onclick=clearOperation;
function lookupCompatible(type,kind){return kind==='NEW_ORDER'&&type!=='hold'||kind==='REPLACEMENT'&&['order','delivery'].includes(type)||kind==='CANCEL_ORDER'&&type==='order'||kind==='DATE_HOLD'&&type==='subscription'||kind==='REVOKE_HOLD'&&type==='hold';}
function selectLookupRecord(type,row){
 if(operationBusy||operationUnknown||operationApplied){operationStatus('Finish, retry or clear the current entry before choosing another record.',true);return;}
 const kind=$('operation-kind').value;if(!lookupCompatible(type,kind)){operationStatus('Choose the matching change type before selecting this record.',true);return;}
 const set=(key,value)=>{const input=$('operation-'+key);if(input)input.value=value==null?'':String(value);};
 if(kind==='NEW_ORDER'){set('customerName',row.customerName);set('phone',row.phone);set('address',row.address);set('zone',row.zone);}
 else if(kind==='REPLACEMENT'){set('originalOrderId',type==='order'?row.recordId:'');set('originalDeliveryId',type==='delivery'?row.recordId:'');}
 else set(kind==='CANCEL_ORDER'?'orderId':kind==='DATE_HOLD'?'subscriptionId':'holdId',row.recordId);
 invalidateOperation();operationStatus('Selected '+type+' #'+row.recordId+'. Verify the displayed identity and source before previewing.');$('operation-section').scrollIntoView({block:'start',behavior:'smooth'});
}
$('lookup-type').onchange=()=>{const type=$('lookup-type').value;$('lookup-date-label').hidden=type==='subscription';if(type==='subscription')$('lookup-date').value='';};
$('lookup-form').onsubmit=event=>{event.preventDefault();run(async()=>{
 const type=$('lookup-type').value,query=new URLSearchParams({type});query.set($('lookup-field').value,$('lookup-value').value.trim());if($('lookup-date').value)query.set('date',$('lookup-date').value);
 $('lookup-status').textContent='Finding exact matches…';$('lookup-results').replaceChildren();
 try{const result=await api('/api/preparation/lookup?'+query.toString());$('lookup-status').textContent=result.matches.length+' exact match(es). '+(result.hasMore?'More than 25 matches; narrow the identifier or date.':'No record is selected automatically.');
  for(const row of result.matches){const box=el('section');box.className='card';box.append(el('h3',row.customerName+' · '+type+' #'+row.recordId),el('pre',JSON.stringify(row,null,2)));const button=el('button','Use this verified record');button.type='button';button.className='secondary';button.onclick=()=>selectLookupRecord(type,row);box.append(button);$('lookup-results').append(box);}
 }catch(e){$('lookup-status').textContent=e.message;}
});};
async function loadOperationHistory(){
 if(!state||!state.enabled){$('operation-history').replaceChildren(el('p','Enable assisted review to use saved changes.'));return;}
 const result=await api('/api/preparation/operations');$('operation-history').replaceChildren();
 for(const item of result.operations){const box=el('section');box.className='card';box.append(el('h3','#'+item.operationId+' · '+(operationLabels[item.kind]||item.kind)+' · '+item.targetId),el('p','Reviewed by '+item.reviewer+' · '+item.createdAt),el('p','Source: '+item.sourceRef),el('p','Reason: '+item.reason));const detail=el('details');detail.append(el('summary','Source and saved changes'),el('pre',item.sourceText),el('h4','Before'),el('pre',JSON.stringify(item.before,null,2)),el('h4','After'),el('pre',JSON.stringify(item.after,null,2)));box.append(detail);$('operation-history').append(box);}
 if(!result.operations.length)$('operation-history').append(el('p','No confirmed changes yet.'));
}
$('operation-history-refresh').onclick=()=>run(loadOperationHistory);renderOperationFields();
async function load(){state=await api('/api/preparation?date='+$('date').value);today=state.today;customers=state.customers;operationNeedsReload=false;
 $('mode').textContent=state.enabled?'Assisted review is on: incoming updates wait for confirmation.':'Assisted review is off. Enable it to stop automatic application of incoming updates and automatic sheet sending.';
 $('enable').hidden=state.enabled;$('summary').textContent=state.rows.length+' deliveries · '+state.pending+' decisions pending · '+state.legacyReviews+' earlier review items';
 $('sheet-issues').replaceChildren();
 if (state.blockers?.length) {
   $('sheet-issues').append(el('strong','Correct these issues before finalizing'));
   for (const issue of state.blockers) $('sheet-issues').append(el('p',issue));
 }
 $('legacy-reviews').hidden=!state.legacyReviews;
 $('freshness').textContent=state.unprocessed+' new messages awaiting intake. Latest stored message: '+(state.lastMessage||'none')+'. Latest feedback date: '+(state.freshness?.deliveryLog?.latestDate||'unknown')+'. '+(state.freshness?.warnings||[]).join(' ');
 updateOperationButtons();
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
$('finalize').onclick=()=>run(async()=>{if(operationDirty||operationBusy||operationNeedsReload)throw Error('Confirm or clear the unsaved entry and reload the draft before finalizing.');const result=await api('/api/preparation/finalize',{date:state.date,token:state.token});await load();notice('Final version saved. Download it below.');});
run(async()=>{const initial=await api('/api/preparation');$('date').value=initial.date;await load();await loadOperationHistory();});
</script></body></html>`;
