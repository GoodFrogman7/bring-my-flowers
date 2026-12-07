import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { openDb } from '../src/business/db';
import { startDashboard } from '../src/dashboard/dashboard';

const TODAY='2026-12-07';
let db:ReturnType<typeof openDb>,server:Server,base:string;
beforeEach(async()=>{
 db=openDb(':memory:');
 db.exec(`INSERT INTO customers(id,name,phones,address,zone) VALUES ('500','Maya Fixture','9000000500','Sector 1 fixture address','A'),('501','Maya Fixture','9000000501','Sector 2 fixture address','B');
 INSERT INTO subscriptions(id,customer_id,day) VALUES(1,'500','Tuesday'),(2,'501','Tuesday');
 INSERT INTO cycles(id,subscription_id,collect) VALUES(1,1,1000),(2,2,1000);
 INSERT INTO deliveries(id,cycle_id,planned_date) VALUES(1,1,'2026-12-08'),(2,2,'2026-12-08');`);
 server=startDashboard({db,answer:async()=>'',port:0,today:()=>TODAY});
 await new Promise<void>(resolve=>server.on('listening',resolve));base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
});
afterEach(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();});
async function request(path:string,body?:unknown,origin?:string){
 const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {status:response.status,json:await response.json() as any};
}
const route='/api/preparation/operations';
const metadata=(sourceRef='fixture-message:item-1')=>({sourceRef,sourceText:'Synthetic reviewed instruction',reason:'Confirmed exact identity, dates and intent',reviewer:'Fixture Reviewer'});
const newOrder=()=>({kind:'NEW_ORDER',...metadata(),payload:{customerName:'Recipient Fixture',phone:'9000000600',address:'Sector 3 fixture address',zone:'A',bookingDate:TODAY,deliveryDate:'2026-12-08',timeSlot:'Morning',amount:650,description:'Three pink lilies',chargeMode:'CHARGE'}});
async function enable(){expect((await request('/api/preparation/enable',{})).status).toBe(200);}
async function apply(input:unknown,key='fixture-request-1'){
 const preview=await request(route+'/preview',input);expect(preview.status).toBe(200);
 return request(route+'/apply',{...(input as object),token:preview.json.token,requestKey:key});
}
const count=(table:string)=>(db.prepare('SELECT count(*) n FROM '+table).get() as {n:number}).n;

