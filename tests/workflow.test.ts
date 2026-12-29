import {describe,it,expect} from 'vitest';
import {headerRow,keepColumns,Grid,Archive,newArchive,appendRecords,startTraining,resetModel} from '../src/business/discovery';
import {Rule,validateRule,runQueue,operate,understand} from '../src/business/workQueue';
import {Condition,contrast,businessDay} from '../src/business/workflow';
import {answerMissing} from '../src/business/ownerInput';
import {reviewRefresh,refreshRecords,undoRefresh} from '../src/business/refresh';

const grid=(title:string,headers:string[],rows:string[][]):Grid=>({title,headers,rows:rows.map((cells,i)=>({row:i+2,cells}))});
const work=grid('Print runs',['Run','Stage','Finish','Labels ordered','Labels printed','Proof'],[
  ['R1','Printing','Foil','12','8','001'],['R2','Printing','Foil','15','0','002'],
  ['R3','Printing','Foil','25','12','003'],['R4','Printing','Matte','20','11','001'],
  ['R5','Printing','Foil','15','15','001'],['R6','Printing','Foil','8','','001'],
  ['R7','Paused','Foil','22','15','001'],['R8','Printing','Foil','4','1','004']
]);
const proofs=grid('Proofs',['Key','Signoff','Status'],[
  ['001','Approved','Active'],['002','Waiting','Active'],['004','Approved','On hold']
]);
const form:Rule={table:0,id:0,kind:'custom',value:-1,limit:-1,status:1,stage:'Printing',team:'Press',
  workflow:{task:'Check foil shortage',all:[{field:2,op:'equals',arg:'Foil'},{field:4,op:'belowField',arg:'3'}],
    link:{table:1,field:5,key:0,verify:1,expected:'Approved'}}};
const setup=()=>operate(newArchive([work,proofs]),{event:'enable',rule:form});
const read=(a:Archive)=>runQueue(a,a.routines![0],'2027-01-01',1);
const finish=(a:Archive,row=2)=>operate(a,{event:'done',number:1,row});
const copy=(g:Grid,values:string[][])=>grid(g.title,g.headers,values);
const values=(g:Grid)=>g.rows.map(r=>r.cells.slice());
const check=(all:Condition[]):Rule=>({...form,status:-1,stage:'',workflow:{task:'Verify record',all}});

