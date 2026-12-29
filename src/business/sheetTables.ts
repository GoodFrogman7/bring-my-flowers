import * as XLSX from 'xlsx';

export interface ComparisonCell {
  ref: string;
  value: string | number | boolean | null;
  type: string;
  formula?: string;
  error?: string;
}
export interface ComparisonMoney {
  state: 'known' | 'missing' | 'invalid' | 'ambiguous';
  amount: number | null;
  cents: number | null;
  cells: ComparisonCell[];
}
export interface ComparisonRow {
  row: number;
  ref: string;
  id: string | null;
  name: string;
  fields: Record<string,ComparisonCell>;
  money: {pack:ComparisonMoney;revenue:ComparisonMoney;statedCollect:ComparisonMoney;paymentColumn:ComparisonMoney};
}
export interface DeliveryWorkbook {
  source: {path:string;filename:string;sha256:string;sizeBytes:number;modifiedUtc:string};
  date: string | null;
  filenameDate: string | null;
  table: {sheetName:string;headerRow:number;columns:Array<{key:string;header:string;column:string}>};
  rows: ComparisonRow[];
  warnings: string[];
}

const text=(value:unknown)=>String(value??'').trim().replace(/\s+/g,' ');
const key=(value:unknown)=>text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'');
const normalizedName=(value:unknown)=>text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// String IDs retain leading zeros and large digits. Never pass IDs through Number().
const normalizedId=(value:unknown)=>String(value??'').trim() || null;
const empty=(cell:ComparisonCell|undefined)=>!cell || cell.value===null || (typeof cell.value==='string'&&!cell.value.trim());
const ERROR:Record<number,string>={0:'#NULL!',7:'#DIV/0!',15:'#VALUE!',23:'#REF!',29:'#NAME?',36:'#NUM!',42:'#N/A'};
const MONTHS:Record<string,number>={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};

function validDate(value:string):string {
  const parsed=new Date(value+'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==value) {
    throw new Error(`Invalid plan date: ${value}`);
  }
  return value;
}
export function deliveryDateFromFilename(filename:string):string|null {
  const iso=filename.match(/(?:^|[^\d])(\d{4}-\d{2}-\d{2})(?=[^\d]|$)/);
  if(iso) return validDate(iso[1]);
  const parts=filename.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s*-?\s*(\d{2,4})/);
  if(!parts || !MONTHS[parts[2].slice(0,3).toLowerCase()]) return null;
  return validDate(`${parts[3].length===2?'20'+parts[3]:parts[3]}-${String(MONTHS[parts[2].slice(0,3).toLowerCase()]).padStart(2,'0')}-${parts[1].padStart(2,'0')}`);
}
function cellAt(sheet:XLSX.WorkSheet,sheetName:string,column:number,row:number):ComparisonCell {
  const address=XLSX.utils.encode_cell({c:column,r:row}); const cell=sheet[address] as XLSX.CellObject|undefined;
  // SheetJS may supply v:0 on a stub for an uncached formula; that is not a cached zero.
  return {ref:`${sheetName}!${address}`,value:cell?.t==='e'||cell?.t==='z'?null:(cell?.v as ComparisonCell['value'])??null,
    type:cell?.t??'missing',...(cell?.f?{formula:cell.f}:{}),
    ...(cell?.t==='e'?{error:ERROR[Number(cell.v)]??'EXCEL_ERROR'}:{})};
}
function money(cell:ComparisonCell|undefined):ComparisonMoney {
  const cells=cell?[cell]:[];
  if(cell?.error || (cell?.formula && cell.value===null)) return {state:'invalid',amount:null,cents:null,cells};
  if(empty(cell)) return {state:'missing',amount:null,cents:null,cells};
  const raw=typeof cell!.value==='number' ? String(cell!.value) : text(cell!.value).replace(/^(?:₹|INR|Rs\.?)\s*/i,'');
  // Accept ordinary decimal amounts and US/Indian grouping. Empty/invalid is not zero.
  const ungrouped=raw.replace(/,/g,'');
  const groups=raw.replace(/^[+-]/,'').split('.')[0];
  const groupingOkay=!raw.includes(',') || /^\d{1,3}(?:,\d{3})+$/.test(groups) || /^\d{1,2}(?:,\d{2})*,\d{3}$/.test(groups);
  if(!groupingOkay || !/^[+-]?\d+(?:\.\d+)?$/.test(ungrouped)) return {state:'invalid',amount:null,cents:null,cells};
  // Round decimal strings to paise with integer arithmetic, not binary floats.
  const negative=ungrouped.startsWith('-'); const [whole,decimal='']=ungrouped.replace(/^[+-]/,'').split('.');
  let cents=BigInt(whole)*100n+BigInt((decimal+'00').slice(0,2));
  if(Number(decimal[2]??'0')>=5)cents+=1n;
  if(negative)cents=-cents;
  if(cents>BigInt(Number.MAX_SAFE_INTEGER)||cents<BigInt(Number.MIN_SAFE_INTEGER)) return {state:'invalid',amount:null,cents:null,cells};
  return {state:'known',amount:Number(cents)/100,cents:Number(cents),cells};
}
const stopCollection=/\b(?:(?:do not|don['’]?t|never|not to|no(?: need to)?|must not|should not|cannot|can['’]t) (?:collect(?:ion)?|charge|take payment)(?=\b|\d)|no payment (?:due|required|to be collected)\b)/i;

