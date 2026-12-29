import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { createHash } from 'crypto';
import { compareDeliverySheets, deliveryDateFromFilename, readDeliveryWorkbook } from '../src/business/sheetComparison';
import { runComparisonCli } from '../scripts/compare-del-sheets';
import { runRetiredAccuracyCli } from '../scripts/sheet-accuracy';

let dir:string;
const headers=['ID','Name','Ph. Number','Address','Pack','Revenue','Final Number of Delivery','Payment','Flower 1','Stick','Flower 2','Stick'];
const row=(id:unknown,name='Sample Customer',status:unknown='Pending - Collect 100',payment:unknown=100,pack:unknown=100)=>
  [id,name,'+91 90000 00001','10 Test Street',pack,pack,status,payment,'Rose',5,'Daisy',2];
const hash=(file:string)=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
beforeEach(()=>{dir=fs.mkdtempSync(path.join(os.tmpdir(),'bmf-sheet-comparison-'));});
afterEach(()=>{vi.restoreAllMocks();fs.rmSync(dir,{recursive:true,force:true});});
function fixture(name:string,rows:unknown[][],options:{prefix?:unknown[][];secondTable?:boolean}={}) {
  const book=XLSX.utils.book_new();
  const data=[...(options.prefix??[]),headers,...rows];
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(data),'Plan');
  if(options.secondTable)XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(data),'Other version');
  const file=path.join(dir,name);XLSX.writeFile(book,file);return file;
}
const compare=(bot:string,staff:string)=>compareDeliverySheets(readDeliveryWorkbook(bot,{date:'2026-09-12'}),readDeliveryWorkbook(staff,{date:'2026-09-12'}));

describe('physical rows and identity comparison',()=>{
  it('retains duplicate IDs and refuses to choose the first or last row for a pairing',()=>{
    const result=compare(fixture('bot.xlsx',[row('7','First'),row('7','Second')]),fixture('staff.xlsx',[row('7','First')]));
    expect(result.metrics).toMatchObject({botRows:2,staffRows:1,uniquelyPairedRows:0,duplicateIdGroups:1,duplicateOrAmbiguousBotRows:2,duplicateOrAmbiguousStaffRows:1});
    expect(result.duplicateIdGroups[0].botRows.map(r=>r.ref)).toEqual(['Plan!2:2','Plan!3:3']);
    expect(result.uniqueIdPairs).toEqual([]);
  });

  it('flags a cross-ID same-name candidate and exposes price conflict without merging',()=>{
    const result=compare(fixture('bot.xlsx',[row('GU-ONE','Jasmine Example','Collect 659',659,659)]),
      fixture('staff.xlsx',[row('B-OTHER',' jasmine  example ','Collect 650','',650)]));
    expect(result.metrics).toMatchObject({uniquelyPairedRows:0,rawBotOnlyIdRows:1,rawStaffOnlyIdRows:1,crossIdCandidatePairs:1,remainingBotOnlyIdRows:0,remainingStaffOnlyIdRows:0});
    expect(result.crossIdCandidates[0]).toMatchObject({status:'REVIEW_REQUIRED_NO_MERGE',evidence:{phone:'overlap',address:'equal',pack:{comparison:'different',deltaBotMinusStaff:9}}});
  });

  it('does not choose one homonymous order when there are multiple cross-ID candidates',()=>{
    const result=compare(fixture('bot.xlsx',[row('G1','Same Name'),row('G2','Same Name')]),fixture('staff.xlsx',[row('B1','Same Name')]));
    expect(result.crossIdCandidates).toHaveLength(2);
    expect(result.crossIdCandidates.every(c=>c.cardinality==='ambiguous_name_candidates')).toBe(true);
    expect(result.metrics.uniquelyPairedRows).toBe(0);
  });

  it('preserves leading zero/large string IDs and missing-ID physical rows',()=>{
    const result=compare(fixture('bot.xlsx',[row('001','Alpha'),row('9007199254740993','Bravo'),row(null,'Missing')]),
      fixture('staff.xlsx',[row('1','Alpha'),row('9007199254740992','Other')]));
    expect(result.metrics).toMatchObject({botRows:3,missingIdBotRows:1,uniquelyPairedRows:0});
    expect(result.bot.rows.map(r=>r.id)).toEqual(['001','9007199254740993',null]);
    expect(result.missingIdentity.botRows[0].ref).toBe('Plan!4:4');
  });

  it('does not merge IDs by case or internal whitespace',()=>{
    const result=compare(fixture('bot.xlsx',[row('abc','First'),row('ab  c','Second')]),
      fixture('staff.xlsx',[row('ABC','First'),row('ab c','Second')]));
    expect(result.metrics).toMatchObject({uniquelyPairedRows:0,crossIdCandidatePairs:2,rawBotOnlyIdRows:2,rawStaffOnlyIdRows:2});
    expect(result.bot.rows.map(r=>r.id)).toEqual(['abc','ab  c']);
  });

  it('preserves original row/cell positions and repeated Stick columns after a title row',()=>{
    const file=fixture('bot.xlsx',[row('1')],{prefix:[['Dispatch draft'],[],[]]});
    const parsed=readDeliveryWorkbook(file);
    expect(parsed.table.headerRow).toBe(4);
    expect(parsed.rows[0]).toMatchObject({row:5,fields:{stick:{ref:'Plan!J5',value:5},'stick#2':{ref:'Plan!L5',value:2}}});
  });

  it('requires explicit selection when multiple delivery tables exist',()=>{
    const file=fixture('multi.xlsx',[row('1')],{secondTable:true});
    expect(()=>readDeliveryWorkbook(file)).toThrow('Multiple delivery tables');
    expect(readDeliveryWorkbook(file,{sheetName:'Other version'}).table.sheetName).toBe('Other version');
  });

  it('rejects a second delivery table on the same worksheet even beyond the header search window',()=>{
    const file=fixture('stacked.xlsx',[row('1'),...Array.from({length:30},()=>[]),headers,row('1')]);
    expect(()=>readDeliveryWorkbook(file)).toThrow('Repeated delivery header');
    expect(()=>readDeliveryWorkbook(file,{sheetName:'Plan'})).toThrow('stacked tables or versions');
  });
});