describe('owner-defined work across industries',()=>{
  it('recognizes the first header when an early lesson has a blank room and later rows are full',()=>{
    const raw=[['Session','Course','Room','Slot'],['L1','Drums','','Morning'],['L2','Piano','East','Morning'],
      ['L3','Drums','West','Afternoon'],['L4','Piano','','Evening']];
    const i=headerRow(raw);
    expect(i).toBe(0);
    expect(keepColumns('Lessons',raw,i,[0,1,2,3]).rows.map(r=>r.cells[0])).toEqual(['L1','L2','L3','L4']);
    expect(headerRow([['Room roster'],...raw])).toBe(1);
  });
  it('joins the right proof, holds exceptions and accounts for every print job',()=>{
    const a=setup(),q=read(a);
    expect(q.active).toEqual([2]);
    expect(q.other).toBe(3);
    expect(q.held.flatMap(h=>h.rows).sort()).toEqual([3,4,7,9]);
    expect(q.held.some(h=>h.reason.includes('Proofs'))).toBe(true);
    expect(()=>finish(a,3)).toThrow();
    expect(read(finish(a)).finished).toEqual([2]);
    const duplicate=appendRecords(a,1,copy(proofs,[['００１','Approved','Active']]));
    expect(read(duplicate).active).toEqual([]);
    expect(read(duplicate).held[0].reason).toContain('Duplicate');
    expect(JSON.stringify(read(a))).not.toContain('R1');
    expect(a.tables).toEqual([work,proofs]);
  });
  it('retains leading zeros and holds non-exact references',()=>{
    const list=values(proofs);list[0][0]='1';
    expect(read(refreshRecords(setup(),1,copy(proofs,list),0,1)).active).toEqual([]);
  });
  it('offers competing explanations without teaching from contact details or inventing a limit',()=>{
    const t=grid('Lessons',['Session','Room','Course','Fee','Email'],[
      ['A','','Drums','15','a'],['B','East','Piano','10','b'],['C','','Drums','15','a']]);
    expect(contrast(t,0,-1,2,3)).toEqual([
      {condition:{field:1,op:'missing',arg:''},count:2},{condition:{field:2,op:'equals',arg:'Drums'},count:2}
    ]);
    expect(()=>contrast(t,0,-1,2,2)).toThrow();
    expect(understand(t,0).questions[0]).toContain('Session');
    expect(contrast(work,0,1,2,5).some(h=>h.condition.arg==='Foil')).toBe(true);
  });
  it('supports multiple independent checks at one stage but rejects duplicate approvals',()=>{
    const a=setup();
    const reversed={...form,workflow:{...form.workflow!,all:[...form.workflow!.all].reverse()}};
    expect(()=>operate(a,{event:'enable',rule:reversed})).toThrow();
    const r={...form,workflow:{task:'Verify print count',all:[{field:4,op:'missing' as const,arg:''}]}};
    const b=operate(a,{event:'enable',rule:r});
    expect(runQueue(b,b.routines![1]).active).toEqual([7]);
  });
  it.each([
    ['Rental returns','due','2',['2026-12-31','03/01/2027','2027-01-04','2027-02-29',''],[2,3],[5,6]],
    ['Fitting notes','missing','',['','Done','Rush'],[2],[]],
    ['Bakery trays','atMost','0.0125',['0.0001','0.0125','0.0126','', '1,000'],[2,3],[5,6]],
    ['Event seats','atLeast','20',['100','19','20','-5'],[2,4],[5]],
    ['Studio orders','present','',['A','','B'],[2,4],[]],
    ['Café roasts','equals','Light',['Light','Dark','light',''],[2],[5]]
  ] as const)('uses the same owner checks for %s',(title,op,arg,data,active,held)=>{
    const t=grid(title,['Code','Field'],data.map((v,i)=>['K'+i,v]));
    const a=newArchive([t]),r=validateRule(a.tables,check([{field:1,op,arg}]));
    const q=runQueue(a,r,'2027-01-01');
    expect(q.active).toEqual(active);
    expect(q.held.flatMap(h=>h.rows)).toEqual(held);
  });
  it('uses exact text for differences and fixed precision for amount comparisons',()=>{
    const a=newArchive([grid('Orders',['Ref','Ordered','Filled'],[['A','4','4.0000'],['B','2.5','2'],['C','4','']])]);
    for(const [op,active] of [['differs',[2,3]],['aboveField',[3]]] as const){
      const r=validateRule(a.tables,check([{field:1,op,arg:'2'}]));
      expect(runQueue(a,r).active).toEqual(active);
      expect(runQueue(a,r).held[0].rows).toEqual([4]);
    }
  });
  it('uses the business calendar when daylight saving and local midnight differ',()=>{
    const now=new Date('2027-07-01T05:20:00Z');
    expect(businessDay('America/New_York',now)).toBe('2027-07-01');
    expect(businessDay('America/Los_Angeles',now)).toBe('2027-06-30');
    expect(businessDay('Asia/Kolkata',now)).toBe('2027-07-01');
    expect(()=>businessDay('Unknown/Now')).toThrow();
  });
  it('rejects unsupported operations, hidden columns, unsafe stages and invalid references',()=>{
    const t=grid('Orders',['Code','Group','Phone'],[['P','A','555']]);
    for(const c of [{field:2,op:'missing',arg:''},{field:1,op:'execute',arg:'pay'},{field:1,op:'equals',arg:'B'},
      {field:1,op:'due',arg:'-1'},{field:1,op:'belowField',arg:'2'},{field:1,op:'atLeast',arg:'-1'},
      {field:1,op:'constructor',arg:''},{field:0,op:'present',arg:''}]){
      expect(()=>validateRule([t],check([c as Condition]))).toThrow();
    }
    expect(()=>validateRule([t],check([]))).toThrow();
    expect(()=>validateRule([work],check([{field:2,op:'missing',arg:''}]))).toThrow();
    for(const edit of [{table:0},{key:1},{field:80},{expected:'On hold',verify:2},{expected:'Forged'}]){
      const workflow={...form.workflow!,link:{...form.workflow!.link!,...edit}};
      expect(()=>validateRule([work,proofs],{...form,workflow})).toThrow();
    }
  });
});

