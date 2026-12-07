import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, BusinessDb } from '../src/business/db';
import { applyOperation, previewOperation, listOperations, operationSnapshot, OperationInput, OperationKind } from '../src/business/assistedOperations';
import { dueRows } from '../src/business/delSheet';

const TODAY='2026-12-07';
let db:BusinessDb;
let serial=0;
beforeEach(()=>{
  db=openDb(':memory:');serial=0;
  db.exec(`INSERT INTO customers(id,name,phones,address,zone) VALUES('C1','Synthetic Customer','9811110000','Synthetic street','A');
    INSERT INTO subscriptions(id,customer_id,status) VALUES(1,'C1','ACTIVE');
    INSERT INTO cycles(id,subscription_id,collect) VALUES(1,1,1250);
    INSERT INTO deliveries(id,cycle_id,planned_date,changed_date,status) VALUES
      (1,1,'2026-12-07','','PLANNED'),(2,1,'2026-12-08','','PLANNED'),
      (3,1,'2026-12-09','','PLANNED'),(4,1,'2026-12-10','','PLANNED'),
      (5,1,'2026-12-08','','DELIVERED'),(6,1,'2026-12-07','2026-12-09','PLANNED');
    INSERT INTO one_time_orders(id,customer_name,phone,address,zone,date,delivery_date,time_slot,amount,description,payment_status)
      VALUES('O1','Synthetic Recipient','9811110001','Synthetic second street','B','2026-12-06','2026-12-08','10 AM',659,'Pink bouquet','PENDING');
    INSERT INTO deliveries(id,one_time_order_id,planned_date,status) VALUES(101,'O1','2026-12-08','PLANNED');`);
});
afterEach(()=>db.close());

const newPayload=()=>({customerName:'New Synthetic Recipient',phone:'+91 9811110002',address:'Synthetic third street',zone:'C',
  bookingDate:TODAY,deliveryDate:TODAY,timeSlot:'11 AM',amount:659,description:'Two pink oriental stems',chargeMode:'CHARGE'});
const replacementPayload=()=>({originalOrderId:'O1',deliveryDate:'2026-12-08',timeSlot:'11 AM',
  description:'Two pink oriental stems',pickupInstructions:'Collect the previous flowers',chargeMode:'NO_CHARGE',amount:0});
function input(kind:OperationKind,payload:unknown,sourceRef=`fixture:source:${++serial}`):OperationInput {
  return {kind,payload,sourceRef,sourceText:'Synthetic source instruction\nwith original wording retained.',reason:'Verified identity, source and delivery details',reviewer:'Fixture reviewer'};
}
function apply(request:OperationInput,today=TODAY,requestKey=`fixture:request:${++serial}`) {
  const preview=previewOperation(db,request,today);
  return applyOperation(db,{...request,token:preview.token,requestKey},today);
}
function subscriptionRows(day:string) {return dueRows(db,day).filter(row=>row.id==='C1');}
function counts() {
  return Object.fromEntries(['assisted_operations','assisted_operation_requests','assisted_order_details','assisted_order_cancellations','assisted_date_holds','one_time_orders','deliveries']
    .map(table=>[table,(db.prepare(`SELECT count(*) n FROM ${table}`).get() as {n:number}).n]));
}

