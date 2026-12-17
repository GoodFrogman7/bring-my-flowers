import {describe,it,expect} from 'vitest';
import {mapSheet,discover,guess,cleanDataset,safeSuggestion,isoDay,service,Table,readLabels,plausible} from '../src/business/studioImport';
import {study,decide,insight,makePlan,refresh,Memory} from '../src/business/studio';
import {addDays} from '../src/business/dates';
import {dispatchCheck} from '../src/business/dispatchCheck';

const target='2028-02-29';
function table(name:string,grid:string[][]){
  const m=discover(grid,name);
  return mapSheet(grid,m.at,m.role,m.mapping,name);
}
function input(){
  const p=table('People',[['Title'],['Member ID','Name','Status','Zone','Balance','Phone'],
    ['007','Asha','Active','South','500','PRIVATE'],['7','Sara','Hold','East','99','OTHER'],['Z','Sun','Active','West','0','']]);
  const v=table('Laundry',[['ID','pickup date','Time','collect'],...['07','14','21'].map(n=>['007',addDays(target,-Number(n)),'9 am','250']),
    ['7',target,'2 pm','150'],['Z',target,'1 pm','0']]);
  const f=table('Feedback',[['Code','Date','Received','Note'],['007','22/02/2028','0','Short report'],['K',target,'50','Unknown']]);
  return {tables:[p,v,f]};
}
const start=()=>refresh(null,input());
const accept=(m:Memory,slot='11 am')=>decide(m,target,{key:'007:2',choice:'approve',slot,reason:'Customer confirmed'});

describe('Business Studio · source projection',()=>{
  it('uses the strongest header, retains original row references and strips unselected fields',()=>{
    const book=input();
    expect(book.tables.map(t=>t.role)).toEqual(['register','visits','feedback']);
    expect(book.tables[0].facts[0]).toMatchObject({row:3,id:'007',zone:'South'});
    expect(JSON.stringify(book)).not.toContain('PRIVATE');
    expect(guess(['ग्राहक आईडी','नाम','बकाया','Balance','Time'])).toEqual({id:0,name:1,slot:4});
    expect(service('सक्रिय')).toBe('active');
  });
  it('validates model suggestions before showing them',()=>{
    const headers=['Service day','Account number','Pickup time','Cash to collect','Instructions'];
    expect(readLabels({c0:'id',c1:'date',c2:'zone',c3:'slot',c4:'collect'},'visits',headers)).toEqual({});
    expect(readLabels({c0:'date',c1:'id',c2:'slot',c3:'ignore',c4:'note'},'visits',headers)).toEqual({date:0,id:1,slot:2,note:4});
    const sample=[headers,[target,'007','9 am','100','Call first']];
    expect(plausible(sample,0,0,'id')).toBe(false);
    expect(plausible(sample,0,1,'date')).toBe(false);
    expect(plausible(sample,0,0,'date')).toBe(true);
    expect(plausible(sample,0,3,'collect')).toBe(false);
    expect(safeSuggestion({id:1,name:2,status:0},'register',2)).toEqual({id:0,name:1});
    for(const fake of [{id:9},{id:2,name:2},{received:1},{name:'name'},{id:1.4}])
      expect(()=>safeSuggestion(fake,'register',3)).toThrow();
  });
  it('refuses ambiguous money, formulas, duplicate column picks and duplicate source names',()=>{
    expect(()=>mapSheet([['ID','Date','Collect'],['07',target,null]],0,'visits',{id:0,date:1,collect:2},'Draft')).toThrow(/row 2/);
    expect(()=>table('Draft',[['ID','Date','Collect'],['07',target,'10-20']])).toThrow(/row 2/);
    expect(()=>mapSheet([['ID'],['07']],0,'register',{id:0,name:0},'Accounts')).toThrow();
    expect(()=>cleanDataset({tables:[...input().tables,input().tables[1]]})).toThrow();
    expect(()=>isoDay('29/02/2027')).toThrow();
  });
});

