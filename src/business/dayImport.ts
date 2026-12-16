import {dispatchCheck} from './dispatchCheck';
import {listedPaise} from './dayAgent';

// null marks a formula, error or unsupported Excel type, not an empty cell.
export type Sheet = (string|null)[][];
export type Layout = { signature: string; columns: number[] };
export const labels = ['ID','Name','Zone','Time Slot','Collect'];
export const maxRows = 2000, maxColumns = 100;
const aliases = [
  ['id','code','customer id','customer code','cust id','cust code','member id','member code','member no','subscriber id','subscriber code','subscription id','client id','order id','stop id','account no','ग्राहक आईडी'],
  ['name','alias','customer','customer name','cust name','recipient','recipient name','subscriber','subscriber name','member','member name','client','client name','नाम','ग्राहक का नाम'],
  ['zone','delivery zone','area','delivery area','locality','sector','neighborhood','neighbourhood','route','route name','इलाका','क्षेत्र'],
  ['time slot','time','slot','delivery slot','delivery window','delivery time','window','shift','समय'],
  ['collect','to collect','cash to collect','amount to collect','collect inr','collect rs','cod amount','वसूली']
];
function key(value: string|null) {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
}
export function suggestions(header: Sheet[number]) {
  const keys = Array.from(header, key);
  return aliases.map(names => {
    const matches = keys.flatMap((name, index) => names.includes(name) ? [index] : []);
    return matches.length === 1 ? matches[0] : -1;
  });
}
export function likelyHeader(rows: Sheet) {
  let best = -1, at = 0;
  rows.slice(0,50).forEach((row,i) => {
    if (!row?.some(Boolean)) return;
    const score = suggestions(row).reduce((n,col,j)=>n+(col < 0 ? 0 : j < 2 ? 4 : 1),0);
    if (score > best) { at = i; best = score; }
  });
  return at;
}
export function validColumns(columns: number[], width: number) {
  if (!Array.isArray(columns) || columns.length !== labels.length) return false;
  const selected = columns.filter(i=>i>=0);
  return selected.length === new Set(selected).size &&
    columns.every((i,j)=>Number.isInteger(i) && i >= (j<2 ? 0 : -1) && i < width);
}
export function checkLayout(data: Layout): Layout {
  if (!data || typeof data.signature !== 'string' || !/^[a-f0-9]{64}$/.test(data.signature) ||
      !validColumns(data.columns,maxColumns)) throw Error('Check the saved column choices.');
  return {signature:data.signature, columns:[...data.columns]};
}

// No type inference: in particular, "007" must not become "7" or a date.
export function readDelimited(text: string, delimiter: ','|'\t'): Sheet {
  const rows: Sheet = [];
  let row: string[] = [], cell = '', quoted = false, closed = false;
  const finish = () => {
    row.push(cell.trim());
    if (row.length > maxColumns) throw Error('Export up to 100 columns.');
    cell = ''; closed = false;
  };
  text = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  if (text.includes('\0')) throw Error('Export a UTF-8 CSV or TSV file.');
  for (let i=0; i<text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i+1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === delimiter) finish();
    else if (ch === '\n') {
      finish(); rows.push(row); row = [];
      if (rows.length > maxRows) throw Error('Export one day, up to 2,000 rows.');
    } else if (ch === '"' && !cell && !closed) quoted = true;
    else if (closed || ch === '"') throw Error('Check quotes on record '+(rows.length+1)+'.');
    else cell += ch;
  }
  if (quoted) throw Error('Unclosed quote in the file. Export the list again.');
  if (cell || closed || row.length) { finish(); rows.push(row); }
  if (rows.length > maxRows) throw Error('Export one day, up to 2,000 rows.');
  return rows;
}

/** Project only the selected fields. Keep source row numbers even across
 * title rows and gaps, so the agent's references still match the sheet. */
export function project(rows: Sheet, at: number, columns: number[], strictWidth = false) {
  const header=rows[at];
  if (!header || !header.some(Boolean)) throw Error('Choose a row with column names.');
  if (!validColumns(columns,header.length)) throw Error('Choose a different column for each field. ID and Name are required.');
  if (columns.some(i=>i>=0 && !header[i])) throw Error('Choose named columns, not blank cells or formulas.');
  const lines=[labels.join('\t')];
  let count=0;
  for (let i=at+1; i<rows.length; i++) {
    const row=rows[i];
    if (!row?.some(v=>v!=='' && v!==undefined)) continue;
    if (strictWidth && row.length!==header.length) throw Error('Row '+(i+1)+' has a different number of columns. Check commas or tabs.');
    const values=columns.map(c=>{
      if (c<0) return '';
      const cell=row[c];
      if (cell===null) throw Error('Row '+(i+1)+' has a formula, error or unsupported format. Export values only.');
      if (cell && /["\t\r\n]/.test(cell)) throw Error('Remove quotes, tabs or line breaks from the selected fields on row '+(i+1)+'.');
      return cell?.trim() ?? '';
    });
    if (!values[0] && !values[1]) throw Error('No ID or name on row '+(i+1)+'. Check unmapped rows and totals before importing.');
    if (values.every((v,j)=>!v || v===header[columns[j]])) throw Error('Check for repeated headers on row '+(i+1)+'.');
    if (++count>1500) throw Error('Export at most 1,500 stops.');
    lines[i]=values.join('\t');
  }
  if (!count) throw Error('No stops below the selected header.');
  const roster=lines.join('\n');
  const {stops,cases}=dispatchCheck(roster,'');
  return {roster,stops,issues:cases,unclear:columns[4]<0 ? 0 :
    stops.filter(s=>s.collect && listedPaise(s.collect)===null).length};
}
