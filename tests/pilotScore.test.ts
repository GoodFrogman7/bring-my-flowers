import {it,expect} from 'vitest';
import {scorePilot} from '../src/business/pilotScore';
import * as XLSX from 'xlsx';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runPilotScore} from '../scripts/pilot-score';

it('withholds credit for duplicate IDs, exposes missing days, conflicts and negative time savings',()=>{
  const dir = mkdtempSync(join(tmpdir(),'daylist-synthetic-'));
  try {
    for(const [filename,rows] of [
      ['a.xlsx',[['A','Private alias',200],['B','Bee',300],['B','Bee',300],['C','Sea','']]],
      ['b.xlsx',[['A','Private alias',0],['B','Bee',300],['C','Sea',0]]]
    ] as const){
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['ID','Name','Collect'],...rows.map(row=>[...row])]),'Plan');
      XLSX.writeFile(book,join(dir,filename));
    }
    const calendar=join(dir,'calendar.json');
    const day={date:'2026-09-12',bot:'a.xlsx',staff:'b.xlsx',manualMinutes:18,assistedMinutes:25};
    writeFileSync(calendar,JSON.stringify([day,{date:'2026-09-13'}]));
    const result=runPilotScore(calendar);
    expect(result).toMatchObject({comparedDays:1,missingDays:1,paired:2,uniqueIdOverlapPct:57.1,
      differingCollect:1, unknownCollect:1,manualMinusAssistedMinutes:-7});
    expect(JSON.stringify(result)).not.toContain('Private alias');
    writeFileSync(calendar,JSON.stringify([{...day,staff:'a.xlsx'}]));
    expect(()=>runPilotScore(calendar)).toThrow(/Repeated/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
it('rejects repeated dates and partial time reports; no data never gives 100%',()=>{
  const date='2026-09-12';
  expect(()=>scorePilot([{date},{date}])).toThrow(/distinct/);
  expect(()=>scorePilot([{date,manualMinutes:20}])).toThrow(/both/);
  expect(scorePilot([{date}]).uniqueIdOverlapPct).toBeNull();
});