describe('amount semantics',()=>{
  function deliveryList(file:string,columns:string[],orders:unknown[][]) {
    const book=XLSX.utils.book_new();
    const rows=orders.map((values,i)=>['S'+i,'Sample recipient',...values]);
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['ID','Name',...columns],...rows]),'Orders');
    const full=path.join(dir,file);
    XLSX.writeFile(book,full);
    return full;
  }

  it('uses every explicit collection column and preserves conflicts, blanks and repeated statuses',()=>{
    const rows=[
      [1200,0,'','',''],
      ['',500,'','', ''],
      ['₹ 1,200.00',1200,1200,'Collect 1200','Collect 1200'],
      [1200,1200,'pending','',''],
      [1200,1200,'','Collect 1200','Collect 0'],
      ['','','','','']
    ];
    const cols=['Collect','Amount to Collect','Collect','Final Number of Delivery','Final Number of Delivery'];
    const result=compare(deliveryList('a.xlsx',cols,rows),deliveryList('b.xlsx',cols,rows));
    const amounts=result.bot.rows.map(r=>r.money.statedCollect);
    expect(amounts.map(m=>m.state)).toEqual(['ambiguous','known','known','invalid','ambiguous','missing']);
    expect(amounts[0].cells.map(c=>c.ref)).toEqual(['Orders!C2','Orders!D2']);
    expect(amounts[2].cells).toHaveLength(5);
    expect(result.collectionSummary).toMatchObject({comparableRows:2,botTotal:1700,staffTotal:1700,unknownRows:4});
    expect(result.uniqueIdPairs[0].collectionReview).toEqual(['conflict']);
  });

  it('catches unsafe instructions even if both sheets show the same amount',()=>{
    const cols=['Collect','Type','Extra Instruction','Remarks','Payment','Gift','Payment Status'];
    const rows=[
      [1200,'Gift','Do not collect from the recipient','Buyer paid in full'],
      [1200,'Delivery','','Paid via UPI'],
      [0,'Gift','No collection','Prepaid'],
      [25,'Regular','Call at gate','Unpaid',25],
      ['','Delivery','','','','Yes'],
      [1200,'','','','','','Paid'],
      [500,'Regular','No charge at the door'],
      [400,'Regular','Call on arrival','Not paid yet']
    ];
    const result=compare(deliveryList('a.xlsx',cols,rows),deliveryList('b.xlsx',cols,rows));
    expect(result.uniqueIdPairs.map(p=>p.collectionReview)).toEqual([
      ['gift','no-collection','payment-note'],['payment-note'],[],[],['gift'],['payment-note'],['no-collection'],[]
    ]);
    expect(result.uniqueIdPairs[0].money.statedCollect.comparison).toBe('equal');
    expect(result.uniqueIdPairs[2].money.statedCollect.staff.amount).toBe(0);
    expect(result.uniqueIdPairs[4].money.statedCollect.staff.amount).toBeNull();
    expect(result.collectionSummary).toMatchObject({differingRows:0,flaggedPairs:5});
  });

  it('keeps a shop gift warning when the draft drops it, and never infers payment from a name or the Payment column',()=>{
    const cols=['Collect','Order Type','Remarks','Payment','Buyer','Recipient'];
    const shop=deliveryList('shop.xlsx',cols,[[0,'Gift','Do not charge'],[300,'','','Paid'],[300,'','','','A','B']]);
    const draft=deliveryList('draft.xlsx',cols,[[1000],[300,'','','Paid'],[300,'','','','A','B']]);
    const result=compare(draft,shop);
    expect(result.uniqueIdPairs.map(p=>p.collectionReview)).toEqual([['gift','no-collection'],[],['different-payer']]);
    expect(result.uniqueIdPairs[1].money.paymentColumn.comparison).toBe('meaning_unverified');
    expect(result.collectionSummary.differingRows).toBe(1);
  });

  it('treats credits and repeated instruction fields as reasons to stop and check',()=>{
    const cols=['Collect','Remarks','Remarks','Payer Name','Recipient Name'];
    const rows=[[-50],[500,'','No payment required'],[300,'','UPI received'],[30,'','','A','B'],[30,'','',' A ','a']];
    const result=compare(deliveryList('shop.xlsx',cols,rows),deliveryList('draft.xlsx',cols,rows));
    expect(result.uniqueIdPairs.map(p=>p.collectionReview)).toEqual([
      ['negative'],['no-collection'],['payment-note'],['different-payer'],[]
    ]);
  });

  it('uses explicit Collect text, retaining blank Payment as unknown instead of zero',()=>{
    const result=compare(fixture('bot.xlsx',[row('1','Sample','Pending - Collect 100',100)]),
      fixture('staff.xlsx',[row('1','Sample','Pending - Collect 100','')]));
    expect(result.collectionSummary).toMatchObject({comparableRows:1,differingRows:0,botTotal:100,staffTotal:100});
    expect(result.uniqueIdPairs[0].money.paymentColumn).toMatchObject({comparison:'meaning_unverified',deltaBotMinusStaff:null,staff:{state:'missing',amount:null}});
  });

  it('distinguishes explicit zero collection from missing/invalid collection',()=>{
    const result=compare(fixture('bot.xlsx',[row('1','A','Collect 0'),row('2','B',''),row('3','C','Collect TBD')]),
      fixture('staff.xlsx',[row('1','A','Collect 0'),row('2','B','Collect 0'),row('3','C','Collect 0')]));
    expect(result.collectionSummary).toMatchObject({comparableRows:1,unknownRows:2,differingRows:0,botTotal:0});
    expect(result.bot.rows.map(r=>r.money.statedCollect.state)).toEqual(['known','missing','invalid']);
  });

  it('does not report zero totals when no pair has a known collection amount',()=>{
    const result=compare(fixture('bot.xlsx',[row('1','Sample','')]),fixture('staff.xlsx',[row('1','Sample','')]));
    expect(result.collectionSummary).toMatchObject({comparableRows:0,unknownRows:1,botTotal:null,staffTotal:null});
  });

  it('does not turn a negated collection instruction into a positive amount or zero',()=>{
    const statuses=['Do not collect 100',"Don't collect 100",'Never collect100','No need to collect 100'];
    const result=compare(fixture('bot.xlsx',statuses.map((s,i)=>row(String(i),'Sample',s))),
      fixture('staff.xlsx',statuses.map((_,i)=>row(String(i),'Sample','Collect 0'))));
    expect(result.bot.rows.every(r=>r.money.statedCollect.state==='invalid'&&r.money.statedCollect.amount===null)).toBe(true);
    expect(result.collectionSummary).toMatchObject({comparableRows:0,unknownRows:4,botTotal:null,staffTotal:null});
    expect(result.bot.rows[0].fields.finalnumberofdelivery.value).toBe('Do not collect 100');
  });

  it('retains ambiguous repeated Collect amounts and rejects partially parsed amounts',()=>{
    const file=fixture('bot.xlsx',[row('1','A','Collect 100 or Collect 200'),row('2','B','Collect 100 and Collect TBD'),row('3','C','Collect 1e3'),row('4','D','Collect 1,2')]);
    expect(readDeliveryWorkbook(file).rows.map(r=>r.money.statedCollect.state)).toEqual(['ambiguous','invalid','invalid','invalid']);
  });

  it('rejects numeric ranges, alternatives, spaced digits and arithmetic instead of using the first amount',()=>{
    const texts=['Collect 700-800','Collect 700/800','Collect 1 250','Collect 700 or 800','Collect 700 to 800','Collect 700 + 50','Collect 700 * 2','Collect 700/- to 800/-','Collect 700 – ₹800','Collect 700/-to800/-','Collect 700 or800'];
    const file=fixture('ranges.xlsx',texts.map((s,i)=>row(String(i),'Sample',s)));
    expect(readDeliveryWorkbook(file).rows.every(r=>r.money.statedCollect.state==='invalid'&&r.money.statedCollect.amount===null)).toBe(true);
  });

  it('compares currency deterministically at paise precision with exact input references',()=>{
    const result=compare(fixture('bot.xlsx',[row('1','A','Collect ₹ 1,450.005','',1450.005)]),
      fixture('staff.xlsx',[row('1','A','Collect INR 1450.00','',1450)]));
    expect(result.uniqueIdPairs[0].money.statedCollect).toMatchObject({comparison:'different',deltaBotMinusStaff:0.01,bot:{cents:145001,cells:[{ref:'Plan!G2'}]}});
  });

  it('retains source Excel errors without converting them to money or repairing the source',()=>{
    const file=fixture('source.xlsx',[row('1')]);const book=XLSX.readFile(file);
    book.Sheets.Plan.E2={t:'e',v:42};XLSX.writeFile(book,file);const before=hash(file);
    const parsed=readDeliveryWorkbook(file);
    expect(parsed.rows[0].fields.pack.error).toBe('#N/A');expect(parsed.rows[0].money.pack.state).toBe('invalid');
    expect(hash(file)).toBe(before);
  });

  it('keeps a formula without a cached amount unknown and preserves its formula reference',()=>{
    const file=fixture('uncached.xlsx',[row('1'),row('2')]);const book=XLSX.readFile(file);
    book.Sheets.Plan.E2={t:'n',f:'SUM(1,2)'};book.Sheets.Plan.E3={t:'n',f:'SUM(0,0)',v:0};XLSX.writeFile(book,file);
    const parsed=readDeliveryWorkbook(file);
    expect(parsed.rows[0].fields.pack).toMatchObject({ref:'Plan!E2',value:null,formula:'SUM(1,2)'});
    expect(parsed.rows[0].money.pack).toMatchObject({state:'invalid',amount:null});
    expect(parsed.rows[1].money.pack).toMatchObject({state:'known',amount:0});
  });
});