describe('new snapshots and old approvals',()=>{
  it('keeps identical tasks done after reordering and reopens changed tasks with new row numbers',()=>{
    const a=finish(setup()),data=values(work).reverse();data[1][3]='100';
    const swapped=grid(work.title,[...work.headers].reverse(),data.map(r=>[...r].reverse()));
    const b=refreshRecords(a,0,swapped,0,0);
    expect(read(b).finished).toEqual([2]);
    data[7][3]='13';
    const c=refreshRecords(b,0,copy(work,data),0,0);
    expect(read(c).finished).toEqual([]);
    expect(read(c).active).toEqual([11]);
    expect(read(undoRefresh(c)).finished).toEqual([2]);
    expect(a.tables[0]).toEqual(work);
  });
  it('checks supporting evidence again when a linked record changes, including after undo',()=>{
    const a=finish(setup()),data=values(proofs);data[0][2]='Verified';
    const b=refreshRecords(a,1,copy(proofs,data),0,0);
    expect(read(b).active).toEqual([2]);
    const c=undoRefresh(finish(b));
    expect(read(c).active).toEqual([2]);
    expect(read(refreshRecords(c,1,copy(proofs,data),0,0)).active).toEqual([2]);
  });
  it('reviews removals, blocks accidental replacement and never reuses a retired task ID',()=>{
    const a=setup(),data=values(work).slice(0,-1);data.push(['New','Printing','Foil','9','2','001']);
    const imported=copy(work,data);
    expect(reviewRefresh(a,0,imported,0)).toMatchObject({added:['New'],removed:['R8'],unchanged:7});
    expect(()=>refreshRecords(a,0,imported,0,0)).toThrow();
    const b=finish(refreshRecords(a,0,imported,0,1),10);
    const undone=undoRefresh(resetModel(b));
    const c=appendRecords(undone,0,copy(work,[['Other','Printing','Foil','9','2','001']]));
    expect(read(c).active).toEqual([2,11]);
    expect(()=>undoRefresh(c)).toThrow();
    expect(()=>refreshRecords(a,0,work,0,0)).toThrow();
    expect(()=>reviewRefresh(a,0,imported,1)).toThrow();
    expect(()=>reviewRefresh(a,0,copy(work,[data[7]]),0)).toThrow();
    expect(()=>reviewRefresh(a,0,copy(work,[...data,data[0]]),0)).toThrow();
    expect(()=>reviewRefresh(a,0,copy(work,[['r1',...data[0].slice(1)]]),0)).toThrow();
    expect(()=>reviewRefresh(a,0,grid('Unknown',['ID'],[['R1']]),0)).toThrow();
  });
  it('requires an explicit owner answer to a real blank and preserves origin and undo',()=>{
    const a=setup();
    const input={number:1,row:7,field:4,value:'2'};
    const b=answerMissing(a,input);
    expect(a.tables[0].rows[5].cells[4]).toBe('');
    expect(b.origins).toEqual([{table:0,row:10,fields:[4]}]);
    expect(read(b).active).toEqual([2,10]);
    expect(read(undoRefresh(b))).toEqual(read(a));
    expect(undoRefresh(b).origins).toBeUndefined();
    for(const edit of [{row:2},{row:4},{field:5},{number:8},{value:' '},{value:'3 trays'},{value:'=1+2'},{row:8}]){
      expect(()=>answerMissing(a,{...input,...edit})).toThrow();
    }
    expect(()=>answerMissing(b,input)).toThrow();
    expect(()=>answerMissing(operate(a,{event:'pause',number:1}),input)).toThrow();
  });
  it('distinguishes an unknown date from a hold and rejects impossible dates',()=>{
    const t=grid('Rental',['Code','Stage','Return'],[['R1','Out',''],['R2','Hold','']]);
    const r:Rule={...form,kind:'due',stage:'Out',value:2,workflow:undefined};
    const a=operate(newArchive([t]),{event:'enable',rule:r});
    const input={number:1,row:2,field:2,value:'28/02/2028'};
    expect(answerMissing(a,input).tables[0].rows[1].cells[2]).toBe('2028-02-28');
    expect(()=>answerMissing(a,{...input,value:'2027-02-29'})).toThrow();
    expect(()=>answerMissing(a,{...input,row:3})).toThrow();
  });
  it('protects in-use training rows from accidental replacement',()=>{
    const a=startTraining(newArchive([work]),{table:0,target:2,inputs:[3]});
    expect(()=>reviewRefresh(a,0,work,0)).toThrow(/training/);
  });
  it('accounts for a 5000-row roster against 5000 related records without disclosing IDs in the counts',()=>{
    const rows=Array.from({length:5000},(_,i)=>['R'+i,'Printing','Foil','10',i%5?'7':'12','K'+i]);
    const approvals=rows.map((r,i)=>[r[5],i%3?'Approved':'Waiting','Active']);
    const a=newArchive([copy(work,rows),copy(proofs,approvals)]);
    const q=runQueue(a,validateRule(a.tables,form));
    expect(q.active.length).toBe(rows.filter((_,i)=>i%5&&i%3).length);
    expect(q.active.length+q.other+q.held.flatMap(h=>h.rows).length).toBe(5000);
  });
});
