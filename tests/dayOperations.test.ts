import {describe,it,expect} from 'vitest';
import {openDb} from '../src/business/db';
import {exportOperations} from '../src/business/dayExport';
import {operationAnswer,operationQuery,validateOperations,plannedRoster,needsOperationScope} from '../src/business/dayOperations';
import {addDays} from '../src/business/dates';
import {parseStops} from '../src/business/dispatchCheck';

const date='2026-12-18', id='4324f8bb-07c8-4934-a3ea-9a418943ed00';
function source(){
  const db=openDb(':memory:');
  try{
    const today=addDays(date,0);
    for(const [i,status] of ['ACTIVE','HOLD','ACTIVE','ACTIVE','CLOSED'].entries()){
      const code=['007','7','K3','K4','K5'][i];
      db.prepare("INSERT INTO customers(id,name,phones,address) VALUES(?,?,'secret','secret')").run(code,'Name '+code);
      db.prepare("INSERT INTO subscriptions(id,customer_id,status,is_gift) VALUES(?,?,?,?)").run(i+1,code,status,i===2?1:0);
      db.prepare("INSERT INTO cycles(id,subscription_id,collect) VALUES(?,?,?)").run(i+1,i+1,i===0?100.1:10);
      db.prepare("INSERT INTO deliveries(cycle_id,planned_date) VALUES(?,?)").run(i+1,addDays(today,[1,0,-21,-22,-1][i]));
    }
    db.exec("INSERT INTO cycles(id,subscription_id,collect) VALUES(6,1,0.2);"+
      "INSERT INTO cycles(id,subscription_id,collect,payment_status) VALUES(7,1,123,'COMPLETED');"+
      "INSERT INTO deliveries(cycle_id,planned_date,changed_date) VALUES(6,'2026-12-18','2026-12-21');"+
      "INSERT INTO deliveries(cycle_id,planned_date,status) VALUES(7,'2026-12-18','DELIVERED');");
    db.exec("INSERT INTO assisted_operations VALUES(1,'DATE_HOLD','a','','','','','','','','','','','');"+
      "INSERT INTO assisted_date_holds(subscription_id,start_date,end_date,operation_id) VALUES(1,'2026-12-19','2026-12-19',1);"+
      "INSERT INTO one_time_orders(id,customer_name,delivery_date,date,amount) VALUES('B1','Oak','2026-12-19','2026-12-17',55);"+
      "INSERT INTO one_time_orders(id,customer_name,delivery_date,date,payment_status) VALUES('B2','Maple','2026-12-19','2026-12-17','CANCELLED');"+
      "INSERT INTO group_messages(message_text) VALUES('secret');");
    db.pragma('query_only=ON');
    return exportOperations(db,'DL1:'+id+':Test',date,false);
  } finally {db.close();}
}
describe('Daylist ↔ owner engine',()=>{
  it('applies the engine schedule, holds, exceptions and last scheduled date window under query_only',()=>{
    const book=source();
    expect(book.visits.map(v=>[v.id,v.date])).toEqual([['B1','2026-12-19'],['007','2026-12-21']]);
    expect(book.subscriptions.filter(s=>s.renewalAfter)).toMatchObject([{id:'K3',gift:true,renewalAfter:'2026-11-27'}]);
    expect(book.balances.map(b=>b.paise)).toEqual([10030,1000,1000]);
    expect(book.warnings.some(w=>w.includes('unprocessed'))).toBe(true);
    expect(JSON.stringify(book)).not.toContain('secret');
    expect(parseStops(plannedRoster(book,'2026-12-19',date))).toMatchObject([{id:'B1',collect:'55.00'}]);
    expect(()=>plannedRoster({...book,preview:true},'2026-12-19',date)).toThrow();
    expect(()=>plannedRoster(book,'2026-12-19','2026-12-19')).toThrow();
  });
  it('links exact accounts and dates without substituting the currently open route',()=>{
    const book=source();
    const ask=(q:string)=>operationAnswer(book,operationQuery(q,date)!,date,date);
    expect(ask('Who needs renewal?').text).toContain('Name K3');
    expect(ask('Show pending balances').text).toContain('₹120.30');
    expect(ask('balance for #007').text).toContain('₹100.30');
    expect(ask('#7 balance').text).not.toContain('₹100');
    expect(ask('subscription for #7').text).toContain('1 on hold');
    expect(ask('next delivery for #007').source).toMatchObject({date:'2026-12-21',id:'007'});
    expect(ask('Delivery plan for tomorrow').text).toContain('Oak');
    expect(ask('Delivery plan for 2027-01-01').source).toBeNull();
    expect(ask('kitna paisa baaki hai').source?.view).toBe('balances');
    expect(ask('Show me our active subscriptions').text).toContain('3 active');
    expect(needsOperationScope('Show pending balances in North')).toBe(true);
    expect(needsOperationScope('Show collections')).toBe(false);
    for(const q of ['Mark #7 paid','Renew #007','Show collections','Cancel subscription','Show pending balances in North','Delivery plan for yesterday'])
      expect(operationQuery(q)).toBeNull();
  });
  it('rejects cross-shop, incomplete, duplicated and invalid projections',()=>{
    const book=source();
    const balance=book.balances[0];
    for(const change of [{shop:'Mistake'},{workspace:'other'},{balances:[balance,balance]},
      {balances:[{...balance,paise:1.1}]},{balances:[{...balance,id:'7'}]},
      {visits:[{...book.visits[0],date:'2026-11-01'}]},{subscriptions:[]}])
      expect(()=>validateOperations({...book,...change},id,'Test')).toThrow();
    const clean=validateOperations({...book,visits:book.visits.map(v=>({...v,phone:'secret'}))},id,'Test');
    expect(JSON.stringify(clean)).not.toContain('secret');
  });
});