function readDeliveryStatus(status:ComparisonCell,readings:ComparisonMoney[]) {
  if(status.error || (status.formula&&status.value===null) || stopCollection.test(text(status.value)))readings.push({state:'invalid',amount:null,cents:null,cells:[status]});
  else if(/\bcollect\b/i.test(text(status.value))) {
    const source=String(status.value);
    const matches=[...source.matchAll(/\bcollect\b[ \t]*[:=]?[ \t]*((?:(?:₹|INR|Rs\.?)[ \t]*)?[+-]?\d[\d,]*(?:\.\d+)?)(?![A-Za-z\d.,])/gi)];
    const mentions=[...source.matchAll(/\bcollect\b/gi)].length;
    if(matches.length!==mentions) readings.push({state:'invalid',amount:null,cents:null,cells:[status]});
    for(const match of matches) {
      const suffix=source.slice((match.index??0)+match[0].length);
      // Never silently reduce ranges, alternatives, spaced thousands or arithmetic
      // to their first number. The original full status cell remains evidence.
      const continuation=/^[ \t]*(?:[-–—/+×*]|(?:or|to|and|x)(?=[ \t₹+\-\d]))[ \t]*(?:(?:₹|INR|Rs\.?)[ \t]*)?[+-]?\d/i;
      // INR notation such as 700/- is scalar only if no range follows it.
      const afterCurrencySuffix=suffix.replace(/^[ \t]*\/[ \t]*-(?=$|[ \t]|(?:or|to|and)(?=[ \t₹+\-\d]))/i,'');
      const continuesNumber=continuation.test(suffix)||continuation.test(afterCurrencySuffix)
        || /^[ \t]+(?:(?:₹|INR|Rs\.?)[ \t]*)?\d/i.test(suffix);
      readings.push(continuesNumber?{state:'invalid',amount:null,cents:null,cells:[status]}:{...money({...status,value:match[1]}),cells:[status]});
    }
  }
}

function collectMoney(fields:Record<string,ComparisonCell>):ComparisonMoney {
  const readings:ComparisonMoney[]=[], sources:ComparisonCell[]=[];
  // The parser suffixes repeated headers with #2, #3, etc. No column wins by position.
  for(const [column,cell] of Object.entries(fields)) {
    const field=column.split('#')[0];
    if(field==='finalnumberofdelivery') readDeliveryStatus(cell,readings);
    else if(field==='collect'||field==='amounttocollect') {
      if(!empty(cell)||cell.error||cell.formula)readings.push(money(cell));
    } else continue;
    sources.push(cell);
  }
  if(!readings.length) return {state:'missing',amount:null,cents:null,cells:sources};
  if(readings.some(r=>r.state!=='known'))return {state:'invalid',amount:null,cents:null,cells:readings.flatMap(r=>r.cells)};
  if(new Set(readings.map(r=>r.cents)).size!==1)return {state:'ambiguous',amount:null,cents:null,cells:readings.flatMap(r=>r.cells)};
  return {...readings[0],cells:readings.flatMap(r=>r.cells)};
}

