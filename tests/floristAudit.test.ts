import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as XLSX from 'xlsx';
import { openDb, BusinessDb } from '../src/business/db';
import { deliveryWorkbook, dueRows, importedHistory } from '../src/business/delSheet';
import { importMaster } from '../src/business/importMaster';
import { autoRenewDueSubscriptions, createNextCycle } from '../src/business/renewal';
import { preparationSnapshot, enableAssistedReview, finalizeSheet } from '../src/business/preparation';
import { normalizeCustomerId, parseRestrictions, serialToDate, deliveryStatusString } from '../src/business/parse';
import { auditPlans, makeReviewDraft, overlap, selectPlans } from '../src/business/planAudit';

let db: BusinessDb, dir: string;
const date = '2026-07-10';
const booked = '2026-07-09';
function write(name: string, tab: string, grid: unknown[][]) {
  const file = path.join(dir,name);
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(grid),tab);
  XLSX.writeFile(wb,file);
  return file;
}
function order(id:string,day=date,kind='Bouquet') {
  const row=Array(63).fill('');
  Object.assign(row,{0:kind,1:booked,6:id,7:'Fictional recipient',10:'Synthetic test address',13:'Friday',
    15:1000,16:kind==='Bouquet'?1000:250,17:'Sample',19:'Pending',20:1000,32:day});
  return row;
}
function master(...rows:string[][]) {
  return write('master.xlsx','MASTER',[['Active','Date'],...rows]);
}
function blocked(day=date) {
  enableAssistedReview(db);
  const snap=preparationSnapshot(db,day);
  expect(snap.blockers.length).toBeGreaterThan(0);
  expect(()=>finalizeSheet(db,day,snap.token)).toThrow('Correct the draft');
  const tab=deliveryWorkbook(db,day).workbook.Sheets.Status;
  expect(XLSX.utils.sheet_to_csv(tab)).toContain('Requires correction');
}
beforeEach(()=>{
  dir=fs.mkdtempSync(path.join(os.tmpdir(),'bmf-replay-'));
  db=openDb(':memory:');
});
afterEach(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});

describe('Master snapshot and draft controls',()=>{
  it('keeps M IDs separate from ordinary numbers, including leading zeros',()=>{
    expect(normalizeCustomerId(' m0034 ')).toBe('M0034');
    expect(normalizeCustomerId('Manager')).toBe('');
    importMaster(db,master(order('M0034',date,'Active'),order('0034',date,'Active')),{asOf:date});
    expect(dueRows(db,date).map(r=>r.id).sort()).toEqual(['0034','M0034']);
  });
  it('retains historical dates independently from current flags without reactivating a hold',()=>{
    importMaster(db,master(order('100',date,'Hold')),{asOf:'2026-07-11'});
    expect(importedHistory(db,date,'2026-07-11').map(r=>r.id)).toEqual(['100']);
    expect(dueRows(db,date)).toEqual([]);
    expect(()=>importedHistory(db,date,date)).toThrow(/before/);
  });
  it('quarantines both rows of a reused bouquet ID and keeps the source intact',()=>{
    const f=master(order('B007'),order('B007','2026-07-11'));
    const bytes=fs.readFileSync(f);
    const info=importMaster(db,f,{asOf:date});
    expect(info.skippedRows).toBe(2);
    expect(dueRows(db,date)).toHaveLength(0);
    blocked();blocked('2026-07-11');
    expect(fs.readFileSync(f)).toEqual(bytes);
  });
  it('does not finalize an inferred bouquet date',()=>{
    importMaster(db,master(order('B5','')),{asOf:date});
    expect(dueRows(db,date)).toHaveLength(1);
    blocked();
  });
  it('requires review for invalid, conflicting or reversed dates',()=>{
    const row=order('B1');row[33]='2026-07-12';
    const x=importMaster(db,master(row,order('B2','2026-07-05'),order('B3','2026-02-29')),{asOf:date});
    expect(x.oneTimeOrders).toBe(0);expect(x.skippedRows).toBe(3);
    expect(serialToDate('2026-02-29')).toBe('');
    blocked();
  });
  it('keeps both rows visible but blocks a duplicated scheduled stop',()=>{
    const row=order('134',date,'Active');row[34]=date;
    importMaster(db,master(row),{asOf:date});
    expect(dueRows(db,date)).toHaveLength(2);
    blocked();
  });
  it('holds a projected amount back from the collection column',()=>{
    importMaster(db,master(order('555',date,'Active')),{asOf:'2026-07-11'});
    autoRenewDueSubscriptions(db,'2026-07-11');
    const row=dueRows(db,'2026-07-17')[0];
    expect(row.collect).toBe('');
    expect(row.statusString).toContain('Renewal estimate');
    expect(row.statusString).not.toMatch(/Collect \d/);
    blocked('2026-07-17');
  });
  it('keeps an explicit renewal separate and does not collect a settled amount',()=>{
    importMaster(db,master(order('555',date,'Active')),{asOf:'2026-07-11'});
    createNextCycle(db,'555','2026-07-11');
    expect(dueRows(db,'2026-07-17')[0].collect).toBe(1000);
    expect(deliveryStatusString(1,0,'COMPLETED',1000)).toContain('Collect 0');
    expect(parseRestrictions('Rose (allergy) n Lily (12/06)')).toEqual(['Rose (allergy)','Lily']);
  });
});

