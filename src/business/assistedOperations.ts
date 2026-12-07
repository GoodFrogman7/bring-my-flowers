import { createHash } from 'crypto';
import { BusinessDb } from './db';

export type OperationKind = 'NEW_ORDER' | 'REPLACEMENT' | 'CANCEL_ORDER' | 'DATE_HOLD' | 'REVOKE_HOLD';
export interface OperationInput {
  kind: OperationKind;
  payload: unknown;
  sourceRef: string;
  sourceText: string;
  reason: string;
  reviewer: string;
}
export interface ApplyOperationInput extends OperationInput { token: string; requestKey: string }
export interface OperationPreview { token:string;summary:string;before:Record<string,unknown>;after:Record<string,unknown> }
type Row = Record<string,any>;
interface Normalized extends Omit<OperationInput,'payload'> { payload:Row }
interface Prepared { input:Normalized;intent:string;summary:string;before:Row;after:Row;targetId:string;token:string }
const TABLES=['assisted_operations','assisted_operation_requests','assisted_order_details','assisted_order_cancellations','assisted_date_holds'] as const;

function hasTable(db:BusinessDb,name:string):boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}
function requireSchema(db:BusinessDb):void {
  if(TABLES.some(t=>!hasTable(db,t)))throw new Error('Assisted operation tables are not initialized. Open the reviewed workspace copy with the current schema first.');
}
function canonical(value:unknown):string {
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  const obj=value as Record<string,unknown>;
  return '{'+Object.keys(obj).sort().map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}';
}
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
function bounded(value:unknown,label:string,min:number,max:number,multiline=false,preserve=false):string {
  if(typeof value!=='string'||value.trim().length<min||value.length>max||/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value)||(!multiline&&/[\r\n]/.test(value))) {
    throw new Error(`${label} must contain ${min}–${max} characters${multiline?'':' on one line'}`);
  }
  return preserve?value:value.trim();
}
function positiveId(value:unknown,label:string):number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<=0)throw new Error(`${label} must be an exact positive integer ID`);
  return value;
}
function date(value:unknown,label:string):string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.slice(0,4)==='0000')throw new Error(`${label} must be YYYY-MM-DD`);
  const parsed=new Date(value+'T00:00:00Z');
  if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)throw new Error(`${label} is not a valid calendar date`);
  return value;
}
function shape(value:unknown,allowed:string[],required=allowed):Row {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Operation payload must be an object');
  const payload=value as Row;
  if(Object.keys(payload).some(k=>!allowed.includes(k)))throw new Error('Operation payload contains unsupported fields');
  if(required.some(k=>payload[k]===undefined))throw new Error('Operation payload is missing required fields');
  return payload;
}
function price(payload:Row):{amount:number;chargeMode:'CHARGE'|'NO_CHARGE'} {
  if(payload.chargeMode!=='CHARGE'&&payload.chargeMode!=='NO_CHARGE')throw new Error('Choose CHARGE or NO_CHARGE explicitly');
  const cents=typeof payload.amount==='number'?Math.round(payload.amount*100):NaN;
  if(!Number.isFinite(payload.amount)||!Number.isSafeInteger(cents)||cents<0||Math.abs(payload.amount*100-cents)>0.000001)throw new Error('Amount must be a nonnegative number with at most two decimal places');
  if(payload.chargeMode==='NO_CHARGE'&&cents!==0)throw new Error('NO_CHARGE requires an explicit amount of 0');
  if(payload.chargeMode==='CHARGE'&&cents<=0)throw new Error('CHARGE requires a positive amount');
  return {amount:cents/100,chargeMode:payload.chargeMode};
}
function normalize(input:OperationInput,today:string):Normalized {
  date(today,'Business today');
  const sourceRef=bounded(input.sourceRef,'Source reference',3,500).normalize('NFKC').replace(/\s+/g,' ');
  const sourceText=bounded(input.sourceText,'Source text',1,16000,true,true);
  const reason=bounded(input.reason,'Review reason',3,2000,true);
  const reviewer=bounded(input.reviewer,'Reviewer',2,120);
  let payload:Row;
  switch(input.kind) {
    case 'NEW_ORDER': {
      const p=shape(input.payload,['customerName','phone','address','zone','bookingDate','deliveryDate','timeSlot','amount','description','chargeMode']);
      const phone=bounded(p.phone,'Phone',8,40).replace(/[ +().-]/g,'');
      if(!/^\d{8,15}$/.test(phone))throw new Error('Phone must be one explicit 8–15 digit contact number');
      payload={customerName:bounded(p.customerName,'Customer name',1,200),phone,address:bounded(p.address,'Address',3,2000,true),
        zone:bounded(p.zone,'Zone',1,200),bookingDate:date(p.bookingDate,'Booking date'),deliveryDate:date(p.deliveryDate,'Delivery date'),
        timeSlot:bounded(p.timeSlot,'Time slot',1,200),description:bounded(p.description,'Description',1,4000,true),...price(p)};
      if(payload.deliveryDate<payload.bookingDate)throw new Error('Delivery date cannot precede booking');
      break;
    }
    case 'REPLACEMENT': {
      const fields=['originalOrderId','originalDeliveryId','deliveryDate','timeSlot','description','pickupInstructions','chargeMode','amount'];
      const p=shape(input.payload,fields,fields.filter(k=>!k.startsWith('original')));
      const order=p.originalOrderId!==undefined&&p.originalOrderId!==null&&p.originalOrderId!=='';
      const delivery=p.originalDeliveryId!==undefined&&p.originalDeliveryId!==null&&p.originalDeliveryId!=='';
      if(order===delivery)throw new Error('Replacement requires exactly one originalOrderId or originalDeliveryId');
      payload={...(order?{originalOrderId:bounded(p.originalOrderId,'Original order ID',1,200)}:{originalDeliveryId:positiveId(p.originalDeliveryId,'Original delivery ID')}),
        deliveryDate:date(p.deliveryDate,'Replacement delivery date'),timeSlot:bounded(p.timeSlot,'Time slot',1,200),
        description:bounded(p.description,'Replacement description',1,4000,true),pickupInstructions:bounded(p.pickupInstructions,'Pickup instructions (or No pickup needed)',1,2000,true),...price(p)};
      break;
    }
    case 'CANCEL_ORDER': {const p=shape(input.payload,['orderId']);payload={orderId:bounded(p.orderId,'Order ID',1,200)};break;}
    case 'DATE_HOLD': {
      const p=shape(input.payload,['subscriptionId','startDate','endDate']);
      payload={subscriptionId:positiveId(p.subscriptionId,'Subscription ID'),startDate:date(p.startDate,'Hold start date'),endDate:date(p.endDate,'Hold end date')};
      if(payload.endDate<payload.startDate)throw new Error('Hold must end on or after its start date');
      break;
    }
    case 'REVOKE_HOLD': {const p=shape(input.payload,['holdId']);payload={holdId:positiveId(p.holdId,'Hold ID')};break;}
    default: throw new Error('Unsupported assisted operation kind');
  }
  return {kind:input.kind,payload,sourceRef,sourceText,reason,reviewer};
}
const intentOf=(input:Normalized)=>digest({kind:input.kind,payload:input.payload,sourceRef:input.sourceRef,sourceText:input.sourceText});
function orderState(db:BusinessDb,id:string):Row {
  const order=db.prepare('SELECT * FROM one_time_orders WHERE id=?').get(id) as Row|undefined;
  if(!order)throw new Error('Exact original one-time order ID was not found');
  return {order,deliveries:db.prepare('SELECT * FROM deliveries WHERE one_time_order_id=? ORDER BY id').all(id),
    deliveryLog:db.prepare('SELECT * FROM delivery_log WHERE customer_id=? ORDER BY id').all(id),
    reviewedDetails:db.prepare('SELECT * FROM assisted_order_details WHERE order_id=?').get(id)??null,
    cancellation:db.prepare('SELECT * FROM assisted_order_cancellations WHERE order_id=?').get(id)??null};
}
function subscriptionState(db:BusinessDb,id:number,start:string,end:string):Row {
  const subscription=db.prepare('SELECT * FROM subscriptions WHERE id=?').get(id) as Row|undefined;
  if(!subscription)throw new Error('Exact subscription ID was not found');
  const customer=db.prepare('SELECT * FROM customers WHERE id=?').get(subscription.customer_id) as Row|undefined;
  if(!customer)throw new Error('The subscription customer record is missing');
  return {subscription,customer,
    deliveries:db.prepare(`SELECT d.* FROM deliveries d JOIN cycles c ON c.id=d.cycle_id
      WHERE c.subscription_id=? AND COALESCE(NULLIF(d.changed_date,''),d.planned_date) BETWEEN ? AND ? ORDER BY d.id`).all(id,start,end),
    holds:db.prepare('SELECT * FROM assisted_date_holds WHERE subscription_id=? ORDER BY id').all(id)};
}
function recipient(row:Row,subscription=false):Row {
  const values={customerName:subscription?row.name:row.customer_name,phone:subscription?row.phones:row.phone,address:row.address,zone:row.zone};
  if(Object.values(values).some(v=>typeof v!=='string'||!v.trim()))throw new Error('Original recipient/contact/address/zone is incomplete; correct the source record before creating a replacement');
  return values;
}
function originalForReplacement(db:BusinessDb,payload:Row):{before:Row;recipient:Row} {
  if(payload.originalOrderId) {
    const before=orderState(db,payload.originalOrderId);
    if(before.cancellation)throw new Error('Cannot replace an already-cancelled original dispatch');
    return {before,recipient:recipient(before.order)};
  }
  const delivery=db.prepare('SELECT * FROM deliveries WHERE id=?').get(payload.originalDeliveryId) as Row|undefined;
  if(!delivery)throw new Error('Exact original delivery ID was not found');
  if(!!delivery.cycle_id===!!delivery.one_time_order_id)throw new Error('Original delivery has ambiguous or missing order/subscription linkage');
  if(delivery.one_time_order_id) {
    const state=orderState(db,delivery.one_time_order_id);
    if(state.cancellation)throw new Error('Cannot replace an already-cancelled original dispatch');
    return {before:{delivery,...state},recipient:recipient(state.order)};
  }
  const cycle=db.prepare('SELECT * FROM cycles WHERE id=?').get(delivery.cycle_id) as Row|undefined;
  if(!cycle)throw new Error('Original delivery cycle is missing');
  const when=delivery.changed_date||delivery.planned_date;
  const state=subscriptionState(db,cycle.subscription_id,when,when);
  if(state.subscription.status==='CLOSED')throw new Error('Closed subscriptions cannot receive a reviewed replacement');
  return {before:{delivery,cycle,...state},recipient:recipient(state.customer,true)};
}
/** A one-time delivery ID and its order ID identify the same replacement origin. */
function existingReplacements(db:BusinessDb,original:Row):Row[] {
  const orderId=original.order?.id as string|undefined;
  const deliveryId=original.delivery?.id as number|undefined;
  return db.prepare(`SELECT o.*,r.operation_id,r.charge_mode,r.amount_paise,r.original_order_id,r.original_delivery_id,
      r.pickup_instructions,a.source_ref,x.operation_id AS cancellation_operation_id
    FROM assisted_order_details r JOIN one_time_orders o ON o.id=r.order_id
    JOIN assisted_operations a ON a.id=r.operation_id
    LEFT JOIN deliveries origin ON origin.id=r.original_delivery_id
    LEFT JOIN assisted_order_cancellations x ON x.order_id=o.id
    WHERE ${orderId ? '(r.original_order_id=? OR origin.one_time_order_id=?)' : 'r.original_delivery_id=?'}
    ORDER BY r.operation_id`).all(...(orderId?[orderId,orderId]:[deliveryId])) as Row[];
}
const productKey=(description:string)=>description.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function hasOutcomeDetails(row:Row):boolean {
  return ['flowers','consumables','delivered_by','feedback'].some(k=>String(row[k]??'').trim()!=='')||Number(row.cash_collected??0)!==0;
}
function prepare(db:BusinessDb,input:Normalized,today:string):Prepared {
  const p=input.payload;const intent=intentOf(input);
  let before:Row,after:Row,targetId='',summary='';
  switch(input.kind) {
    case 'NEW_ORDER':
    case 'REPLACEMENT': {
      if(p.deliveryDate<today)throw new Error('Delivery date must be today or later');
      if(input.kind==='NEW_ORDER'&&p.bookingDate>today)throw new Error('Booking date cannot be later than business today');
      targetId=(input.kind==='NEW_ORDER'?'RV-':'RP-')+digest({kind:input.kind,sourceRef:input.sourceRef}).slice(0,24).toUpperCase();
      const collision=db.prepare('SELECT * FROM one_time_orders WHERE id=?').get(targetId);
      if(collision)throw new Error('The reserved reviewed order ID already exists; resolve the source/order identity before proceeding');
      let customer:Row;
      if(input.kind==='REPLACEMENT') {
        const original=originalForReplacement(db,p);
        const candidates=existingReplacements(db,original.before);
        before={...original.before,existingReplacements:candidates};customer=original.recipient;
        const duplicate=candidates.find(candidate=>candidate.cancellation_operation_id===null
          &&candidate.delivery_date===p.deliveryDate&&productKey(candidate.description)===productKey(p.description)
          &&candidate.charge_mode===p.chargeMode&&candidate.amount_paise===Math.round(p.amount*100));
        if(duplicate)throw new Error(`Replacement ${duplicate.id} already schedules the same original, date, product and charge. A reminder, changed pickup instruction or changed time slot must not create another dispatch. Review or cancel the existing replacement before recreating it.`);
      }
      else {before={existingOrder:null};customer={customerName:p.customerName,phone:p.phone,address:p.address,zone:p.zone};}
      const order={id:targetId,...customer,bookingDate:input.kind==='NEW_ORDER'?p.bookingDate:today,deliveryDate:p.deliveryDate,
        timeSlot:p.timeSlot,amount:p.amount,description:p.description,paymentStatus:p.chargeMode==='NO_CHARGE'?'COMPLIMENTARY':'PENDING'};
      after={order,chargeMode:p.chargeMode,pickupInstructions:p.pickupInstructions??'',deliveryStatus:'PLANNED',
        originalUnchanged:input.kind==='REPLACEMENT',warning:'This schedules a dispatch. It does not confirm payment or delivery.'};
      summary=`${input.kind==='REPLACEMENT'?'Create replacement':'Create order'} ${targetId} for ${customer.customerName} on ${p.deliveryDate}, ${p.timeSlot}; ${p.chargeMode==='NO_CHARGE'?'explicitly no charge':`charge INR ${p.amount.toFixed(2)}, payment pending`}.${input.kind==='REPLACEMENT'?` The original record and dispatch remain unchanged. ${before.existingReplacements.length} linked replacement(s) are listed for review, including cancelled ones.`:''}`;
      break;
    }
    case 'CANCEL_ORDER': {
      before=orderState(db,p.orderId);targetId=p.orderId;
      if(before.cancellation)throw new Error('Order dispatch is already cancelled');
      if((before.deliveries as Row[]).some(d=>d.status==='DELIVERED'))throw new Error('A completed delivery cannot be cancelled through this operation');
      if((before.deliveries as Row[]).some(d=>d.status==='RETURNED'||hasOutcomeDetails(d))||(before.deliveryLog as Row[]).some(hasOutcomeDetails)) {
        throw new Error('Recorded delivery outcome details require separate review before cancellation; they are not independently verified completion');
      }
      const deliveryDate=date(before.order.delivery_date||before.order.date,'Original order delivery date');
      if(deliveryDate<today)throw new Error('Past dispatch dates cannot be cancelled through this operation');
      after={orderId:targetId,deliveryDate,dispatchCancelled:true,paymentStatus:before.order.payment_status,paymentUnchanged:true,
        warning:'No refund or payment adjustment is made. Any financial disposition requires separate review; linked replacements remain independent.'};
      summary=`Cancel dispatch of ${targetId} (${before.order.customer_name}) on ${deliveryDate}. Payment remains ${before.order.payment_status}; no refund is recorded. Linked replacements remain unchanged.`;
      break;
    }
    case 'DATE_HOLD': {
      if(p.startDate<today)throw new Error('Hold must start today or later');
      before=subscriptionState(db,p.subscriptionId,p.startDate,p.endDate);
      if(before.subscription.status==='CLOSED')throw new Error('Closed subscriptions cannot receive a dated hold');
      const planned=(before.deliveries as Row[]).filter(d=>d.status==='PLANNED').map(d=>d.id);
      after={hold:{subscriptionId:p.subscriptionId,startDate:p.startDate,endDate:p.endDate,active:true},suppressedPlannedDeliveryIds:planned,
        preservedDeliveredIds:(before.deliveries as Row[]).filter(d=>d.status==='DELIVERED').map(d=>d.id),globalStatusUnchanged:true};
      summary=`Hold only planned deliveries for ${before.customer.name}, subscription ${p.subscriptionId}, from ${p.startDate} through ${p.endDate} inclusive (${planned.length} currently planned). Delivered rows, subscription status, cycle dates and payments remain unchanged.`;
      break;
    }
    case 'REVOKE_HOLD': {
      const hold=db.prepare('SELECT * FROM assisted_date_holds WHERE id=?').get(p.holdId) as Row|undefined;
      if(!hold)throw new Error('Exact dated hold ID was not found');
      if(hold.revoked_by_operation_id!==null)throw new Error('Dated hold is already revoked');
      if(hold.end_date<today)throw new Error('An expired dated hold cannot be revoked');
      before={...subscriptionState(db,hold.subscription_id,hold.start_date,hold.end_date),hold};targetId=String(hold.id);
      after={hold:{id:hold.id,subscriptionId:hold.subscription_id,startDate:hold.start_date,endDate:hold.end_date,active:false,revocationDate:today},
        warning:'Earlier held dates remain suppressed. Other active holds and the existing subscription status still apply. No delivered row, cycle or payment is changed.'};
      summary=`Revoke dated hold ${hold.id} for ${before.customer.name} from ${today} onward. Dates before ${today} remain held; other holds and global subscription status still apply.`;
      break;
    }
  }
  return {input,intent,before,after,targetId,summary,token:digest({input,today,before,after,targetId})};
}
function existingSource(db:BusinessDb,input:Normalized):Row|undefined {
  return db.prepare('SELECT * FROM assisted_operations WHERE source_ref=? AND kind=?').get(input.sourceRef,input.kind) as Row|undefined;
}
function requireSameIntent(existing:Row,intent:string):void {
  if(existing.intent_fingerprint!==intent)throw new Error('This source item or request key was already used for a different operation payload. Review the original audit; separate source items need explicit distinct references.');
}