type CollectionFlag='conflict'|'invalid'|'negative'|'gift'|'no-collection'|'cash-instruction'|'payment-note'|'different-payer';
const instructionField=/^(?:type|ordertype|paymentstatus|finalnumberofdelivery|.*(?:remarks?|notes?|instructions?|comments?|messages?|directions?|निर्देश|टिप्पणी|नोट))$/u;
const evidence=(cell:ComparisonCell)=>!!(cell.error||cell.formula||!empty(cell));

// List source row numbers even when text is unfamiliar, unpaired or duplicated.
// Never depend on a language match to decide which instructions the owner sees.
function instructionRows(sheet:DeliveryWorkbook,extra:Set<string>){
  return sheet.rows.filter(row=>Object.entries(row.fields).some(([key,cell])=>{
    const field=key.split('#')[0];
    if(!evidence(cell))return false;
    if(extra.has(field))return true;
    if(!instructionField.test(field))return false;
    return !['type','ordertype','finalnumberofdelivery'].includes(field)||typeof cell.value==='string'||!!(cell.error||cell.formula);
  })).map(row=>row.row);
}

// An instruction is a reason to look at evidence, never a transaction.
// Normalize punctuation and format marks before matching common shop wording.
const instructionText=(s:string)=>s.normalize('NFKC').replace(/\p{Cf}/gu,'').toLowerCase()
  .replace(/[\u2010-\u2015_-]/g,' ').replace(/\s+/g,' ').trim();