describe('assisted operations dashboard API',()=>{
 it('gates preview/apply/history and retains the existing cross-site protection',async()=>{
  expect((await request(route+'/preview',newOrder())).status).toBe(409);
  expect((await request(route+'/apply',newOrder())).status).toBe(409);
  expect((await request(route)).status).toBe(409);
  await enable();
  expect((await request(route+'/preview',newOrder(),'https://untrusted.invalid')).status).toBe(403);
  expect((await request(route+'/apply',newOrder(),'https://untrusted.invalid')).status).toBe(403);
  expect(count('assisted_operations')).toBe(0);expect(count('one_time_orders')).toBe(0);
 });
 it('previews and returns exact ambiguous lookup matches without writing or selecting a customer',async()=>{
  await enable();db.pragma('query_only=ON');const before=(db.prepare('SELECT total_changes() n').get() as any).n;
  const preview=await request(route+'/preview',newOrder());expect(preview.status).toBe(200);expect(preview.json.token).toMatch(/^[a-f0-9]{64}$/);
  const names=await request('/api/preparation/lookup?type=subscription&customerName=Maya%20Fixture');
  expect(names.status).toBe(200);expect(names.json.matches).toHaveLength(2);expect(names.json.matches.map((r:any)=>r.customerId).sort()).toEqual(['500','501']);
  expect((await request('/api/preparation/lookup?type=subscription&customerName=Maya')).json.matches).toEqual([]);
  expect((await request('/api/preparation/lookup?type=subscription&customerName=%27%20OR%201%3D1--')).json.matches).toEqual([]);
  const deliveries=await request('/api/preparation/lookup?type=delivery&customerId=500&date=2026-12-08');
  expect(deliveries.json.matches).toHaveLength(1);expect(deliveries.json.matches[0]).toMatchObject({recordId:1,customerId:'500',status:'PLANNED'});
  expect((await request('/api/preparation/lookup?type=delivery&id=1extra')).status).toBe(400);
  expect((await request('/api/preparation/lookup?type=subscription&id=1&customerId=500')).status).toBe(400);
  expect((db.prepare('SELECT total_changes() n').get() as any).n).toBe(before);expect(count('assisted_operations')).toBe(0);
 });
 it('requires a valid preview, applies once, and rejects changed retries',async()=>{
  await enable();const input=newOrder();
  expect((await request(route+'/apply',{...input,token:'f'.repeat(64),requestKey:'fixture-request-1'})).status).toBe(409);
  expect(count('one_time_orders')).toBe(0);
  const preview=await request(route+'/preview',input);const command={...input,token:preview.json.token,requestKey:'fixture-request-1'};
  const first=await request(route+'/apply',command);expect(first.status).toBe(200);expect(first.json.alreadyApplied).toBe(false);
  const retry=await request(route+'/apply',command);expect(retry.status).toBe(200);expect(retry.json).toMatchObject({operationId:first.json.operationId,targetId:first.json.targetId,alreadyApplied:true});
  const freshKey=await request(route+'/apply',{...command,requestKey:'fixture-request-2'});expect(freshKey.json.alreadyApplied).toBe(true);
  expect((await request(route+'/apply',{...command,payload:{...input.payload,amount:660}})).status).toBe(409);
  expect(count('one_time_orders')).toBe(1);expect(count('assisted_operations')).toBe(1);
  expect(db.prepare('SELECT amount,payment_status FROM one_time_orders').get()).toEqual({amount:650,payment_status:'PENDING'});
  expect(db.prepare("SELECT count(*) n FROM deliveries WHERE status='DELIVERED'").get()).toEqual({n:0});
 });
 it('rejects stale cancellation previews and exposes cancellation separately from payment status',async()=>{
  await enable();const created=await apply(newOrder());const orderId=created.json.targetId;
  const input={kind:'CANCEL_ORDER',...metadata('fixture-cancel:item-1'),payload:{orderId}};
  const preview=await request(route+'/preview',input);db.prepare('UPDATE one_time_orders SET amount=700 WHERE id=?').run(orderId);
  expect((await request(route+'/apply',{...input,token:preview.json.token,requestKey:'fixture-cancel-request'})).status).toBe(409);
  expect(count('assisted_order_cancellations')).toBe(0);
  const cancelled=await apply(input,'fixture-cancel-request');expect(cancelled.status).toBe(200);
  const lookup=await request('/api/preparation/lookup?type=order&id='+orderId);
  expect(lookup.json.matches[0]).toMatchObject({recordId:orderId,cancelled:1,paymentStatus:'PENDING',cancellationOperationId:cancelled.json.operationId});
  db.prepare("INSERT INTO one_time_orders(id,payment_status) VALUES('legacy-cancelled','CANCELLED')").run();
  expect((await request('/api/preparation/lookup?type=order&id=legacy-cancelled')).json.matches[0])
   .toMatchObject({cancelled:0,paymentStatus:'CANCELLED',cancellationOperationId:null});
 });
 it('preserves replacement origin and pickup instructions in exact lookup and audit history',async()=>{
  await enable();const before=db.prepare('SELECT * FROM deliveries WHERE id=1').get();
  const input={kind:'REPLACEMENT',...metadata('fixture-replacement:item-1'),payload:{originalDeliveryId:1,deliveryDate:'2026-12-08',timeSlot:'Morning',description:'Three pink lilies',pickupInstructions:'Collect the damaged stems',chargeMode:'NO_CHARGE',amount:0}};
  const result=await apply(input);expect(result.status).toBe(200);
  const lookup=await request('/api/preparation/lookup?type=order&id='+result.json.targetId);
  expect(lookup.json.matches[0]).toMatchObject({originalDeliveryId:1,originalOrderId:null,pickupInstructions:input.payload.pickupInstructions,chargeMode:'NO_CHARGE',amount:0});
  expect(db.prepare('SELECT * FROM deliveries WHERE id=1').get()).toEqual(before);
  const history=await request(route);expect(history.json.operations[0]).toMatchObject({kind:'REPLACEMENT',sourceRef:input.sourceRef,reviewer:input.reviewer,sourceText:input.sourceText,reason:input.reason});
 });
 it('previews and applies dated holds and revocations through their exact IDs',async()=>{
  await enable();const held=await apply({kind:'DATE_HOLD',...metadata('fixture-hold:item-1'),payload:{subscriptionId:1,startDate:'2026-12-08',endDate:'2026-12-15'}});
  expect(held.status).toBe(200);const holdId=Number(held.json.targetId);
  const lookup=await request('/api/preparation/lookup?type=hold&customerId=500&date=2026-12-08');
  expect(lookup.json.matches).toHaveLength(1);expect(lookup.json.matches[0]).toMatchObject({recordId:holdId,subscriptionId:1,revokedByOperationId:null});
  const revoked=await apply({kind:'REVOKE_HOLD',...metadata('fixture-revoke:item-1'),payload:{holdId}},'fixture-revoke-request');expect(revoked.status).toBe(200);
  expect((await request('/api/preparation/lookup?type=hold&id='+holdId)).json.matches[0].revokedByOperationId).toBe(revoked.json.operationId);
  expect(db.prepare('SELECT status FROM subscriptions WHERE id=1').get()).toEqual({status:'ACTIVE'});
 });
 it('does not leave an operation or request audit when order creation fails',async()=>{
  await enable();const input=newOrder();const preview=await request(route+'/preview',input);
  db.exec("CREATE TRIGGER fixture_order_failure BEFORE INSERT ON one_time_orders BEGIN SELECT RAISE(ABORT,'fixture write failure'); END;");
  expect((await request(route+'/apply',{...input,token:preview.json.token,requestKey:'fixture-failed-request'})).status).toBe(409);
  expect(count('assisted_operations')).toBe(0);expect(count('assisted_operation_requests')).toBe(0);expect(count('one_time_orders')).toBe(0);
 });
});