describe('Business Studio · decisions and source joins',()=>{
  it('separates services from payments and never creates a visit without approval',()=>{
    const memory=start(),s=study(memory,target);
    expect(s.patterns).toHaveLength(1);
    expect(s.patterns[0].usual).toBe('9 am');
    expect(s.issues.map(i=>i.reason)).toEqual(['Scheduled while on hold or closed','Reported amount differs from plan','Feedback without one matching visit']);
    expect(s.direct.map(r=>r.id)).toEqual(['Z']);
    expect(s.due).toEqual([]);
    const confirmed=accept(memory);
    const later=study(confirmed,target);
    expect(later.due.map(d=>d.who.id)).toEqual(['007']);
    const draft=makePlan(later,'Sample','#007 kal mat bhejna');
    const {stops,cases}=dispatchCheck(draft.roster,draft.updates);
    expect(stops).toHaveLength(2);
    expect(stops[1]).toMatchObject({id:'007',slot:'11 am',collect:''});
    expect(cases.map(c=>c.kind)).toEqual(['Change','Hold / skip']);
    expect(memory.history).toHaveLength(0);
    expect(confirmed.data).toEqual(memory.data);
    expect(insight(later,'Why #007?').text).toContain('2028-02-22');
    expect(insight(later,'#007 ka balance?').text).toContain('₹500');
    expect(insight(later,'#007 ka balance?').text).not.toContain('₹250');
    expect(insight(later,'क्या गलत है?').sources.map(r=>r.title)).toEqual(expect.arrayContaining(['Feedback','Laundry']));
    expect(insight(later,'पैसे मिल गए?').text).toContain('रसीद');
    expect(insight(later,'What repeats weekly?').sources).toHaveLength(3);
    expect(insight(later,'#007अ').sources).toHaveLength(0);
  });
  it('supports correction, dismissal, reset and a scoped refresh',()=>{
    const m=accept(accept(start()),'Noon');
    expect(study(m,target).due[0].decision?.slot).toBe('Noon');
    for(const choice of ['reset','dismiss'] as const){
      const next=decide(m,target,{key:'007:2',choice,slot:'',reason:'Not this week'});
      expect(study(next,target).due).toHaveLength(0);
      expect(next.history).toHaveLength(3);
    }
    const replacement=input();replacement.tables[0].facts[0].name='Another customer';
    const changed=refresh(m,replacement);
    expect(study(changed,target).due).toHaveLength(0);
    expect(study(refresh(changed,input()),target).due).toHaveLength(0);
    expect(study(refresh(m,input()),target).due).toHaveLength(1);
    expect(()=>decide(m,target,{key:'404:2',choice:'approve',slot:'',reason:'False'})).toThrow();
  });
  it('never overrides explicit visits and blocks duplicates or a date which already has feedback',()=>{
    const m=accept(start());
    const visit={row:9,id:'007',date:target,slot:'2 pm',collect:'0'};
    m.data.tables[1].facts.push(visit);
    expect(study(m,target).due).toHaveLength(0);
    expect(study(m,target).direct.find(r=>r.id==='007')?.slot).toBe('2 pm');
    m.data.tables[2].facts.push({row:10,id:'007',date:target,received:'0'});
    expect(study(m,target).direct.map(v=>v.id)).toEqual(['Z']);
    m.data.tables[1].facts.push({...visit,row:10});
    expect(study(m,target).issues.some(i=>i.reason.includes('Multiple visits'))).toBe(true);
  });
  it('cannot learn from one date repeated, unknown status, gaps or dates after the cutoff',()=>{
    const paused=start();
    paused.data.tables[2].facts[0].note='kal phool mat bhejna';
    expect(study(paused,target).patterns).toHaveLength(0);
    for(const status of ['Hold','Cancelled','???','']){
      const m=start();m.data.tables[0].facts[0].status=status;
      expect(study(m,target).patterns).toHaveLength(0);
    }
    for(const days of [-14,-28,0,7]){
      const m=start();m.data.tables[1].facts[0].date=addDays(target,days);
      expect(study(m,target).patterns).toHaveLength(0);
    }
  });
});

describe('calendar boundaries · synthetic stress',()=>{
  it('only proposes an approved, active, current, missing visit in 504 combinations',()=>{
    // A dated source, duplicate, missing week, hold and feedback are independent vetoes.
    const base=['2027-12-28','2028-02-26','2028-03-28'];
    let total=0;
    for(const first of base)for(let i=0;i<7;i++)for(const status of ['Active','Hold','Closed']){
      for(const alternate of ['normal','explicit','duplicate','feedback','missing','pause','status-change','unapproved']){
        const day=addDays(first,i);
        const visits:Table={role:'visits',title:'Bookings',facts:[21,14,7].map((ago,j)=>({
          row:j+2,id:'007',date:addDays(day,-ago),slot:'12 pm',collect:'125.25'}))};
        const tables:Table[]=[{role:'register',title:'Member',facts:[{row:2,id:'007',name:'A',status:'Active'}]},visits];
        const initial=refresh(null,{tables});
        const key='007:'+new Date(day+'T00:00:00Z').getUTCDay();
        const agreed=alternate==='unapproved'?initial:decide(initial,day,{key,choice:'approve',slot:'1 pm',reason:'Confirmed'});
        if(alternate==='explicit')visits.facts.push({row:5,id:'007',date:day});
        if(alternate==='duplicate')visits.facts.push({...visits.facts[0],row:5});
        if(alternate==='missing')visits.facts.shift();
        if(alternate==='feedback')tables.push({role:'feedback',title:'Response',facts:[{row:2,id:'007',date:day,note:'Check'}]});
        if(alternate==='pause')visits.facts[1].note='इस बार मत भेजना';
        if(alternate==='status-change')tables[0].facts[0].name='Different';
        tables[0].facts[0].status=status;
        const result=study(refresh(agreed,{tables}),day);
        expect(result.due.length).toBe(Number(alternate==='normal'&&status==='Active'));
        expect(result.direct.length).toBe(Number(alternate==='explicit'&&status==='Active'));
        total++;
      }
    }
    expect(total).toBe(504);
  });
});