const waiveCash=/(?:\b(?:no (?:money|cash|cod|charge)|zero cod|(?:hold|skip|stop|avoid) (?:cash|collection|payment)|(?:don['’]?t|do not|never) (?:ask for|accept|take) (?:money|cash|payment)|(?:collect|charge|pay) nothing|nothing (?:to pay|due)|not to be collected|(?:paisa|paise|pese|payment|cash|collect) (?:mat|nahi|nahin|na)\b)|(?:पैस[ेा]|रकम|भुगतान|राशि)\s+(?:नहीं|मत|न )|(?:cod|₹)\s*(?:amount\s*)?[:=]?\s*0(?:\.00?)?(?![\d.]))/iu;
const paymentRemark=/\b(?:money|amount|received|collecting|cash|waive[ds]?|complimentary|covered the (?:cost|bill|full cost)|charg(?:ing|ed)|qr|hisaab|hisab|pre ?paid|upi|g ?pay|paytm|phonepe|settled|receipt|advance|payment|transfer(?:red)?|refunded?|paid|bill settled|(?:qr|card|cash|online) (?:done|received|confirmed|sent)|(?:sender|buyer|recipient) (?:owes|handled|paid))\b|हिसाब|नकद|पेमेंट|लेना\s+नहीं|नहीं\s+लेना|भुगतान|राशि प्राप्त|पैसे (?:मिल|आ)|अग्रिम|पैसा मिल/iu;
const requestCash=/\b(?:collect(?:ed)?|charge|take|pay|cod|cash due|amount due|payment due|balance (?:still )?(?:due|outstanding)|recover|to be collected)\b|(?:₹|रुपये|\p{Nd}).{0,20}(?:due|लेना|लेने|बाकी)/iu;
const giftNote=/\bgift(?:ed|ing)?\b|गिफ़?्ट|उपहार|\b(?:surprise|birthday|anniversary) present\b/iu;

function asksForCash(s:string) {
  // A waiver in one clause must not suppress a new request in another.
  return s.split(/[;!?।]|[.](?!\d)|\b(?:but|then|however)\b/iu).some(part=>{
    const rest=part.replace(/\b(?:collect|charge|cod|take)(?:\s+amount)?\s*[:=]?\s*(?:₹|inr|rs)?\s*0(?:\.0{1,2})?(?![\d.,])/g,'');
    return requestCash.test(rest)&&!stopCollection.test(rest)&&!waiveCash.test(rest);
  });
}

/** Both sheets can copy the same mistake. Flag the instruction for a human,
 * without treating a remark as a receipt or altering either stated amount. */
export function collectionReview(...rows:ComparisonRow[]):CollectionFlag[] {
  const flags=new Set<CollectionFlag>();
  const zero=rows.every(row=>row.money.statedCollect.cents===0);
  for(const {fields,money} of rows) {
    if(money.statedCollect.state==='ambiguous')flags.add('conflict');
    if(money.statedCollect.state==='invalid')flags.add('invalid');
    if((money.statedCollect.cents??0)<0)flags.add('negative');
    const payers=new Set<string>(),recipients=new Set<string>();
    for(const [column,cell] of Object.entries(fields)) {
      const field=column.split('#')[0];
      const note=instructionText(text(cell.value));
      if(zero){
        if(instructionField.test(field)&&asksForCash(note))
          flags.add('cash-instruction');
        continue;
      }
      if(note && /^(?:payer|buyer)(?:name)?$/.test(field))payers.add(note.toLowerCase());
      if(note && /^recipient(?:name)?$/.test(field))recipients.add(note.toLowerCase());
      if((field==='gift'||field==='isgift') && /^(?:true|yes|y|1|gift)$/i.test(note))flags.add('gift');
      if(!note||!instructionField.test(field))continue;
      if(giftNote.test(note))flags.add('gift');
      if(stopCollection.test(note)||waiveCash.test(note))flags.add('no-collection');
      // A simple "not paid yet" supports a positive balance. A question or
      // contradictory note such as "not paid? check first" still needs review.
      if(field!=='finalnumberofdelivery' && /\b(?:collect|charge|take|cod)\s*[:=]?\s*(?:₹|rs\.?|inr)?\s*\d/i.test(note)&&asksForCash(note))
        flags.add('cash-instruction');
      const remaining=note.replace(/\b(?:not paid yet|not yet paid|no payment (?:due|required|to be collected)|no cash|no money|cash on delivery|cash due as listed)\b/g,'');
      if(paymentRemark.test(remaining))flags.add('payment-note');
    }
    if(payers.size&&recipients.size&&new Set([...payers,...recipients]).size>1)flags.add('different-payer');
  }
  return [...flags];
}

export function parseDeliveryBytes(bytes:Uint8Array, source:DeliveryWorkbook['source'],options:{date?:string;sheetName?:string}={}):DeliveryWorkbook {
  const filename=source.filename,filenameDate=deliveryDateFromFilename(filename);
  if(options.date)validDate(options.date);
  if(options.date && filenameDate && options.date!==filenameDate)throw new Error(`Explicit date ${options.date} conflicts with filename date ${filenameDate}: ${filename}`);
  const book=XLSX.read(bytes,{type:'array',cellFormula:true,sheetStubs:true});
  const candidates:Array<{sheetName:string;headerRow:number;headers:Array<{column:number;key:string;header:string}>}>=[];
  for(const sheetName of book.SheetNames) {
    if(options.sheetName && sheetName!==options.sheetName)continue;
    const sheet=book.Sheets[sheetName];
    const cells=Object.entries(sheet).filter(([ref])=>/^[A-Z]+\d+$/.test(ref));
    for(let row=0;row<25;row++) {
      const counts=new Map<string,number>();
      const headers=cells.filter(([ref])=>XLSX.utils.decode_cell(ref).r===row).sort((a,b)=>XLSX.utils.decode_cell(a[0]).c-XLSX.utils.decode_cell(b[0]).c)
        .map(([ref,c])=>{const k=key(c.v),n=(counts.get(k)??0)+1;counts.set(k,n);return {column:XLSX.utils.decode_cell(ref).c,key:n===1?k:`${k}#${n}`,header:text(c.v)};}).filter(h=>h.key);
      const keys=new Set(headers.map(h=>h.key));
      if(keys.has('id')&&keys.has('name')&&['finalnumberofdelivery','flower1','collect','amounttocollect'].some(k=>keys.has(k))) {
        candidates.push({sheetName,headerRow:row,headers});break;
      }
    }
  }
  if(candidates.length!==1)throw new Error(candidates.length ? 'Multiple delivery tables found; select one explicitly with --bot-sheet or --staff-sheet.' : 'No recognizable delivery table found (ID, Name and a delivery/Collect column required).');
  const table=candidates[0],sheet=book.Sheets[table.sheetName];
  const physicalRows=new Map<number,XLSX.CellObject[]>();
  for(const [ref,cell] of Object.entries(sheet)) {
    if(!/^[A-Z]+\d+$/.test(ref)||!((cell.v!==undefined&&cell.v!==null&&cell.v!=='')||cell.f))continue;
    const row=XLSX.utils.decode_cell(ref).r;
    physicalRows.set(row,[...(physicalRows.get(row)??[]),cell]);
  }
  const positions=[...physicalRows.keys()].filter(r=>r>table.headerRow).sort((a,b)=>a-b);
  const rows:ComparisonRow[]=[];
  for(const position of positions) {
    const labels=new Set(physicalRows.get(position)!.map(cell=>key(cell.v)));
    if(labels.has('id')&&labels.has('name')&&['finalnumberofdelivery','flower1','collect','amounttocollect'].some(k=>labels.has(k))) {
      throw new Error(`Repeated delivery header at ${table.sheetName}!${position+1}:${position+1}; stacked tables or versions must be separated before comparison.`);
    }
    const fields=Object.fromEntries(table.headers.map(h=>[h.key,cellAt(sheet,table.sheetName,h.column,position)]));
    // Preserve orphaned notes and amounts for review, including total lines.
    // They have no ID so they cannot enter paired totals.
    if(!Object.values(fields).some(evidence))continue;
    rows.push({row:position+1,ref:`${table.sheetName}!${position+1}:${position+1}`,
      id:fields.id.error?null:normalizedId(fields.id.value),name:text(fields.name.value),fields,
      money:{pack:money(fields.pack),revenue:money(fields.revenue),statedCollect:collectMoney(fields),paymentColumn:money(fields.payment)}});
  }
  const warnings=['Filename date and modification time do not establish posting time, author, final approval or delivery completion.'];
  if(!options.date&&!filenameDate)warnings.push('Plan date is unknown; provide --date from independent source evidence.');
  return {source,
    date:options.date??filenameDate,filenameDate,table:{sheetName:table.sheetName,headerRow:table.headerRow+1,
      columns:table.headers.map(h=>({key:h.key,header:h.header,column:XLSX.utils.encode_col(h.column)}))},rows,warnings};
}

function groups(rows:ComparisonRow[]):Map<string,ComparisonRow[]> {
  const out=new Map<string,ComparisonRow[]>();for(const row of rows)if(row.id)out.set(row.id,[...(out.get(row.id)??[]),row]);return out;
}
function moneyDifference(bot:ComparisonMoney,staff:ComparisonMoney,comparable=true) {
  const both=comparable&&bot.state==='known'&&staff.state==='known';
  return {bot,staff,comparison:!comparable?'meaning_unverified':both?(bot.cents===staff.cents?'equal':'different'):'unknown',
    deltaBotMinusStaff:both?(bot.cents!-staff.cents!)/100:null};
}
function phones(value:unknown):string[] {
  return [...new Set(String(value??'').split(/\/\/|[,;\n]/).map(p=>p.replace(/\D/g,''))
    .map(p=>p.length===12&&p.startsWith('91')?p.slice(2):p).filter(p=>p.length>=8))].sort();
}
function candidateEvidence(bot:ComparisonRow,staff:ComparisonRow) {
  const bp=phones(bot.fields.phnumber?.value??bot.fields.phone?.value),sp=phones(staff.fields.phnumber?.value??staff.fields.phone?.value);
  const ba=normalizedName(bot.fields.address?.value),sa=normalizedName(staff.fields.address?.value);
  return {name:'exact_normalized_name',phone:!bp.length||!sp.length?'unknown':bp.some(x=>sp.includes(x))?'overlap':'conflict',
    address:!ba||!sa?'unknown':ba===sa?'equal':'different',pack:moneyDifference(bot.money.pack,staff.money.pack),
    revenue:moneyDifference(bot.money.revenue,staff.money.revenue),statedCollect:moneyDifference(bot.money.statedCollect,staff.money.statedCollect)};
}

export function compareDeliverySheets(bot:DeliveryWorkbook,staff:DeliveryWorkbook,options:{crossIdCandidates?:boolean;reviewHeaders?:string[]}={}) {
  // Owner-selected headings are for mandatory reading only. Their semantics
  // are unknown, so selecting one cannot alter the calculated collection.
  const extra=new Set((options.reviewHeaders??[]).map(key));
  const known=new Set([...bot.table.columns,...staff.table.columns].map(c=>c.key.split('#')[0]));
  for(const h of extra)if(!h||!known.has(h))throw Error('An extra review heading was not found in either list. Check the column names.');
  if(bot.date&&staff.date&&bot.date!==staff.date)throw new Error(`Cannot compare different plan dates: ${bot.date} and ${staff.date}`);
  const bg=groups(bot.rows),sg=groups(staff.rows),allIds=new Set([...bg.keys(),...sg.keys()]);
  const duplicateIdGroups:Array<{id:string;botRows:ComparisonRow[];staffRows:ComparisonRow[]}> = [];
  const uniqueIdPairs:Array<{id:string;botRow:ComparisonRow;staffRow:ComparisonRow;differences:Array<{field:string;bot:ComparisonCell|null;staff:ComparisonCell|null}>;
    collectionReview:CollectionFlag[];money:Record<string,ReturnType<typeof moneyDifference>>}> = [];
  const ambiguousIds=new Set<string>(),pairedBot=new Set<ComparisonRow>(),pairedStaff=new Set<ComparisonRow>();
  let sharedIdRows=0;
  for(const id of allIds) {
    const b=bg.get(id)??[],s=sg.get(id)??[];sharedIdRows+=Math.min(b.length,s.length);
    if(b.length>1||s.length>1) {ambiguousIds.add(id);duplicateIdGroups.push({id,botRows:b,staffRows:s});continue;}
    if(b.length!==1||s.length!==1)continue;
    const differences=[];
    for(const field of new Set([...Object.keys(b[0].fields),...Object.keys(s[0].fields)])) {
      // Money is handled separately. Payment must never acquire collection semantics.
      if(['id','pack','revenue','collect','amounttocollect','payment'].includes(field))continue;
      const bc=b[0].fields[field],sc=s[0].fields[field];
      if(text(bc?.value).toLowerCase()!==text(sc?.value).toLowerCase()||bc?.error!==sc?.error)differences.push({field,bot:bc??null,staff:sc??null});
    }
    uniqueIdPairs.push({id,botRow:b[0],staffRow:s[0],differences,collectionReview:collectionReview(b[0],s[0]),money:{
      pack:moneyDifference(b[0].money.pack,s[0].money.pack),revenue:moneyDifference(b[0].money.revenue,s[0].money.revenue),
      statedCollect:moneyDifference(b[0].money.statedCollect,s[0].money.statedCollect),
      paymentColumn:moneyDifference(b[0].money.paymentColumn,s[0].money.paymentColumn,false)}});
    pairedBot.add(b[0]);pairedStaff.add(s[0]);
  }
  const availableBot=bot.rows.filter(r=>r.id&&!ambiguousIds.has(r.id)&&!pairedBot.has(r));
  const availableStaff=staff.rows.filter(r=>r.id&&!ambiguousIds.has(r.id)&&!pairedStaff.has(r));
  const crossIdCandidates=[];const candidateBot=new Set<ComparisonRow>(),candidateStaff=new Set<ComparisonRow>();
  if(options.crossIdCandidates!==false) for(const b of availableBot)for(const s of availableStaff) {
    if(!normalizedName(b.name)||normalizedName(b.name)!==normalizedName(s.name))continue;
    const peersBot=availableBot.filter(r=>normalizedName(r.name)===normalizedName(b.name)).length;
    const peersStaff=availableStaff.filter(r=>normalizedName(r.name)===normalizedName(s.name)).length;
    crossIdCandidates.push({botRow:b,staffRow:s,cardinality:peersBot===1&&peersStaff===1?'one_to_one_name_candidate':'ambiguous_name_candidates',
      status:'REVIEW_REQUIRED_NO_MERGE',evidence:candidateEvidence(b,s),
      meaning:'Same normalized name does not establish the same customer/order. Check dates, contact details, products, amount conflicts and original order provenance.'});
    candidateBot.add(b);candidateStaff.add(s);
  }
  const unknownBot=bot.rows.filter(r=>!r.id),unknownStaff=staff.rows.filter(r=>!r.id);
  const collectionPairs=uniqueIdPairs.map(p=>p.money.statedCollect).filter(m=>m.comparison==='equal'||m.comparison==='different');
  const sum=(side:'bot'|'staff')=>{if(!collectionPairs.length)return null;const cents=collectionPairs.reduce((n,m)=>n+BigInt(m[side].cents!),0n);return cents>BigInt(Number.MAX_SAFE_INTEGER)||cents<BigInt(Number.MIN_SAFE_INTEGER)?null:Number(cents)/100;};
  return {schemaVersion:1,type:'delivery_plan_comparison',generatedAt:new Date().toISOString(),date:bot.date??staff.date,
    interpretation:'Workbook plan agreement only. Neither staff authorship/final approval nor completed delivery/payment is inferred. Cross-ID candidates remain unresolved, not matched.',
    bot,staffReference:staff,
    instructionRows:{staff:instructionRows(staff,extra),bot:instructionRows(bot,extra)},
    metrics:{botRows:bot.rows.length,staffRows:staff.rows.length,sharedIdRows,uniquelyPairedRows:uniqueIdPairs.length,
      idPresenceOverlap:bot.rows.length+staff.rows.length?2*sharedIdRows/(bot.rows.length+staff.rows.length):null,
      duplicateIdGroups:duplicateIdGroups.length,duplicateOrAmbiguousBotRows:duplicateIdGroups.reduce((n,g)=>n+g.botRows.length,0),
      duplicateOrAmbiguousStaffRows:duplicateIdGroups.reduce((n,g)=>n+g.staffRows.length,0),
      missingIdBotRows:unknownBot.length,missingIdStaffRows:unknownStaff.length,
      rawBotOnlyIdRows:bot.rows.filter(r=>r.id&&!sg.has(r.id)).length,rawStaffOnlyIdRows:staff.rows.filter(r=>r.id&&!bg.has(r.id)).length,
      crossIdCandidatePairs:crossIdCandidates.length,crossIdCandidateBotRows:candidateBot.size,crossIdCandidateStaffRows:candidateStaff.size,
      remainingBotOnlyIdRows:availableBot.filter(r=>!candidateBot.has(r)).length,remainingStaffOnlyIdRows:availableStaff.filter(r=>!candidateStaff.has(r)).length},
    collectionSummary:{comparableRows:collectionPairs.length,differingRows:collectionPairs.filter(m=>m.comparison==='different').length,
      flaggedPairs:uniqueIdPairs.filter(p=>p.collectionReview.length>0).length,
      unknownRows:uniqueIdPairs.length-collectionPairs.length,botTotal:sum('bot'),staffTotal:sum('staff'),
      meaning:'Totals include explicit amounts on paired rows even when flagged for review. Missing is unknown. Neither plan totals nor the Payment column verify receipts or authorize collection.'},
    uniqueIdPairs,duplicateIdGroups,crossIdCandidates,
    missingIdentity:{botRows:unknownBot,staffRows:unknownStaff},
    remainingIdOnly:{botRows:availableBot.filter(r=>!candidateBot.has(r)),staffRows:availableStaff.filter(r=>!candidateStaff.has(r))},
    warnings:[...bot.warnings,...staff.warnings,
      ...(bot.source.sha256&&bot.source.sha256===staff.source.sha256?['Both sources have identical bytes; this does not establish independent validation.']:[]),
      ...(!bot.date||!staff.date?['At least one source lacks a verified plan date; cross-source chronology remains unverified.']:[]),
      ...(duplicateIdGroups.length?['Duplicate IDs were not collapsed or paired. Every physical row is retained for identity review.']:[])]};
}
