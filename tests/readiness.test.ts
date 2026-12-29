import {describe,it,expect} from 'vitest';
import * as XLSX from 'xlsx';
import {compareDeliverySheets,parseDeliveryBytes} from '../src/business/sheetTables';
import {readDelimited} from '../src/business/dayImport';
import {keepColumns,headerRow,newArchive,appendRecords} from '../src/business/discovery';
import {runQueue,operate,Rule,choices} from '../src/business/workQueue';
import {refreshRecords,reviewRefresh,undoRefresh} from '../src/business/refresh';

const headings=['SKU','Stock','Min','Stage','Approval status'];
const grid=(rows:string[][])=>keepColumns('Stock',[headings,...rows],0,[0,1,2,3,4]);
const sample=['A','1','4','Open','Approved'];
const stock:Rule={table:0,id:0,kind:'stock',value:1,limit:2,status:3,stage:'Open',team:'Review'};
const enable=()=>operate(newArchive([grid([sample])]),{event:'enable',rule:stock});
const check=(a:ReturnType<typeof enable>)=>runQueue(a,a.routines![0],'2028-02-29',1);

describe('readiness regressions from adversarial operating days',()=>{
  it('holds uncertainty, explicit stops, hidden formatting and unseen secondary permissions',()=>{
    const flags=['Pending review','Not approved','Failed','On hold','Cancelled','रद्द','Rejected','Unverified','Novel state','STOP','Do not release','Re\u200Bjected','No','Denied','Suspended','Denied by owner','TBD','??','Approved?','Approved？','-Approved','✔Approved?!',''];
    const a=appendRecords(enable(),0,grid(flags.map((v,i)=>['R'+i,'1','4','Open',v])));
    const q=check(a);
    expect(q.active).toEqual([2]);
    expect(q.held.flatMap(g=>g.rows)).toHaveLength(flags.length);
    expect(()=>operate(a,{event:'done',number:1,row:3})).toThrow();
  });
  it('does not present unambiguous stop words as executable stages',()=>{
    const states=['Open','Pending','STOP','Not approved','Denied','रद्द','Re\u200Bjected','Not cleared','do not proceed','Failed'];
    expect(choices(grid(states.map((v,i)=>['B'+i,'3','4',v,'Approved'])),3)).toEqual(['Open','Pending']);
  });
  it('requires a positive supporting status, even with a matching reference',()=>{
    const order=keepColumns('Jobs',[['Task','Stage','Proof'],['X','Open','K']],0,[0,1,2]);
    const proof=(value:string)=>keepColumns('Proofs',[['Key','Signoff','Release status'],['K','Approved',value]],0,[0,1,2]);
    const rule:Rule={...stock,kind:'custom',status:1,value:-1,limit:-1,workflow:{task:'Check run',all:[],link:{table:1,field:2,key:0,verify:1,expected:'Approved'}}};
    const a=operate(newArchive([order,proof('Clear')]),{event:'enable',rule});
    expect(check(a).active).toEqual([2]);
    for(const state of ['Review pending','Not cleared','Unexpected','Verification failed','Rejected']){
      const b=refreshRecords(a,1,proof(state),0,0);
      expect(check(b).active).toEqual([]);
      expect(check(b).held[0].rows).toEqual([2]);
    }
  });
  it('never loses the header or shifts fields on ragged delimited data',()=>{
    for(const row of ['B,1,4,Open,Approved,Blocked','B,1,4,Open']){
      const raw=readDelimited([headings.join(','),row,'A,1,4,Open,Approved'].join('\n'),',');
      expect(headerRow(raw)).toBe(0);
      expect(()=>keepColumns('Stock',raw,0,[0,1,2,3,4],true)).toThrow(/row 2/i);
    }
    const shifted=[['Ref','Q1','Q2'],['X','Spin','One','Extra'],['Y','Four','Two','Extra']];
    expect(headerRow(shifted)).toBe(0);
    expect(()=>keepColumns('X',shifted,0,[0,1,2])).toThrow();
    expect(()=>grid([sample,headings])).toThrow(/header/i);
  });
  it('keeps quoted separators, leading zeros, gaps and legitimate sparse Excel cells',()=>{
    const raw=readDelimited('\uFEFFID,Note,Qty\r\n001,"Fragile, ""blue""",1\r\n\r\n1,Normal,2',',');
    const rows=keepColumns('Batch',raw,0,[0,1,2],true).rows;
    expect(rows.map(r=>r.row)).toEqual([2,4]);
    expect(rows[0].cells).toEqual(['001','Fragile, "blue"','1']);
    expect(keepColumns('Sparse',[['Code','Qty'],['T1']],0,[0,1]).rows[0].cells[1]).toBe('');
  });
  it('recovers a duplicate import with explicit retirement and does not inherit an old completion',()=>{
    const a=operate(enable(),{event:'done',number:1,row:2});
    const b=appendRecords(a,0,grid([sample,['','1','4','Open','Approved']]));
    expect(check(b).active).toEqual([]);
    const clean=grid([sample]),preview=reviewRefresh(b,0,clean,0);
    expect(preview.removed).toHaveLength(3);
    expect(preview.added).toEqual(['A']);
    expect(()=>refreshRecords(b,0,clean,0,0)).toThrow();
    const repaired=refreshRecords(b,0,clean,0,3);
    expect(check(repaired).active).toEqual([5]);
    expect(check(repaired).finished).toEqual([]);
    expect(check(undoRefresh(repaired))).toEqual(check(b));
    expect(()=>reviewRefresh(b,0,grid([sample,sample]),0)).toThrow();
  });
  it('checks sign-offs even if the header lacks "status" and distinguishes lookup keys',()=>{
    for(const h of ['Approval','Owner signoff','Sign-off','Manager authorization','अनुमति']){
      const t={...grid([sample,['B','1','4','Open','Awaiting']]),headers:[...headings.slice(0,4),h]};
      const enabled=operate(newArchive([t]),{event:'enable',rule:stock});
      expect(check(enabled).active).toEqual([2]);
      expect(check(enabled).held[0].rows).toEqual([3]);
      expect(choices(t,4)).toEqual(['Approved']);
      const key={...t,headers:[...headings.slice(0,4),'Approval ID']};
      expect(check(operate(newArchive([key]),{event:'enable',rule:stock})).active).toEqual([2,3]);
    }
  });
  it('holds an old unsafe stage even if an earlier version saved it',()=>{
    const a=newArchive([grid([['X','3','4','Rejected','Clear']])]);
    const q=runQueue(a,{...stock,stage:'Rejected'},'2028-02-29');
    expect(q.active).toEqual([]);
    expect(q.held[0].rows).toEqual([2]);
  });
  it('reaches both table limits without truncating IDs or accepting an extra record',()=>{
    const headers=[...headings,...Array.from({length:10},(_,i)=>'Field '+i)];
    const raw=Array.from({length:10000},(_,i)=>[String(i).padStart(5,'0'),String(i%5),'1','Open','Clear',...Array(10).fill('X')]);
    const cols=headers.map((_,i)=>i);
    const t=keepColumns('Busy counter',[headers,...raw],0,cols,true);
    const archive=operate(newArchive([t]),{event:'enable',rule:stock});
    expect(check(archive).active).toHaveLength(4000);
    expect(check(archive).other).toBe(6000);
    expect(archive.tables[0].rows.at(-1)?.cells[0]).toBe('09999');
    expect(()=>appendRecords(archive,0,{...t,rows:t.rows.slice(0,1)})).toThrow();
    expect(()=>newArchive([{...t,headers:[...headers,'One more'],rows:t.rows.map(r=>({...r,cells:[...r.cells,'X']}))}])).toThrow(/150,000/);
    expect(archive.tables[0].rows).toHaveLength(10000);
  });
  it('rejects partial or renamed snapshots and keeps the last working version',()=>{
    const a=operate(enable(),{event:'done',number:1,row:2});
    const before=JSON.stringify(a);
    const incoming=grid([['B','1','4','Open','Approved']]);
    expect(()=>refreshRecords(a,0,incoming,0,0)).toThrow();
    expect(()=>reviewRefresh(a,0,{...incoming,headers:['SKU','Supply','Min','Stage','Approval status']},0)).toThrow();
    expect(JSON.stringify(a)).toEqual(before);
    expect(check(a).finished).toEqual([2]);
  });
  it('does not leave an apparent clean twin active beside an invisible ID variant',()=>{
    const b=appendRecords(enable(),0,grid([['A\u200b','2','5','Open','Approved']]));
    expect(check(b).active).toEqual([]);
    expect(check(b).held[0].rows).toEqual([2,3]);
  });
});

