import {describe,it,expect} from 'vitest';
import {fit,classifier} from '../src/business/fitLocal';
import {appendRecords,correct,evaluate,Grid,headerRow,inspectTables,keepColumns,newArchive,scoreRow,startTraining,suggestTask,validateGrids,toggleWatch,watchList} from '../src/business/discovery';
import {decide,Memory,study} from '../src/business/studio';

const today='2028-02-29';
function grid(name:string,cols:string[],rows:string[][]):Grid{
  return {title:name,headers:cols,rows:rows.map((cells,i)=>({row:i+2,cells}))};
}
function assets(){
  return grid('Intake',['Asset ID','Issue','Queue'],[
    ['001','scratch','Paint'],['002','scratch','Paint'],['003','scratch','Paint'],
    ['004','crack','Frame'],['005','crack','Frame'],['006','crack','Frame'],['007','scratch','']
  ]);
}
const task={table:0,inputs:[1],target:2};
describe('Local training is a fitted classifier, not a row cache',()=>{
  it('suspends a watch after contradictory evidence and never changes the source',()=>{
    const a=startTraining(newArchive([assets()]),task);
    const draft=watchList(a).find(w=>w.label==='Paint')!;
    expect(draft.open).toEqual([8]);
    const b=toggleWatch(a,draft);
    const c=appendRecords(b,0,grid('Added',assets().headers,[['009','scratch chip','']]));
    expect(watchList(c)[0]).toMatchObject({enabled:true,eligible:true,open:[8,9]});
    expect(c.tables[0].rows.at(-1)?.cells[2]).toBe('');
    expect(watchList(correct(c,{row:2,label:'Frame'}))[0]).toMatchObject({enabled:true,eligible:false});
    expect(()=>toggleWatch(a,{...draft,label:'Invented'})).toThrow();
  });
  it('changes an unseen prediction, then restores the exact parameters when labels are reverted',()=>{
    const source=assets(),a=startTraining(newArchive([source]),task);
    const novel=['new-id','scratch corner',''];
    expect(a.model?.rounds).toBeGreaterThan(0);
    expect(scoreRow(a,novel)?.label).toBe('Paint');
    const b=correct(correct(a,{row:2,label:'Frame'}),{row:3,label:'Frame'});
    expect(b.model?.samples).toBe(6);
    expect(b.model?.weights).not.toEqual(a.model?.weights);
    expect(scoreRow(b,novel)?.label).toBe('Frame');
    expect(scoreRow(b,['id','invisible',''])).toBeNull();
    expect(b.tables[0]).toEqual(source);
    expect(scoreRow(JSON.parse(JSON.stringify(b)),novel)?.label).toBe('Frame');
    const undone=correct(correct(b,{row:2,label:''}),{row:3,label:''});
    expect(undone.model).toEqual(a.model);
    expect(undone.changes.length).toBe(4);
  });
  it('does not suggest without contrasting classes or when all signals are unknown',()=>{
    const only=fit(Array.from({length:12},()=>({features:['color:red'],label:'A'})));
    expect(classifier(only)(['color:red'])).toBeNull();
  });
});