export function previewOperation(db:BusinessDb,input:OperationInput,today:string):OperationPreview {
  requireSchema(db);const normalized=normalize(input,today);const existing=existingSource(db,normalized);
  if(existing) {
    requireSameIntent(existing,intentOf(normalized));
    return {token:existing.preview_token,summary:`Already applied as operation ${existing.id}; retry will not create another action.`,before:JSON.parse(existing.before_json),after:JSON.parse(existing.after_json)};
  }
  const prepared=prepare(db,normalized,today);
  return {token:prepared.token,summary:prepared.summary,before:prepared.before,after:prepared.after};
}

export function applyOperation(db:BusinessDb,input:ApplyOperationInput,today:string):{operationId:number;targetId:string;alreadyApplied:boolean} {
  requireSchema(db);const normalized=normalize(input,today),intent=intentOf(normalized);
  const requestKey=bounded(input.requestKey,'Request key',8,160);
  if(typeof input.token!=='string'||!/^[a-f0-9]{64}$/.test(input.token))throw new Error('A valid preview token is required');
  return db.transaction(()=>{
    const requested=db.prepare(`SELECT o.* FROM assisted_operation_requests r JOIN assisted_operations o ON o.id=r.operation_id WHERE r.request_key=?`).get(requestKey) as Row|undefined;
    if(requested) {requireSameIntent(requested,intent);return {operationId:requested.id,targetId:requested.target_id,alreadyApplied:true};}
    const existing=existingSource(db,normalized),now=new Date().toISOString();
    if(existing) {
      requireSameIntent(existing,intent);
      if(existing.preview_token!==input.token)throw new Error('Preview changed; refresh and review the existing operation before retrying');
      db.prepare('INSERT INTO assisted_operation_requests(request_key,operation_id,intent_fingerprint,created_at) VALUES(?,?,?,?)').run(requestKey,existing.id,intent,now);
      return {operationId:existing.id,targetId:existing.target_id,alreadyApplied:true};
    }
    const prepared=prepare(db,normalized,today);
    if(prepared.token!==input.token)throw new Error('The operation or its source records changed. Preview and review it again before applying.');
    const operationId=Number(db.prepare(`INSERT INTO assisted_operations
      (kind,source_ref,source_text,reason,reviewer,payload_json,intent_fingerprint,preview_token,request_key,target_id,before_json,after_json,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(normalized.kind,normalized.sourceRef,normalized.sourceText,normalized.reason,normalized.reviewer,
        canonical(normalized.payload),intent,input.token,requestKey,prepared.targetId,canonical(prepared.before),canonical(prepared.after),now).lastInsertRowid);
    const p=normalized.payload;
    if(normalized.kind==='NEW_ORDER'||normalized.kind==='REPLACEMENT') {
      const o=prepared.after.order;
      db.prepare(`INSERT INTO one_time_orders(id,customer_name,phone,address,zone,date,delivery_date,time_slot,amount,description,payment_status,remarks)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(o.id,o.customerName,o.phone,o.address,o.zone,o.bookingDate,o.deliveryDate,o.timeSlot,o.amount,o.description,o.paymentStatus,`Reviewed ${normalized.kind}; operation ${operationId}`);
      const deliveryId=Number(db.prepare("INSERT INTO deliveries(one_time_order_id,seq,planned_date,status) VALUES(?,1,?,'PLANNED')").run(o.id,o.deliveryDate).lastInsertRowid);
      db.prepare(`INSERT INTO assisted_order_details(order_id,operation_id,charge_mode,amount_paise,original_order_id,original_delivery_id,pickup_instructions)
        VALUES(?,?,?,?,?,?,?)`).run(o.id,operationId,p.chargeMode,Math.round(p.amount*100),p.originalOrderId??null,p.originalDeliveryId??null,p.pickupInstructions??'');
      prepared.after.deliveryId=deliveryId;
    } else if(normalized.kind==='CANCEL_ORDER') {
      db.prepare('INSERT INTO assisted_order_cancellations(order_id,operation_id,cancelled_at) VALUES(?,?,?)').run(p.orderId,operationId,now);
    } else if(normalized.kind==='DATE_HOLD') {
      const holdId=Number(db.prepare('INSERT INTO assisted_date_holds(subscription_id,start_date,end_date,operation_id) VALUES(?,?,?,?)')
        .run(p.subscriptionId,p.startDate,p.endDate,operationId).lastInsertRowid);
      prepared.targetId=String(holdId);prepared.after.hold.id=holdId;
    } else {
      const changed=db.prepare('UPDATE assisted_date_holds SET revoked_by_operation_id=?,revoked_effective_date=? WHERE id=? AND revoked_by_operation_id IS NULL').run(operationId,today,p.holdId);
      if(changed.changes!==1)throw new Error('The dated hold changed before revocation');
      prepared.after.hold.revokedByOperationId=operationId;
    }
    db.prepare('UPDATE assisted_operations SET target_id=?,after_json=? WHERE id=?').run(prepared.targetId,canonical(prepared.after),operationId);
    db.prepare('INSERT INTO assisted_operation_requests(request_key,operation_id,intent_fingerprint,created_at) VALUES(?,?,?,?)').run(requestKey,operationId,intent,now);
    return {operationId,targetId:prepared.targetId,alreadyApplied:false};
  }).immediate();
}

/** All operation state, including future holds and no-op audits, for final-sheet fingerprints. */
export function operationSnapshot(db:BusinessDb) {
  const rows=(table:string,order:string):Row[]=>hasTable(db,table)?db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all() as Row[]:[];
  return {operations:rows('assisted_operations','id'),orderDetails:rows('assisted_order_details','order_id'),
    cancellations:rows('assisted_order_cancellations','order_id'),holds:rows('assisted_date_holds','id')};
}
export function listOperations(db:BusinessDb,forDate?:string) {
  if(forDate)date(forDate,'Audit date');
  if(!hasTable(db,'assisted_operations'))return [];
  const all=(db.prepare('SELECT * FROM assisted_operations ORDER BY id DESC').all() as Row[]).map(row=>({
    operationId:row.id as number,kind:row.kind as OperationKind,sourceRef:row.source_ref as string,sourceText:row.source_text as string,
    reason:row.reason as string,reviewer:row.reviewer as string,payload:JSON.parse(row.payload_json),
    before:JSON.parse(row.before_json),after:JSON.parse(row.after_json),targetId:row.target_id as string,createdAt:row.created_at as string}));
  return all.filter(row=>{
    if(!forDate)return true;
    if(row.after.hold)return row.after.hold.startDate<=forDate&&forDate<=row.after.hold.endDate;
    return (row.after.order?.deliveryDate??row.after.deliveryDate)===forDate;
  }).slice(0,100);
}
