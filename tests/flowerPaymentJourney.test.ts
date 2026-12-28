import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer } from '../src/server';
import { PaymentLinkFulfillment } from '../src/handlers/orderFulfillment';
import { DeliveryNotifier } from '../src/notifications/deliveryNotifier';
import { RazorpayClient } from '../src/payment/razorpayClient';
import { InMemoryDataStore, FakeSender, order, rose } from './helpers';
import type { CalendarManager } from '../src/calendar/calendarManager';

const key='local-fixture-only';
let store: InMemoryDataStore, sender: FakeSender, server: Server, url: string;
const notify=vi.fn(async()=>{});
function paid() {
  return {event:'payment_link.paid',payload:{
    payment_link:{entity:{id:'plink_gift',status:'paid',order_id:'order_demo',notes:{order_id:'B07'},currency:'INR',amount:50000,amount_paid:50000}},
    payment:{entity:{id:'pay_gift',order_id:'order_demo',amount:50000,currency:'INR',status:'captured',captured:true,amount_refunded:0}}
  }};
}
async function deliver(body:any) {
  const raw=JSON.stringify(body);
  const sig=createHmac('sha256',key).update(raw).digest('hex');
  const reply=await fetch(url,{method:'POST',headers:{'content-type':'application/json','x-razorpay-signature':sig},body:raw});
  expect(await reply.text()).toBe('OK');
  expect(reply.status).toBe(200);
}
function expire() {
  const b:any=paid();
  delete b.payload.payment;
  b.event='payment_link.expired';
  Object.assign(b.payload.payment_link.entity,{status:'expired',amount_paid:0});
  return b;
}
beforeEach(async()=>{
  store=new InMemoryDataStore();
  sender=new FakeSender();
  notify.mockClear();
  const gateway=new RazorpayClient('rzp_test_demo','unused',key);
  const create=vi.spyOn(gateway,'createPaymentLink').mockResolvedValue({id:'plink_gift',short_url:'https://example.invalid/fixture'});
  const stock=rose({quantity:30}); store.inventory.push(stock);
  await new PaymentLinkFulfillment(store,gateway,new DeliveryNotifier(sender)).fulfill({
    phone:'sender-only', orderId:'B07', items:[{flower:stock,quantity:10}], deliveryDate:'2099-01-01',totalPrice:500,language:'en'
  });
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0][0]).toMatchObject({amount:500,orderId:'B07',customerPhone:'sender-only'});
  expect(store.orders[0]).toMatchObject({status:'PENDING_PAYMENT',payment_id:'plink_gift',payment_status:'PENDING'});
  expect(store.inventory[0].quantity).toBe(20);
  expect(sender.sent).toHaveLength(1);
  server=createServer({messageHandler:{handleMessage:vi.fn()},payment:{dataStore:store,whatsappBot:sender,
    razorpayClient:gateway,calendarManager:{createDeliveryEvent:notify} as unknown as CalendarManager}},0);
  await new Promise<void>(ok=>server.once('listening',ok));
  url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/webhook/payment';
});
afterEach(async()=>{if(server){server.closeAllConnections(); await new Promise<void>(ok=>server.close(()=>ok()))}vi.restoreAllMocks()});
describe('isolated gift order through link, payment event, stock, calendar and payer receipt',()=>{
 it('handles simultaneous notifications and a late expiry once',async()=>{
   await Promise.all(Array.from({length:12},()=>deliver(paid())));
   await deliver(expire());
   expect(store.orders[0]).toMatchObject({status:'CONFIRMED',payment_status:'PAID',payment_id:'pay_gift'});
   expect(notify).toHaveBeenCalledOnce();
   expect(sender.sent).toHaveLength(2);
   expect(sender.sent.every(m=>m.to==='sender-only')).toBe(true);
   expect(sender.lastMessage()).toContain('Payment received');
   expect(store.inventory[0].quantity).toBe(20);
 });
 it('releases stock once and never revives an expired order',async()=>{
   await Promise.all([deliver(expire()),deliver(expire())]);
   await deliver(paid());
   expect(store.orders[0].status).toBe('CANCELED');
   expect(store.inventory[0].quantity).toBe(30);
   expect(sender.sent).toHaveLength(2);
   expect(notify).not.toHaveBeenCalled();
 });
 const cases:[string,(e:any,l:any,p:any)=>void][]=[
  ['underpayment',(_,l,p)=>{l.amount_paid=p.amount=49000}],
  ['wrong link',(_,l)=>{l.id='plink_other'}],
  ['wrong local order',(_,l)=>{l.notes.order_id='X'}],
  ['wrong provider order',(_,l,p)=>{p.order_id='other'}],
  ['missing receipt ID',(_,l,p)=>{delete p.id}],
  ['wrong currency',(_,l,p)=>{p.currency='USD'}],
  ['refund',(_,l,p)=>{p.amount_refunded=50000}],
  ['unsettled link',(_,l)=>{l.status='partially_paid'}],
  ['authorised only',(_,l,p)=>{p.captured=false}],
  ['missing receipt',e=>{delete e.payload.payment}],
  ['receipt previously applied',()=>{store.orders.push(order({payment_status:'PAID',payment_id:'pay_gift'}))}],
  ['nonunique order reference',()=>{store.orders.push(order({order_id:'B07'}))}],
  ['partially paid expiry',e=>{Object.assign(e,expire());e.payload.payment_link.entity.amount_paid=100}],
  ['unrelated expiry',e=>{Object.assign(e,expire());e.payload.payment_link.entity.id='plink_other'}]
 ];
 it.each(cases)('does not act on %s',async(_,change)=>{
   const e=paid();change(e,e.payload.payment_link.entity,e.payload.payment.entity);await deliver(e);
   expect(store.orders[0]).toMatchObject({status:'PENDING_PAYMENT',payment_id:'plink_gift',payment_status:'PENDING'});
   expect(store.inventory[0].quantity).toBe(20);
   expect(sender.sent).toHaveLength(1);
   expect(notify).not.toHaveBeenCalled();
 });
});