describe('reviewed operation validation and atomic application',()=>{
  it('previews without writes and includes explicitly reviewed same-day orders with pending collection',()=>{
    const request=input('NEW_ORDER',newPayload());const before=counts();
    const preview=previewOperation(db,request,TODAY);
    expect(counts()).toEqual(before);
    expect(preview.after).toMatchObject({deliveryStatus:'PLANNED',order:{phone:'919811110002',paymentStatus:'PENDING',amount:659}});
    const result=applyOperation(db,{...request,token:preview.token,requestKey:'request:reviewed:1'},TODAY);
    const row=dueRows(db,TODAY).find(row=>row.id===result.targetId)!;
    expect([row.pack,row.collect,row.name]).toEqual([659,659,'New Synthetic Recipient']);
    expect(db.prepare('SELECT status FROM deliveries WHERE one_time_order_id=?').get(result.targetId)).toEqual({status:'PLANNED'});
    expect(listOperations(db,TODAY)[0]).toMatchObject({sourceText:request.sourceText,sourceRef:request.sourceRef,reviewer:request.reviewer,
      targetId:result.targetId,after:{deliveryStatus:'PLANNED'}});
    expect(db.prepare('SELECT count(*) n FROM delivery_log').get()).toEqual({n:0});
  });

  it('records explicit no-charge separately from payment received',()=>{
    const result=apply(input('NEW_ORDER',{...newPayload(),chargeMode:'NO_CHARGE',amount:0}));
    expect(db.prepare('SELECT amount,payment_status FROM one_time_orders WHERE id=?').get(result.targetId)).toEqual({amount:0,payment_status:'COMPLIMENTARY'});
    expect(db.prepare('SELECT charge_mode,amount_paise FROM assisted_order_details WHERE order_id=?').get(result.targetId)).toEqual({charge_mode:'NO_CHARGE',amount_paise:0});
    expect(dueRows(db,TODAY).find(row=>row.id===result.targetId)?.collect).toBe('');
  });

  it.each([
    ['invalid calendar',{deliveryDate:'2026-02-30'}],['past delivery',{deliveryDate:'2026-12-06',bookingDate:'2026-12-05'}],
    ['future booking',{bookingDate:'2026-12-08',deliveryDate:'2026-12-09'}],['delivery before booking',{bookingDate:TODAY,deliveryDate:'2026-12-06'}],
    ['NaN amount',{amount:NaN}],['fractional paise',{amount:1.001}],['negative amount',{amount:-1}],['numeric string',{amount:'659'}],
    ['implicit free order',{amount:0}],['contradictory no charge',{chargeMode:'NO_CHARGE',amount:1}],['missing charge mode',{chargeMode:undefined}],
    ['multiple phones',{phone:'9811110002 / 9811110003'}],['unknown field',{paid:true}]
  ])('rejects %s before any write',(_label,patch)=>{
    const before=counts();
    expect(()=>apply(input('NEW_ORDER',{...newPayload(),...patch}))).toThrow();
    expect(counts()).toEqual(before);
  });

  it.each(['sourceRef','sourceText','reason','reviewer'] as const)('requires meaningful %s metadata',key=>{
    const request={...input('NEW_ORDER',newPayload()),[key]:' '};
    expect(()=>previewOperation(db,request,TODAY)).toThrow();
    expect(operationSnapshot(db).operations).toHaveLength(0);
  });

  it('rejects changed source records or changed reviewer decisions after preview',()=>{
    const request=input('REPLACEMENT',replacementPayload());
    const preview=previewOperation(db,request,TODAY);
    db.prepare("UPDATE one_time_orders SET address='Changed synthetic address' WHERE id='O1'").run();
    expect(()=>applyOperation(db,{...request,token:preview.token,requestKey:'stale:source:1'},TODAY)).toThrow(/changed/i);
    const fresh=previewOperation(db,request,TODAY);
    expect(()=>applyOperation(db,{...request,reason:'A different review reason',token:fresh.token,requestKey:'stale:review:1'},TODAY)).toThrow(/changed/i);
    expect(operationSnapshot(db).operations).toHaveLength(0);
  });

  it('rolls back the audit, order and delivery together when a later insert fails',()=>{
    const before=counts();
    db.exec("CREATE TRIGGER synthetic_failure BEFORE INSERT ON assisted_order_details BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
    expect(()=>apply(input('NEW_ORDER',newPayload()))).toThrow(/synthetic failure/);
    expect(counts()).toEqual(before);
  });
});

describe('reviewed operation retry identity',()=>{
  it('deduplicates source items across request keys and preserves request aliases against changed payloads',()=>{
    const request=input('NEW_ORDER',newPayload(),'fixture:message:1:line:2');
    const preview=previewOperation(db,request,TODAY);
    const first=applyOperation(db,{...request,token:preview.token,requestKey:'request:first:1'},TODAY);
    expect(applyOperation(db,{...request,token:preview.token,requestKey:'request:first:1'},TODAY)).toEqual({...first,alreadyApplied:true});
    expect(applyOperation(db,{...request,token:preview.token,requestKey:'request:alias:1'},TODAY)).toEqual({...first,alreadyApplied:true});
    expect(()=>applyOperation(db,{...request,payload:{...newPayload(),amount:900},token:preview.token,requestKey:'request:alias:1'},TODAY)).toThrow(/already used/i);
    expect(()=>previewOperation(db,{...request,sourceText:'Changed source text'},TODAY)).toThrow(/already used/i);
    expect(operationSnapshot(db).operations).toHaveLength(1);
    expect(counts().assisted_operation_requests).toBe(2);
  });

  it.each(['NEW_ORDER','DATE_HOLD','REPLACEMENT'] as const)('keeps %s retries idempotent after business midnight',kind=>{
    const payload=kind==='NEW_ORDER'?newPayload():kind==='DATE_HOLD'?{subscriptionId:1,startDate:TODAY,endDate:'2026-12-09'}:{...replacementPayload(),deliveryDate:TODAY};
    const request=input(kind,payload);const preview=previewOperation(db,request,TODAY);
    const first=applyOperation(db,{...request,token:preview.token,requestKey:'midnight:first:1'},TODAY);
    const later=previewOperation(db,request,'2026-12-08');
    expect(later.token).toBe(preview.token);
    expect(applyOperation(db,{...request,token:later.token,requestKey:'midnight:new-key:1'},'2026-12-08')).toEqual({...first,alreadyApplied:true});
    expect(operationSnapshot(db).operations).toHaveLength(1);
  });

  it('requires a new preview after business midnight for an unapplied request',()=>{
    const request=input('NEW_ORDER',{...newPayload(),deliveryDate:'2026-12-09'});
    const preview=previewOperation(db,request,TODAY);
    expect(()=>applyOperation(db,{...request,token:preview.token,requestKey:'midnight:stale:1'},'2026-12-08')).toThrow(/changed/i);
  });
});

describe('replacement linkage and duplicates',()=>{
  it('derives verified original details, retains pickup instructions and leaves the original unchanged',()=>{
    const before=db.prepare("SELECT * FROM one_time_orders WHERE id='O1'").get();
    const result=apply(input('REPLACEMENT',replacementPayload()));
    expect(db.prepare('SELECT customer_name,phone,address,zone,payment_status FROM one_time_orders WHERE id=?').get(result.targetId))
      .toEqual({customer_name:'Synthetic Recipient',phone:'9811110001',address:'Synthetic second street',zone:'B',payment_status:'COMPLIMENTARY'});
    expect(db.prepare("SELECT * FROM one_time_orders WHERE id='O1'").get()).toEqual(before);
    expect(dueRows(db,'2026-12-08').find(row=>row.id===result.targetId)?.extraInstruction).toContain('Pickup: Collect the previous flowers');
  });

  it('supports exact subscription delivery linkage and rejects ambiguous or missing linkage',()=>{
    const {originalOrderId:_,...payload}=replacementPayload();
    const result=apply(input('REPLACEMENT',{...payload,originalDeliveryId:1}));
    expect(db.prepare('SELECT customer_name,address FROM one_time_orders WHERE id=?').get(result.targetId))
      .toEqual({customer_name:'Synthetic Customer',address:'Synthetic street'});
    expect(()=>previewOperation(db,input('REPLACEMENT',{...payload,originalDeliveryId:999}),TODAY)).toThrow(/not found/i);
    expect(()=>previewOperation(db,input('REPLACEMENT',{...payload,originalDeliveryId:1,originalOrderId:'O1'}),TODAY)).toThrow(/exactly one/i);
    db.exec("UPDATE deliveries SET one_time_order_id='O1' WHERE id=1");
    expect(()=>previewOperation(db,input('REPLACEMENT',{...payload,originalDeliveryId:1}),TODAY)).toThrow(/ambiguous/i);
  });

  it('requires explicit pickup instructions and complete recipient records',()=>{
    expect(()=>previewOperation(db,input('REPLACEMENT',{...replacementPayload(),pickupInstructions:''}),TODAY)).toThrow(/pickup/i);
    db.exec("UPDATE one_time_orders SET address='' WHERE id='O1'");
    expect(()=>previewOperation(db,input('REPLACEMENT',replacementPayload()),TODAY)).toThrow(/incomplete/i);
  });

  it('rejects repeated replacement reminders across original order/delivery aliases and changed pickup or slot',()=>{
    const first=apply(input('REPLACEMENT',replacementPayload(),'fixture:original-instruction'));
    const {originalOrderId:_,...payload}=replacementPayload();
    expect(()=>previewOperation(db,input('REPLACEMENT',{...payload,originalDeliveryId:101,timeSlot:'12 PM',pickupInstructions:'No pickup needed'},'fixture:quoted-reminder'),TODAY))
      .toThrow(new RegExp(first.targetId));
    expect(operationSnapshot(db).orderDetails).toHaveLength(1);
  });

  it('lists linked candidates and invalidates a preview when another replacement is created',()=>{
    const request=input('REPLACEMENT',replacementPayload(),'fixture:second-review');
    const preview=previewOperation(db,request,TODAY);
    const first=apply(input('REPLACEMENT',{...replacementPayload(),description:'Different replacement product'},'fixture:first-review'));
    expect(()=>applyOperation(db,{...request,token:preview.token,requestKey:'replacement:stale:1'},TODAY)).toThrow(/changed/i);
    const fresh=previewOperation(db,request,TODAY);
    expect(fresh.before.existingReplacements).toMatchObject([{id:first.targetId,cancellation_operation_id:null}]);
    expect(fresh.summary).toContain('1 linked replacement');
  });

  it('permits a reviewed correction after cancelling its earlier replacement while retaining both audit records',()=>{
    const first=apply(input('REPLACEMENT',replacementPayload()));
    apply(input('CANCEL_ORDER',{orderId:first.targetId}));
    const next=input('REPLACEMENT',{...replacementPayload(),timeSlot:'12 PM'});
    const preview=previewOperation(db,next,TODAY);
    expect(preview.before.existingReplacements).toMatchObject([{id:first.targetId,cancellation_operation_id:expect.any(Number)}]);
    const second=applyOperation(db,{...next,token:preview.token,requestKey:'replacement:corrected:1'},TODAY);
    expect(dueRows(db,'2026-12-08').filter(row=>row.id.startsWith('RP-')).map(row=>row.id)).toEqual([second.targetId]);
    expect(operationSnapshot(db).orderDetails).toHaveLength(2);
  });
});

describe('dispatch cancellation preserves finance and history',()=>{
  it.each(['COMPLETED','CANCELLED'] as const)('does not treat financial %s as dispatch proof',paymentStatus=>{
    db.prepare("UPDATE one_time_orders SET payment_status=? WHERE id='O1'").run(paymentStatus);
    expect(dueRows(db,'2026-12-08').some(row=>row.id==='O1')).toBe(true);
    const request=input('CANCEL_ORDER',{orderId:'O1'});
    expect(previewOperation(db,request,TODAY).summary).toContain(`Payment remains ${paymentStatus}`);
    apply(request);
    expect(dueRows(db,'2026-12-08').some(row=>row.id==='O1')).toBe(false);
    expect(db.prepare("SELECT amount,payment_status FROM one_time_orders WHERE id='O1'").get()).toEqual({amount:659,payment_status:paymentStatus});
    expect(db.prepare('SELECT status FROM deliveries WHERE id=101').get()).toEqual({status:'PLANNED'});
    expect(db.prepare('SELECT count(*) n FROM delivery_log').get()).toEqual({n:0});
    expect(()=>previewOperation(db,input('CANCEL_ORDER',{orderId:'O1'}),TODAY)).toThrow(/already cancelled/i);
  });

  it('allows a replacement despite legacy financial cancellation until dispatch is explicitly cancelled',()=>{
    db.exec("UPDATE one_time_orders SET payment_status='CANCELLED' WHERE id='O1'");
    expect(()=>apply(input('REPLACEMENT',replacementPayload()))).not.toThrow();
    apply(input('CANCEL_ORDER',{orderId:'O1'}));
    expect(()=>previewOperation(db,input('REPLACEMENT',{...replacementPayload(),deliveryDate:'2026-12-09'}),TODAY)).toThrow(/cancelled original dispatch/i);
  });

  it.each([
    ["UPDATE deliveries SET status='DELIVERED' WHERE id=101",/completed delivery/i],
    ["UPDATE deliveries SET status='RETURNED' WHERE id=101",/outcome details/i],
    ["UPDATE deliveries SET delivered_by='Synthetic driver' WHERE id=101",/outcome details/i],
    ["INSERT INTO delivery_log(customer_id,date,feedback,source) VALUES('O1','2026-12-08','Review outcome','fixture')",/outcome details/i]
  ])('blocks cancellation when actual outcome state needs review', (sql,pattern)=>{
    db.exec(sql as string);
    expect(()=>previewOperation(db,input('CANCEL_ORDER',{orderId:'O1'}),TODAY)).toThrow(pattern as RegExp);
    expect(operationSnapshot(db).cancellations).toEqual([]);
  });

  it('ignores empty feedback placeholders and leaves an independent replacement scheduled',()=>{
    db.exec("INSERT INTO delivery_log(customer_id,date,source) VALUES('O1','2026-12-08','fixture-empty')");
    const replacement=apply(input('REPLACEMENT',replacementPayload()));
    apply(input('CANCEL_ORDER',{orderId:'O1'}));
    const ids=dueRows(db,'2026-12-08').map(row=>row.id);
    expect(ids).not.toContain('O1');expect(ids).toContain(replacement.targetId);
  });
});

describe('bounded dated holds',()=>{
  it('suppresses only planned deliveries inside the inclusive effective-date interval without rewriting records',()=>{
    const originalDeliveries=db.prepare('SELECT * FROM deliveries ORDER BY id').all();
    const originalSubscription=db.prepare('SELECT * FROM subscriptions').all();
    const originalCycle=db.prepare('SELECT * FROM cycles').all();
    const request=input('DATE_HOLD',{subscriptionId:1,startDate:'2026-12-08',endDate:'2026-12-09'});
    const preview=previewOperation(db,request,TODAY);
    expect(preview.after).toMatchObject({suppressedPlannedDeliveryIds:[2,3,6],preservedDeliveredIds:[5]});
    applyOperation(db,{...request,token:preview.token,requestKey:'hold:inclusive:1'},TODAY);
    expect(subscriptionRows('2026-12-07')).toHaveLength(1);
    expect(subscriptionRows('2026-12-08')).toHaveLength(1);
    expect(subscriptionRows('2026-12-09')).toHaveLength(0);
    expect(subscriptionRows('2026-12-10')).toHaveLength(1);
    db.exec("INSERT INTO deliveries(id,cycle_id,planned_date,status) VALUES(7,1,'2026-12-09','PLANNED')");
    expect(subscriptionRows('2026-12-09')).toHaveLength(0);
    expect(db.prepare('SELECT * FROM deliveries WHERE id<>7 ORDER BY id').all()).toEqual(originalDeliveries);
    expect(db.prepare('SELECT * FROM subscriptions').all()).toEqual(originalSubscription);
    expect(db.prepare('SELECT * FROM cycles').all()).toEqual(originalCycle);
  });

  it('revokes from the chosen business day onward while historical held dates remain suppressed',()=>{
    const hold=apply(input('DATE_HOLD',{subscriptionId:1,startDate:TODAY,endDate:'2026-12-10'}));
    const request=input('REVOKE_HOLD',{holdId:Number(hold.targetId)});
    const preview=previewOperation(db,request,'2026-12-09');
    expect(preview.summary).toContain('from 2026-12-09 onward');
    const result=applyOperation(db,{...request,token:preview.token,requestKey:'hold:revoke:1'},'2026-12-09');
    expect(db.prepare('SELECT revoked_effective_date,revoked_by_operation_id FROM assisted_date_holds WHERE id=?').get(hold.targetId))
      .toEqual({revoked_effective_date:'2026-12-09',revoked_by_operation_id:result.operationId});
    expect(subscriptionRows('2026-12-07')).toHaveLength(0);
    expect(subscriptionRows('2026-12-08')).toHaveLength(1); // completed delivery survives
    expect(subscriptionRows('2026-12-09')).toHaveLength(2);
    expect(subscriptionRows('2026-12-10')).toHaveLength(1);
    expect(()=>previewOperation(db,input('REVOKE_HOLD',{holdId:Number(hold.targetId)}),'2026-12-09')).toThrow(/already revoked/i);
  });

  it('does not release another overlapping hold or global HOLD status',()=>{
    const first=apply(input('DATE_HOLD',{subscriptionId:1,startDate:TODAY,endDate:'2026-12-10'}));
    apply(input('DATE_HOLD',{subscriptionId:1,startDate:'2026-12-09',endDate:'2026-12-09'}));
    apply(input('REVOKE_HOLD',{holdId:Number(first.targetId)}));
    expect(subscriptionRows('2026-12-09')).toHaveLength(0);
    expect(subscriptionRows('2026-12-10')).toHaveLength(1);
    db.exec("UPDATE subscriptions SET status='HOLD' WHERE id=1");
    expect(subscriptionRows('2026-12-10')).toHaveLength(0);
  });

  it('rejects expired revocation, retroactive holds and closed subscriptions',()=>{
    const first=apply(input('DATE_HOLD',{subscriptionId:1,startDate:TODAY,endDate:'2026-12-08'}));
    expect(()=>previewOperation(db,input('REVOKE_HOLD',{holdId:Number(first.targetId)}),'2026-12-09')).toThrow(/expired/i);
    expect(()=>previewOperation(db,input('DATE_HOLD',{subscriptionId:1,startDate:'2026-12-06',endDate:'2026-12-08'}),TODAY)).toThrow(/today or later/i);
    db.exec("UPDATE subscriptions SET status='CLOSED' WHERE id=1");
    expect(()=>previewOperation(db,input('DATE_HOLD',{subscriptionId:1,startDate:TODAY,endDate:'2026-12-08'}),TODAY)).toThrow(/closed/i);
    const {originalOrderId:_,...payload}=replacementPayload();
    expect(()=>previewOperation(db,input('REPLACEMENT',{...payload,originalDeliveryId:1}),TODAY)).toThrow(/closed/i);
  });
});

describe('read-only schema compatibility',()=>{
  it('retains legacy due rows and reads empty operation state when the additive tables are absent',()=>{
    const original=dueRows(db,'2026-12-08');
    db.exec(`DROP TABLE assisted_operation_requests; DROP TABLE assisted_order_details; DROP TABLE assisted_order_cancellations;
      DROP TABLE assisted_date_holds; DROP TABLE assisted_operations;`);
    expect(dueRows(db,'2026-12-08')).toEqual(original);
    expect(operationSnapshot(db)).toEqual({operations:[],orderDetails:[],cancellations:[],holds:[]});
    expect(listOperations(db)).toEqual([]);
    expect(()=>previewOperation(db,input('NEW_ORDER',newPayload()),TODAY)).toThrow(/not initialized/i);
  });
});
