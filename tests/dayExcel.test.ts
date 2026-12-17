import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {DOMParser} from '@xmldom/xmldom';
import * as XLSX from 'xlsx';
import {readExcel} from '../pilot/excel';
import {likelyHeader,project,suggestions} from '../src/business/dayImport';

function fixture(visible=true, shared=true) {
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Private','Index']]),'Hidden');
  XLSX.utils.book_set_sheet_visibility(book,0,1);
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Read first']]),'Notes');
  const route=XLSX.utils.aoa_to_sheet([
    ['Milk run'],[],['Member ID','Customer name','Delivery slot','Cash to collect','Comment'],
    [7,'Oak & Green',0.375,0,'private'],['D2','Blue','6 am',90,'note'],['D3','Red','8 am',5,'test']
  ]);
  route.A4.z='000';
  route.C4.z='hh:mm';
  route.E4.f='1+1';
  route.E5={t:'e',v:7};
  route.E6={t:'n',v:0.05,z:'0%'};
  if(!visible) route['!rows']=[{},{},{},{},{hidden:true}];
  XLSX.utils.book_append_sheet(book,route,'Dairy');
  return new Uint8Array(XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true,bookSST:shared}));
}
describe('browser Excel reader',()=>{
  beforeAll(()=>vi.stubGlobal('DOMParser',DOMParser));
  afterAll(()=>vi.unstubAllGlobals());
  it.each([false,true])('decodes a dated service cell only for the studio (1904 mode: %s)',date1904=>{
    const book=XLSX.utils.book_new();
    book.Workbook={WBProps:{date1904}};
    const sheet=XLSX.utils.aoa_to_sheet([['ID','Date'],['007',date1904?43889:45351]]);
    sheet.B2.z='yyyy-mm-dd';
    XLSX.utils.book_append_sheet(book,sheet,'Bookings');
    const bytes=new Uint8Array(XLSX.write(book,{type:'buffer',bookType:'xlsx'}));
    expect(readExcel(bytes)[0].read()[1][1]).toBeNull();
    expect(readExcel(bytes,true)[0].read()[1][1]).toBe('2024-02-29');
  });
  it.each([true,false])('reads visible tabs, formatted codes and clocks (shared strings %s)',shared=>{
    const sheets=readExcel(fixture(true,shared));
    expect(sheets.map((s:{name:string})=>s.name)).toEqual(['Notes','Dairy']);
    const rows=sheets[1].read();
    const at=likelyHeader(rows);
    expect(at).toBe(2);
    const result=project(rows,at,suggestions(rows[at]));
    expect(result.stops).toHaveLength(3);
    expect(result.stops[0]).toMatchObject({row:4,id:'007',name:'Oak & Green',slot:'09:00',collect:'0'});
    expect(result.roster).not.toMatch(/private|note|test/);
    expect(rows[3][4]).toBeNull();
    expect(rows[4][4]).toBeNull();
    expect(rows[5][4]).toBeNull();
    expect(()=>project(rows,at,[0,1,-1,2,4])).toThrow(/formula/);
  });
  it('refuses hidden rows and malformed files',()=>{
    expect(()=>readExcel(fixture(false))[1].read()).toThrow(/hidden/);
    expect(()=>readExcel(new Uint8Array([1,2,3]))).toThrow();
  });
});
