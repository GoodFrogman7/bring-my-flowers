import {describe,it,expect} from 'vitest';
import {buildPlan,dayGroups,proposePlan,answerPlan,stagesFor,parseAsk,validatePlan,suggestFields,dailyBrief,needsDateOrder} from '../src/business/planner';
import {keepColumns,validateGrids,newArchive} from '../src/business/discovery';
import {updateWorkList} from '../src/business/planUpdate';
import {readDelimited} from '../src/business/dayImport';
import {businessDay} from '../src/business/workflow';
import {addDays} from '../src/business/dates';

const zone='Asia/Kolkata', date='2027-01-14', now=new Date('2027-01-13T13:30:00Z');
const grid=(title:string,rows:string[][])=>keepColumns(title,rows,0,rows[0].map((_,i)=>i),true);
const jobs=grid('Shop',[
  ['Order ID','Name','Delivery date','Time','Area','Collect','Instructions','Status'],
  ['G17','Sage',date,'9 am','West','₹1,200','Buyer paid. Gift. Do not collect.','Packed'],
  ['G18','Mira',date,'11:15','North','0','','Confirmed'],
  ['G19','Gale','14/01/2027','6:00 pm','South','','','Held'],
  ['G20','Ari','2027-02-30','09:00','West','0','','New'],
  ['G21','Lou',date,'10 am','East','₹0','','Delivered'],
  ['G22','Sam','2027-01-13','14:00','Sector 56','45','','Ready']
]);
const sheets=[jobs];
const plan=proposePlan(sheets,zone);
const projected=buildPlan(sheets,plan).jobs;
const query=(q:string,hint?:unknown)=>answerPlan(projected,plan,date,q,hint,now);