describe('Discovery without delivery fields',()=>{
  it('discovers a ticket-to-events link, flags one orphan and never invents an event order',()=>{
    const log=grid('Movement',['Asset ID','Stage','Date'],[
      ['001','Filed','2028-02-26'],['001','Closed','2028-02-29'],['002','Closed','2028-02-28'],['002','Filed','2028-02-22'],
      ['003','Filed','2028-02-27'],['003','Closed','2028-02-27'],['004','Filed','2028-02-28'],['4','Filed','2028-02-28']]);
    const report=inspectTables([assets(),log],today);
    expect(report.links).toMatchObject([{from:1,to:0,field:0,matches:7,missing:[9]}]);
    expect(report.flows[0]).toMatchObject({trajectories:2,ambiguous:1,steps:[{from:'Filed',to:'Closed',count:2,total:2,rows:[2,3]}]});
    expect(suggestTask(report.profiles)?.target).toBe(2);
    const ambiguous=assets();
    ambiguous.rows[1].cells[0]='001';
    expect(inspectTables([ambiguous,log],today).links).toEqual([]);
  });
  it('does not import an excluded private column or accept an unsupported formula',()=>{
    const raw=[['a note'],['Device','Queue','Contact'],['bike','frame','PRIVATE'],[],['car','paint','PRIVATE']];
    expect(headerRow(raw)).toBe(1);
    const t=keepColumns('Repairs',raw,1,[0,1]);
    expect(JSON.stringify(t)).not.toContain('PRIVATE');
    expect(t.rows[1].row).toBe(5);
    expect(()=>keepColumns('X',[['A'],[null]],0,[0])).toThrow();
    expect(()=>validateGrids([{...t,headers:[' a','A ']}])).toThrow();
  });
  it('keeps training and testing feature groups apart and validates appended columns',()=>{
    const rows=Array.from({length:24},(_,i)=>['T-'+i,'fault '+String.fromCharCode(97+i%12),i%2?'A':'B']);
    const g=grid('Items',['Ticket ID','Text','Decision'],rows);
    const a=startTraining(newArchive([g]),task);
    expect(evaluate(a)).toMatchObject({groups:12,test:6,train:18});
    const plus=appendRecords(a,0,grid('New',g.headers,[['T-32','fault z','B'],['T-33','fault x','']]));
    expect(plus.model?.samples).toBe(25);
    expect(plus.tables[0].rows[24].row).toBe(26);
    expect(()=>appendRecords(a,0,{...g,headers:[...g.headers].reverse()})).toThrow(/Column/);
    expect(()=>startTraining(newArchive([g]),{...task,inputs:[0]})).toThrow();
    expect(()=>startTraining(newArchive([g]),{...task,inputs:[2]})).toThrow();
    const leak=grid('Leak',['Ticket ID','Forecast','Decision'],rows.map(([id,,v])=>[id,v,v]));
    expect(()=>startTraining(newArchive([leak]),task)).toThrow(/copies/);
  });
  it('can start with no existing target labels and predict a new Hindi work order',()=>{
    const g=grid('Help',['Request'],[['बत्ती खराब'],['बत्ती बुझी'],['पानी बंद'],['पानी कम']]);
    let a=startTraining(newArchive([g]),{table:0,target:-1,inputs:[0]});
    expect(scoreRow(a,['बत्ती'])).toBeNull();
    for(const [i,label] of ['विद्युत','विद्युत','जल','जल'].entries())a=correct(a,{row:i+2,label});
    expect(scoreRow(a,['बत्ती'])?.label).toBe('विद्युत');
    expect(scoreRow(a,['पानी'])?.label).toBe('जल');
    expect(()=>correct(a,{row:3,label:'  '})).toThrow();
    expect(()=>correct(a,{row:1,label:'unknown'})).toThrow();
  });
  it('finds numeric exceptions, gaps and elapsed dates without treating zero as empty',()=>{
    const t=grid('Invoices',['Value','Due date','Status'],[0,1,2,3,4,5,6,7,200].map((v,i)=>
      [String(v),i<2?'2028-02-28':i===2?'':today,i===0?'Paid':'Open']));
    const result=inspectTables([t],today);
    expect(result.findings).toMatchObject([{rows:[10]},{rows:[4]},{rows:[3]}]);
  });
});

describe('Advisory corrections in the recurring workspace',()=>{
  it('learns only from reviewed patterns and cannot approve a similar customer',()=>{
    const ids=['A','B','C','D','E','F','G'];
    let m:Memory={history:[],data:{tables:[
      {role:'register',title:'Subscribers',facts:ids.map((id,i)=>({row:i+2,id,name:'Sample '+id,
        status:'Active',zone:i<3||id==='G'?'North':'East'}))},
      {role:'visits',title:'Visits',facts:ids.flatMap((id,i)=>['2028-02-08','2028-02-15','2028-02-22']
        .map((date,j)=>({row:3*i+j+2,id,date,slot:i<3||id==='G'?'9 am':'7 pm'})))}
    ]}};
    for(const id of ids.slice(0,6)){
      m=decide(m,today,{key:id+':2',choice:'approve',slot:id<'D'?'10 am':'6 pm',reason:'checked'});
    }
    const s=study(m,today);
    expect(s.patterns.find(p=>p.who.id==='G')?.time?.label).toBe('10 am');
    expect(s.due.map(p=>p.who.id)).not.toContain('G');
    expect(m.learners?.time?.samples).toBe(6);
    const corrected=decide(m,today,{key:'A:2',choice:'dismiss',slot:'',reason:'not requested'});
    expect(corrected.learners?.action.samples).toBe(6);
    expect(corrected.learners?.time?.samples).toBe(5);
    expect(decide(corrected,today,{key:'A:2',choice:'reset',slot:'',reason:'undo'}).learners?.action.samples).toBe(5);
  });
});
