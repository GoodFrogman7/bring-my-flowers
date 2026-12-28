import {describe,it,expect} from 'vitest';
import {Grid,newArchive,appendRecords,resetModel} from '../src/business/discovery';
import {Rule,understand,validateRule,operate,runQueue,choices} from '../src/business/workQueue';

function table(headers:string[],rows:string[][],title='Intake'):Grid {
  return {title,headers,rows:rows.map((cells,i)=>({cells,row:i+2}))};
}
const stock=table(['SKU','Stock','Reorder Point','Status'],[
  ['001','0','2','Active'], ['1','1.0001','1.0000','Active'],['X','1','2','Hold'],
  ['Y','','1','Active'],['X2','1','1','Active'],['R','-1','20','Active'],['Q','12,00','5','Active']
]);
const record:Rule={kind:'stock',table:0,id:0,value:1,limit:2,status:3,stage:'Active',team:'Stockroom'};
const fresh=()=>newArchive([stock]);
const enable=()=>operate(fresh(),{event:'enable',rule:record});
const date='2027-03-01';

describe('unfamiliar business tables and bounded local routines',()=>{
  it.each([
    ['Flower subscriptions',['Order ID','Status','Delivery Date'],'due'],
    ['Workshop',['Ticket','Stage','Due Date'],'due'],
    ['Rental desk',['Asset ID','State','Return Date'],'due'],
    ['Tutoring',['Session ID','Phase','Appointment Date'],'due'],
    ['Grocery',['SKU','Stock','Reorder point'],'stock'],
    ['Warehouse',['SKU','On hand','Minimum'],'stock'],
    ['Accounts',['Reference','Status','Amount due'],'balance'],
    ['Maintenance',['Job number','Queue','Area'],'stage'],
    ['Transport',['OrderID','Status','ShipDate'],'due'],
    ['हस्तशिल्प',['कोड','स्थिति','बकाया'],'balance'],
  ])('can suggest a rule for %s without assuming authorization',(title,headers,kind)=>{
    const t=table(headers as string[],[['X','Active','0']],String(title));
    const a=newArchive([t]);
    const info=understand(a.tables[0],0);
    expect(info.suggestions.map(s=>s.kind)).toContain(kind);
    expect(a.routines).toBeUndefined();
    expect(info.suggestions.every(s=>!s.team&&!s.stage)).toBe(true);
    expect(info.questions.length).toBeGreaterThan(0);
  });
  it('asks about missing or competing controls instead of silently guessing',()=>{
    const sparse=table(['Job ID','Location ID','Due date','Deadline','Phone'],[['J','A','2027-05-03','','unknown']]);
    const {questions,suggestions}=understand(sparse,0);
    expect(suggestions[0]).toMatchObject({id:-1,value:-1,status:-1});
    expect(questions.length).toBeGreaterThanOrEqual(3);
    const noFields=table(['Something'],[['Unfamiliar']]);
    expect(understand(noFields,0).questions.join(' ')).toContain('triggers work');
    expect(understand(stock,0).questions.join(' ')).toContain('3 unclear stock');
  });
  it('separates holds, unknown values and exact decimal thresholds with traceable row numbers',()=>{
    const a=enable();
    expect(runQueue(a,record,date,1)).toEqual({active:[2,6],finished:[],held:[
      {reason:'Missing or unclear units or amount',rows:[5,7,8]}
    ],other:2});
    expect(choices(stock,3)).toEqual(['Active']);
    expect(a.tables).toEqual([stock]);
  });
  it('preserves source facts and local decisions through append and model reset',()=>{
    const a=enable(),done=operate(a,{event:'done',number:1,row:2});
    expect(()=>operate(done,{event:'done',number:1,row:2})).toThrow();
    const more=appendRecords(done,0,table(stock.headers,[['P','0','7','Active'],['B','2','9','Inactive']]));
    const result=runQueue(more,record,date,1);
    expect(result.active).toEqual([6,9]);
    expect(result.finished).toEqual([2]);
    expect(runQueue(more,record,date,1)).toEqual(result);
    expect(resetModel(more).journal).toEqual(more.journal);
    expect(resetModel(more).routines).toEqual(more.routines);
    expect(runQueue(operate(more,{event:'reopen',number:1,row:2}),record,date,1).active).toEqual([2,6,9]);
    const paused=operate(done,{event:'pause',number:1});
    expect(()=>operate(paused,{event:'done',row:6,number:1})).toThrow();
    expect(operate(paused,{event:'resume',number:1}).routines![0].enabled).toBe(true);
    const retired=operate(paused,{event:'retire',number:1});
    expect(()=>operate(retired,{event:'resume',number:1})).toThrow();
    const remapped=operate(retired,{event:'enable',rule:record});
    expect(runQueue(remapped,record,date,2).active).toEqual([2,6]);
    expect(a.journal).toHaveLength(1);
  });
  it('does not silently duplicate tasks on repeated imports or confuse case and width variants',()=>{
    const duplicate=appendRecords(enable(),0,stock);
    const result=runQueue(duplicate,record,date,1);
    expect(result.active).toEqual([]);
    expect(result.held[0].rows).toHaveLength(14);
    const repeated=appendRecords(enable(),0,table(stock.headers,[['ｘ2','0','1','Active'],['','2','2','Active']]));
    expect(runQueue(repeated,record,date,1).active).toEqual([2]);
  });
  it('blocks partial and unsafe approvals and invalid actions',()=>{
    for (const change of [{id:0.1},{kind:'send'},{kind:'__proto__'},{value:-1},{status:-1,stage:''},
      {table:2},{stage:'Hold'},{stage:'Unknown'},{value:2},{team:' '},{limit:87},{team:'\n'}]){
      expect(()=>operate(fresh(),{event:'enable',rule:{...record,...change} as Rule})).toThrow();
    }
    expect(()=>operate(enable(),{event:'enable',rule:record})).toThrow();
    expect(()=>operate(enable(),{event:'done',number:1,row:4})).toThrow();
    expect(()=>operate(enable(),{event:'done',number:2,row:2})).toThrow();
    expect(()=>operate(enable(),{event:'submit' as any,number:1})).toThrow();
    const privateFields=table(['Phone','Stock','Min','Stage'],[['X','0','1','Active']]);
    expect(()=>validateRule([privateFields],record)).toThrow();
  });
  it('applies real date and secondary status checks to service work',()=>{
    const jobs=table(['ID','Due','Status','Payment status'],[
      ['1','28/02/2027','Active','Clear'],['2','2027-03-02','Active','Clear'],
      ['3','2027-02-29','Active','Clear'],['4','2027-03-01','Active','On hold'],
      ['5','2027-03-01','Active','Clear'],['6','2027-03-01','Canceled','Clear'],
      ['7','2027-02-20','','Clear'],['8','2027-02-20','Active','']
    ]);
    const r=validateRule([jobs],{...record,kind:'due',status:2,limit:-1});
    const q=runQueue(newArchive([jobs]),r,date);
    expect(q.active).toEqual([2,6]);
    expect(q.held.flatMap(x=>x.rows).sort()).toEqual([4,5,8,9]);
    expect(q.other).toBe(2);
    expect(()=>runQueue(newArchive([jobs]),r,'2027-02-29')).toThrow();
  });
  it('keeps unknown balances separate and never executes cell contents',()=>{
    const t=table(['ID','Outstanding','Status'],['0','0.01','1,200','-3','NaN','₹100','1e5','','=1+1','<b>','0.00001'].map((v,i)=>['x'+i,v,'Open']));
    const r=validateRule([t],{...record,kind:'balance',status:2,stage:'Open',limit:-1});
    const q=runQueue(newArchive([t]),r,date);
    expect(q.active).toEqual([3]);expect(q.other).toBe(1);expect(q.held[0].rows).toHaveLength(9);
  });
  it('supports custom workflows from owner mappings without matching a particular industry',()=>{
    const t=table(['Batch','Lane'],[['0001','Curing'],['0002','Packing'],['0003','Curing']]);
    const rule=validateRule([t],{...record,kind:'stage',stage:'Curing',value:-1,limit:-1,status:1});
    expect(runQueue(newArchive([t]),rule,date).active).toEqual([2,4]);
  });
  it('reconciles every row at the 10,000-record limit against an independent count',()=>{
    const rows=Array.from({length:10000},(_,i)=>['K'+i,i%13===0?'':String(i%7),'2',i%11===0?'Hold':'Active']);
    const a=newArchive([table(stock.headers,rows)]);
    const expected=rows.flatMap((_,i)=>i%13!==0&&i%11!==0&&i%7<=2?[i+2]:[]);
    const q=runQueue(a,record,date);
    expect(q.active).toEqual(expected);
    expect(q.active.length+q.held.flatMap(x=>x.rows).length+q.other).toBe(rows.length);
    expect(()=>appendRecords(a,0,stock)).toThrow();
    expect(a.tables[0].rows.length).toBe(10000);
  });
});