describe('dates, CLI and source preservation',()=>{
  it('rejects invalid/cross dates and conflicting explicit dates',()=>{
    expect(()=>deliveryDateFromFilename('31st Feb 26 Del Sheet.xlsx')).toThrow('Invalid plan date');
    const a=fixture('del-sheet-2026-09-12.xlsx',[row('1')]),b=fixture('13th Sep 26 Del Sheet.xlsx',[row('1')]);
    expect(()=>compareDeliverySheets(readDeliveryWorkbook(a),readDeliveryWorkbook(b))).toThrow('different plan dates');
    expect(()=>readDeliveryWorkbook(a,{date:'2026-09-13'})).toThrow('conflicts with filename date');
  });

  it('creates a distinct JSON report and leaves both original sources unchanged',()=>{
    const a=fixture('bot.xlsx',[row('1')]),b=fixture('staff.xlsx',[row('1')]),out=path.join(dir,'report.json');
    const before=[hash(a),hash(b),fs.statSync(a).mtimeMs,fs.statSync(b).mtimeMs];vi.spyOn(console,'log').mockImplementation(()=>{});
    runComparisonCli(['--bot',a,'--staff',b,'--date','2026-09-12','--out',out]);
    expect(JSON.parse(fs.readFileSync(out,'utf8')).type).toBe('delivery_plan_comparison');
    expect([hash(a),hash(b),fs.statSync(a).mtimeMs,fs.statSync(b).mtimeMs]).toEqual(before);
    expect(()=>runComparisonCli(['--bot',a,'--staff',b,'--out',out])).toThrow('will not be overwritten');
    expect(()=>runComparisonCli(['--bot',a,'--staff',b,'--out',a])).toThrow('will not be overwritten');
  });

  it('rejects legacy DB syntax before touching any database file',()=>{
    const file=path.join(dir,'business.db');fs.writeFileSync(file,'sentinel database - must not be opened');const before=hash(file);
    expect(()=>runComparisonCli([file,path.join(dir,'old-output')])).toThrow('No database was opened');
    expect(hash(file)).toBe(before);expect(fs.existsSync(path.join(dir,'old-output'))).toBe(false);
  });

  it('retires the old accuracy gate without reading or changing legacy inputs',()=>{
    const database=path.join(dir,'business.db'),legacyReport=path.join(dir,'details.json');
    fs.writeFileSync(database,'untouched database');fs.writeFileSync(legacyReport,'{"results":[]}');
    const before=[hash(database),hash(legacyReport)];
    expect(()=>runRetiredAccuracyCli()).toThrow('legacy accuracy command is retired');
    expect([hash(database),hash(legacyReport)]).toEqual(before);
  });
});