describe('Owner planner',()=>{
  it('uses the business calendar across midnight, DST, leap day and year boundaries',()=>{
    expect(businessDay(zone,new Date('2027-01-01T00:10:00Z'))).toBe('2027-01-01');
    expect(businessDay('America/New_York',new Date('2027-01-01T00:10:00Z'))).toBe('2026-12-31');
    expect(addDays(businessDay('America/New_York',new Date('2027-03-14T06:30:00Z')),1)).toBe('2027-03-15');
    expect(addDays('2028-02-28',1)).toBe('2028-02-29');
    expect(()=>buildPlan(sheets,{...plan,zone:'invalid'})).toThrow();
  });
  it('separates tomorrow, closed and unassigned work without coercing a missing amount',()=>{
    const {dated,held,ready,finished,undated}=dayGroups(projected,date);
    expect(dated.map(j=>j.id)).toEqual(['G17','G21','G18','G19']);
    expect(ready.map(j=>j.id)).toEqual(['G18']);
    expect(held.map(j=>j.id)).toEqual(['G17','G19']);
    expect(finished[0].id).toBe('G21');
    expect(undated[0].id).toBe('G20');
    expect(held[1].issues.map(i=>i.kind)).toContain('collection');
  });
  it('requires the separate instruction and receipt checks, preserves row evidence and resets on undo',()=>{
    const [receipt]=buildPlan(sheets,{...plan,reviews:[{row:2,noCollection:true}]}).jobs.filter(j=>j.id==='G17');
    expect(receipt.collect).toBe('0');expect(receipt.state).toBe('held');
    const clear=buildPlan(sheets,{...plan,reviews:[{row:2,noCollection:true,noteChecked:true}]}).jobs.find(j=>j.id==='G17')!;
    expect(clear.state).toBe('open');expect(clear.source.cells[5]).toBe('₹1,200');
    expect(buildPlan(sheets,plan).jobs.find(j=>j.id==='G17')!.state).toBe('held');
  });
  it('holds ambiguous duplicates, blank IDs and unsupported dates even if marked done',()=>{
    const gs=[grid('Repair',[['Job ID','Due'],['001',date],['1',date],['A',date],['a',date],['','31/12/2026'],['Q','soon']])];
    const p=proposePlan(gs,zone);p.reviews=[{row:4,done:true}];
    const run=buildPlan(gs,p).jobs;
    expect(run.filter(j=>j.state==='open').map(j=>j.id)).toEqual(['001','1']);
    expect(run.filter(j=>j.state==='held')).toHaveLength(4);
    expect(buildPlan(gs,{...p,reviews:[{row:7,date}]}).jobs.find(j=>j.id==='Q')!.state).toBe('open');
  });
  it('does not guess between two possible deadlines or use a booking date',()=>{
    for (const headers of [['ID','Due','Delivery date'],['Job ID','Order date','Created']]){
      const g=grid('Ambiguous',[headers,headers.map((_,i)=>i?date:'001')]);
      expect(suggestFields(g).date).toBeUndefined();
      expect(()=>buildPlan([g],proposePlan([g],zone))).toThrow(/date/);
    }
  });
  it('keeps missing approvals, duplicate matches, orphan proofs and missing print counts distinct',()=>{
    const runs=grid('Jobs',[['Run','Due date','Proof ID','Ordered','Printed'],['R14',date,'P1','120','90'],['R16',date,'P3','70','50'],['R18',date,'P1','50','']]);
    const proof=grid('Proofs',[['Proof ID','Signoff'],['P1','Approved'],['XX','Approved']]);
    const set=[runs,proof],p=proposePlan(set,zone);
    const result=buildPlan(set,p);
    expect(result.jobs.map(j=>j.state)).toEqual(['open','held','held']);
    expect(result.jobs[0].remaining).toBe(30);
    expect(result.jobs[2].remaining).toBeNull();
    expect(result.unmatched).toEqual([{name:'Proofs',row:3}]);
    const upd=grid('Proofs',[['Proof ID','Signoff'],['P1','Approved'],['P3','Approved']]);
    expect(buildPlan([runs,upd],p).jobs[1].state).toBe('open');
    const bad=grid('Proofs',[['Proof ID','Signoff'],['P1','Approved'],['P1','Approved'],['P3','Pending']]);
    expect(buildPlan([runs,bad],p).jobs.every(j=>j.state==='held')).toBe(true);
  });
  it('refuses inconsistent workflow choices, forged rows and reused columns',()=>{
    expect(()=>validatePlan(sheets,{...plan,fields:{...plan.fields,id:2}})).toThrow();
    expect(()=>validatePlan(sheets,{...plan,stages:[]})).toThrow();
    expect(()=>validatePlan(sheets,{...plan,reviews:[{row:222}]})).toThrow();
    expect(()=>validatePlan(sheets,{...plan,reviews:[{row:2,date:'2027-02-29'}]})).toThrow();
    expect(stagesFor(jobs,plan.fields).find(s=>s.label==='Held')?.kind).toBe('pause');
  });
  it('answers questions from the selected shop with cited rows and no fabricated model data',()=>{
    expect(query("What's going out tomorrow?").rows.map(j=>j.id)).toEqual(['G18','G17','G19']);
    expect(query('Where are we going today?').rows[0].place).toBe('Sector 56');
    expect(query('Why is G17 held?').rows[0].source.row).toBe(2);
    expect(query('What do I check first?').rows[0].id).toBe('G17');
    expect(query('What is blocked tomorrow?').rows.map(j=>j.id)).toEqual(['G17','G19','G20']);
    expect(query('What about Mira?').rows[0].id).toBe('G18');
    expect(query('Who paid?').rows.map(j=>j.id)).toContain('G17');
    expect(query('Mark G17 done').rows).toHaveLength(0);
    expect(query('What is our profit?').rows).toHaveLength(0);
    expect(parseAsk({intent:'delete',when:'today'})).toBeNull();
    expect(query('Something weird',{intent:'next',when:'tomorrow',amount:100000}).rows[0].id).toBe('G17');
    expect(query('Today',{intent:'finished',when:'tomorrow'}).rows[0].id).toBe('G22');
  });
  it('handles quoted multilingual CSV, exact IDs and values that look like HTML',()=>{
    const rows=readDelimited('ID,Due,Notes\n0004,2027-01-14,"उपहार, <img> पैसे मत लेना"',',');
    const gs=[keepColumns('Orders',rows,0,[0,1,2],true)];
    const item=buildPlan(gs,proposePlan(gs,zone)).jobs[0];
    expect(item.id).toBe('0004');expect(item.state).toBe('held');
    expect(item.issues.map(i=>i.kind)).toContain('payment');
  });
  it('reconciles 10,000 work rows across a range of dates and owners',()=>{
    const count=10000;
    const raw=Array.from({length:count},(_,i)=>[String(i).padStart(6,'0'),addDays(date,i%17),i%5===0?'Paused':'Booked']);
    const data=validateGrids([grid('Laundry',[['ID','Pickup date','Status'],...raw])]);
    const run=buildPlan(data,proposePlan(data,zone)).jobs;
    expect(run).toHaveLength(count);
    for(let d=0;d<17;d++){
      const partition=dayGroups(run,addDays(date,d));
      expect(partition.held.length).toBe(raw.filter((_,i)=>i%17===d&&i%5===0).length);
      expect(partition.ready.length).toBe(raw.filter((_,i)=>i%17===d&&i%5!==0).length);
    }
  });
});


