import {unzipSync} from 'fflate';
import {maxColumns,maxRows} from '../src/business/dayImport';

// Read a small, values-only OOXML table in the browser. Never resolve an
// external relationship, evaluate a formula, or add workbook markup to the page.
const elements = (node,name) => Array.from(node.getElementsByTagNameNS('*',name));
const value = (node,name) => elements(node,name)[0]?.textContent ?? '';
const richText = node => elements(node,'t').map(t=>t.textContent).join('').trim();
const attr = (node,name) => node.getAttribute(name) || '';
const invalid = () => Error('Use a standard, unencrypted .xlsx file, or export a UTF-8 CSV.');
const tooBig = () => Error('Export a smaller workbook with just one service day.');
const yes = text => /^(?:true|1)$/i.test(text);

function numeric(raw,format,calendar) {
  // Preserve simple padded IDs and Excel clock times. Never round a price
  // based on display precision, convert a date serial to money or infer a %.
  if(!raw) return '';
  const n=Number(raw);
  if (!Number.isFinite(n) || Math.abs(n)>=1e15) return null;
  if(calendar && ([14,15,16,17].includes(format)||
      typeof format==='string' && /[dy]/i.test(format) && /^[dmy .,/\\-]+$/i.test(format))){
    if(!Number.isInteger(n)||n<0||n>110000||calendar===1900&&n<=60)return null;
    const start=calendar===1904?Date.UTC(1904,0,1):Date.UTC(1899,11,30);
    return new Date(start+n*86400000).toISOString().slice(0,10);
  }
  if (typeof format==='number') {
    if ([18,19,20,21,45,47].includes(format)) format='hh:mm';
    else if (![0,1,2,3,4,37,38,39,40,49].includes(format)) return null;
    else return String(n);
  }
  if (/^0{2,40}$/.test(format) && Number.isInteger(n) && n>=0) return String(n).padStart(format.length,'0');
  if (/^h{1,2}:mm(:ss)?( am\/pm)?$/i.test(format) && n>=0 && n<1) {
    const seconds=Math.round(n*86400);
    if (seconds>=86400) return null;
    return new Date(seconds*1000).toISOString().slice(11,seconds%60?19:16);
  }
  if (!/^[#0.,\s₹]+$/.test(format)) return null;
  return String(n);
}

function readRows(doc,strings,formats,calendar) {
  if(elements(doc,'row').some(row=>yes(attr(row,'hidden'))) ||
     elements(doc,'col').some(col=>yes(attr(col,'hidden')))) {
    throw Error('This sheet has hidden rows or columns. Export only the intended stops as values.');
  }
  const rows=[];
  for (const cell of elements(doc,'c')) {
    const match=/^([A-Z]{1,3})([1-9]\d*)$/.exec(attr(cell,'r'));
    if (!match) throw invalid();
    if (!cell.hasChildNodes()) continue;
    const x=[...match[1]].reduce((col,c)=>col*26+c.charCodeAt(0)-64,0)-1;
    const y=Number(match[2])-1;
    if (x>=maxColumns || y>=maxRows) throw Error('Export at most 100 columns and 2,000 rows.');
    const row=rows[y] ??= [];
    if (x in row) throw invalid();
    const raw=value(cell,'v').trim();
    const type=attr(cell,'t') || 'n';
    const style=Number(attr(cell,'s') || 0);
    if (elements(cell,'f').length || attr(cell,'cm')) row[x]=null;
    else if (type==='s' && /^\d+$/.test(raw)) row[x]=strings[Number(raw)] ?? null;
    else if (type==='inlineStr') row[x]=richText(cell);
    else if (type==='str') row[x]=raw;
    else if (type==='n') row[x]=numeric(raw,formats[style] ?? (style? -1 : 0),calendar);
    else row[x]=null;
  }
  return rows;
}

export function readExcel(bytes,dates=false) {
  let total=0, entries=0;
  const seen=new Set();
  const files=unzipSync(bytes,{filter(entry) {
    if (++entries>1000) throw tooBig();
    if (!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name)) return false;
    total+=Math.max(entry.originalSize,entry.size);
    if (total>16000000) throw tooBig();
    if (seen.has(entry.name)) throw invalid();
    seen.add(entry.name);
    return true;
  }});
  function xml(name) {
    const file=files['xl/'+name];
    if (!file) throw invalid();
    const text=new TextDecoder('utf-8',{fatal:true}).decode(file);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw invalid();
    const doc=new DOMParser().parseFromString(text,'application/xml');
    if (elements(doc,'parsererror').length) throw invalid();
    return doc;
  }

  const links=new Map(elements(xml('_rels/workbook.xml.rels'),'Relationship')
    .filter(n=>!attr(n,'TargetMode') && attr(n,'Type').endsWith('/worksheet'))
    .map(n=>[attr(n,'Id'),attr(n,'Target').replace(/^\/xl\//,'')]));
  const book=xml('workbook.xml');
  const calendar=dates?(yes(elements(book,'workbookPr')[0]?.getAttribute('date1904'))?1904:1900):0;
  const sheets=elements(book,'sheet').filter(n=>!attr(n,'state') || attr(n,'state')==='visible');
  const strings=files['xl/sharedStrings.xml'] ? elements(xml('sharedStrings.xml'),'si').map(richText) : [];
  const styles=files['xl/styles.xml'] && xml('styles.xml');
  const custom=new Map(styles && elements(styles,'numFmt').map(n=>[attr(n,'numFmtId'),attr(n,'formatCode')]));
  const xfs=styles && elements(styles,'cellXfs')[0];
  const formats=xfs ? elements(xfs,'xf').map(n=>custom.get(attr(n,'numFmtId')) ?? Number(attr(n,'numFmtId'))) : [];
  if (!sheets.length) throw invalid();
  return sheets.map(n=>({
    name:attr(n,'name'),
    read:()=>readRows(xml(links.get(attr(n,'r:id'))),strings,formats,calendar)
  }));
}