function paired(rows:unknown[][],reviewHeaders?:string[]) {
  const book=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([['ID','Name','Collect','Notes','Notes','Staff comment','निर्देश','At counter','हिदायत'],...rows]);
  XLSX.utils.book_append_sheet(book,sheet,'Test');
  const bytes=XLSX.write(book,{bookType:'xlsx',type:'buffer'});
  const read=(path:string)=>parseDeliveryBytes(bytes,{path,filename:path,sizeBytes:bytes.length,modifiedUtc:'',sha256:''},{date:'2028-02-29'});
  return compareDeliverySheets(read('A.xlsx'),read('B.xlsx'),{crossIdCandidates:false,reviewHeaders});
}
describe('payment instructions are evidence, never a receipt',()=>{
  it('retains orphaned notes, repeated IDs and unknown languages for manual review',()=>{
    const result=paired([
      ['001','Example',50,'','Ne rien demander'],
      ['002','Example',50,'','','Blue'],
      ['002','Example',50,'','','','गेट पर रुकना'],
      ['','','','Owner note'],
      ['','',500],
      ['003','Example',25],
    ]);
    expect(result.instructionRows).toEqual({staff:[2,3,4,5],bot:[2,3,4,5]});
    expect(result.metrics).toMatchObject({staffRows:6,missingIdStaffRows:2,duplicateIdGroups:1});
    expect(result.collectionSummary.staffTotal).toBe(75);
    expect(result.uniqueIdPairs[0].collectionReview).toEqual([]);
  });
  it('lets an owner specify unusual column names and refuses misspellings',()=>{
    const data=[['X','Example',80,'','','','','Collect 100'],['Y','Example',60,'','','','','','नकद नहीं']];
    const normal=paired(data);
    expect(normal.instructionRows.staff).toEqual([]);
    const customized=paired(data,['AT counter','हिदायत']);
    expect(customized.instructionRows).toEqual({staff:[2,3],bot:[2,3]});
    expect(customized.collectionSummary).toEqual(normal.collectionSummary);
    expect(()=>paired(data,['at couner'])).toThrow(/heading/);
  });
  it('checks two conflicting clauses and disputed amounts without changing totals',()=>{
    const result=paired([
      ['01','A',0,'Do not collect. But collect 900 later'],
      ['02','B',0,'Collect ₹0.00'],
      ['03','C',500,'Take ₹850'],
      ['04','D',0,'Collect 0.50'],
      ['05','E',0,'Collect 0'],
      ['06','F',1200,'','','','पैसे मत लेना'],
    ]);
    expect(result.uniqueIdPairs.map(p=>p.collectionReview)).toEqual([
      ['cash-instruction'],[],['cash-instruction'],['cash-instruction'],[],['no-collection']]);
    expect(result.collectionSummary.staffTotal).toBe(1700);
  });
});