describe('Planner decisions and daily updates',()=>{
  it('distinguishes US and Indian dates and never changes ISO dates',()=>{
    const list=grid('Appointments',[['Booking ID','Appointment date'],['T1','03/04/2027'],['T2','2027-12-31']]);
    const p=proposePlan([list],zone);
    expect(needsDateOrder(list,p.fields)).toBe(true);
    expect(buildPlan([list],{...p,dateOrder:'mdy'}).jobs.map(j=>j.date)).toEqual(['2027-03-04','2027-12-31']);
    expect(buildPlan([list],{...p,dateOrder:'dmy'}).jobs.map(j=>j.date)).toEqual(['2027-04-03','2027-12-31']);
  });
  it('answers business questions from the confirmed note and asks only for relevant missing fields',()=>{
    const raw=[grid('Workshop',[['Job ID','Due'],['B01',date]])];
    const model={...proposePlan(raw,zone),context:'We tune bikes.'};
    const jobs=buildPlan(raw,model).jobs;
    const reply=answerPlan(jobs,model,date,'What do you know about my business?',undefined,now);
    expect(reply.message).toContain('We tune bikes.');
    expect(reply.message).toContain('status column');
    expect(answerPlan(jobs,model,date,'Where are we going?',undefined,now).rows).toHaveLength(0);
  });
  it('uses exact dates from the question even if AI misreads them and refuses unknown lookups',()=>{
    expect(query('Anything lined up tomorrow?').rows[0].id).toBe('G18');
    expect(query('What lies ahead today?',{intent:'schedule',when:'tomorrow'}).rows.map(j=>j.id)).toEqual(['G22']);
    expect(query('Where is Z99?').rows).toHaveLength(0);
    expect(query('Where is Oliver?').rows).toHaveLength(0);
    expect(query('Orders for January 16').rows).toHaveLength(0);
    expect(query('Which payments need checking?').rows.map(j=>j.id)).toEqual(['G17','G19']);
    expect(dailyBrief(projected,date)).toContain('G17');
    expect(dailyBrief(projected,date)).toContain('9 am');
    expect(dailyBrief(projected.filter(j=>j.id==='G18'),date)).toContain('11:15');
    expect(query('Where are we going?').message).toContain('North');
  });
  it('fills a missing count, destination or time only in the plan and retains other checks',()=>{
    const data=[grid('Work',[['Run','Due','Ordered','Printed','Time','Area'],['R1',date,'80','','','']])];
    const p=proposePlan(data,zone);
    const run=(r:Record<string,string>)=>buildPlan(data,{...p,reviews:[{row:2,...r}]}).jobs[0];
    expect(run({}).state).toBe('held');
    expect(run({made:'20'}).state).toBe('held');
    const filled=run({made:'20',time:'14:30',place:'West'});
    expect(filled.remaining).toBe(60);expect(filled.state).toBe('open');
    expect(filled.source.cells[3]).toBe('');
    for(const changes of [{made:'81'},{made:'-1'},{time:'99:09'},{ordered:'81'},{date:'2027-01-15'}])expect(()=>run(changes as Record<string,string>)).toThrow();
    expect(answerPlan([filled],p,date,'What’s left to make?',undefined,now).rows[0].remaining).toBe(60);
  });
  it('previews an approval list, retaining unrelated completions and revoking stale checks',()=>{
    const records=grid('Print',[['Run','Due','Proof ID'],['R1',date,'P1'],['R2',date,'P2'],['R3',date,'P3']]);
    const headers=['Proof ID','Signoff'];
    const a=newArchive([records,grid('Proofs',[headers,['P1','Approved'],['P2','Approved']])]);
    a.plan=proposePlan(a.tables,zone);
    a.plan.reviews=[{row:2,done:true},{row:3,done:true}];
    const after=updateWorkList(a,1,grid('Proofs',[headers,['P2','Rejected'],['P1','Approved'],['P3','Approved']]));
    expect(after.diff.added).toEqual(['P3']);
    expect(after.reset).toBe(1);
    expect(after.projection.jobs.map(j=>j.state)).toEqual(['done','held','open']);
    expect(a.plan.reviews).toHaveLength(2);
    expect(()=>updateWorkList(a,1,grid('Proofs',[headers,['X','Approved']]))).toThrow(/overlap/);
    expect(()=>updateWorkList(a,1,grid('Proofs',[headers,['P1','Approved'],['p1','Rejected']]))).toThrow(/unique/);
    const removed=updateWorkList(a,1,grid('Proofs',[headers,['P1','Approved']]));
    expect(removed.reset).toBe(2);
  });
  it('quarantines unfamiliar stages, retains unmodified work and resets changed collection decisions',()=>{
    const a=newArchive(sheets);
    a.plan={...plan,reviews:[{row:2,noCollection:true,noteChecked:true},{row:3,done:true}]};
    const next=structuredClone(jobs);
    next.rows[0].cells[5]='990';
    next.rows[0].cells[7]='Escalation';
    const {next:archive,projection}=updateWorkList(a,0,next);
    expect(archive.plan?.reviews).toEqual([{row:3,done:true}]);
    expect(projection.jobs.find(j=>j.id==='G17')?.state).toBe('held');
    expect(archive.plan?.stages.find(s=>s.label==='Escalation')?.kind).toBe('pause');
  });
});