describe('isolated replay',()=>{
  it('exports a one-day draft with the warning tab first and never overwrites a file',()=>{
    const f=master(order('B125',''),order('M140',date,'Active'));
    const input=fs.readFileSync(f);
    const out=path.join(dir,'DRAFT-'+date+'.xlsx');
    expect(()=>makeReviewDraft(f,booked,out)).toThrow(/selected day/);
    expect(makeReviewDraft(f,date,out)).toMatchObject({date,rows:2,warnings:1});
    const book=XLSX.readFile(out);
    expect(book.SheetNames).toEqual(['Read first','Draft for comparison']);
    expect(book.Sheets['Read first'].A1.v).toContain('COMPARISON ONLY');
    expect(book.Sheets['Draft for comparison'].A1.v).toBe('ID');
    const bytes=fs.readFileSync(out);
    expect(()=>makeReviewDraft(f,date,out)).toThrow(/already exists/);
    expect(fs.readFileSync(out)).toEqual(bytes);
    expect(fs.readFileSync(f)).toEqual(input);
  });
  it('fails on conflicting copies and ignores a byte-identical copy',()=>{
    const f=write('10th July 26 Del Sheet.xlsx','Sheet1',[['ID','Name','Collect'],['B1','Test',0]]);
    fs.copyFileSync(f,path.join(dir,date+'.xlsx'));
    expect(selectPlans(dir,date,date).repeats).toBe(1);
    write(date+'.xlsx','Sheet1',[['ID','Name','Collect'],['B2','Test',0]]);
    expect(()=>selectPlans(dir,date,date)).toThrow('Conflicting');
  });
  it('keeps the owner review separate from numerical differences and omits gift notes from the audit',()=>{
    const file=master(order('B123'));
    write(date+'.xlsx','Orders',[
      ['ID','Name','Collect','Remarks'],
      ['B123','Fictional recipient',1000,'Gift. Buyer paid in full. No collection.']
    ]);
    const report=auditPlans({master:file,staff:dir,firstPlan:date,from:date,through:date});
    expect(report.days[0]).toMatchObject({paired:1,collectionChecks:1,collectionDifferences:0,reviewRows:{collectionReview:[2]}});
    expect(JSON.stringify(report)).not.toMatch(/Fictional recipient|B123|Buyer paid in full/);
  });
  it('counts every physical row, rejects time leakage and returns no customer details',()=>{
    const file=master(order('B123'));
    const options={master:file,staff:dir,firstPlan:date,from:date,through:'2026-07-11'};
    write(date+'.xlsx','Sheet1',[['ID','Name','Collect'],['B123','Fictional recipient',0],['B123','Another recipient',1]]);
    const report=auditPlans(options);
    expect(report.totals).toEqual({staff:2,draft:1,paired:0,overlap:0});
    expect(report.days[0]).toMatchObject({reviewRows:{ambiguous:[2,3],draftUnpaired:[2]}});
    expect(report.gaps).toEqual(['2026-07-11']);
    expect(JSON.stringify(report)).not.toMatch(/recipient|B123|Synthetic test address|master.xlsx/);
    expect(()=>auditPlans({...options,from:booked})).toThrow(/separate runs/);
    expect(overlap(0,0,0)).toBeNull();
  });
});