describe('Owner rehearsal across independent lists',()=>{
  it('keeps blanks, stale approvals, exceptions and conflicting receipts out of open work',()=>{
    // Generate the expected category independently of the planner, before ingesting either file.
    // Overlapping IDs in different businesses must not carry over their decisions.
    const headers=[
      ['Order ID','Delivery date','Recipient','Status','Area'],
      ['Booking ID','Appointment date','Client','Stage','Location'],
      ['Ticket ID','Due date','Customer','Work status','Address'],
      ['Job ID','Pickup date','Name','Job status','Pickup location']
    ];
    for(const [i,columns] of headers.entries()){
      const main=[[...columns,'Time','Collect','Instructions']];
      const log=[[columns[0],'Payment status','Reference']];
      const expected=new Map<string,string>();
      for(let n=0;n<750;n++){
        const id='W'+String(n).padStart(4,'0'),kind=(n+3*i)%10;
        const scheduled=addDays(date,n%15);
        main.push([id,scheduled,'Client '+n,kind===7?'Completed':kind===8?'Paused':'Booked',
          kind===5?'':'Area '+n%7,kind===4?'28:72':'11:00',kind===1||kind===6?'₹1,200':kind===9?'':'0',
          kind===1?'Gift. Already paid on the other phone.':'']);
        if(kind!==2)log.push([id,kind===6?'Unpaid':'Paid','Example '+n]);
        if(kind===3)log.push([id,'Unpaid','Conflict '+n]);
        expected.set(id,kind===7?'done':kind===0||kind===6?'open':'held');
      }
      const input=[grid('Schedule',readDelimited(main.map(r=>r.join('\t')).join('\n'),'\t')),
        grid('Receipts',readDelimited(log.map(r=>r.join(',')).join('\n'),','))];
      const p=proposePlan(input,zone);
      const {jobs}=buildPlan(input,p);
      expect(jobs.map(j=>[j.id,j.state]).sort()).toEqual([...expected].sort());
      const issue=jobs.find(j=>j.issues.some(f=>f.kind==='payment')&&j.note)!;
      expect(issue.support[0]).toMatchObject({name:'Receipts',role:'payment',table:1,value:'Paid'});
      const corrected=buildPlan(input,{...p,reviews:[{row:issue.source.row,noCollection:true,noteChecked:true}]});
      expect(corrected.jobs.find(j=>j.id===issue.id)?.state).toBe('open');
      expect(buildPlan(input,p).jobs.find(j=>j.id===issue.id)?.state).toBe('held');
    }
  });
});
