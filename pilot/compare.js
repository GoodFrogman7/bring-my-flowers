import * as XLSX from 'xlsx';
import { parseDeliveryBytes, compareDeliverySheets, collectionReview } from '../src/business/sheetTables';

const $ = id => document.getElementById(id);
const node = (tag, text) => {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
};
let issues = [], limit = 50, revision = 0;

function clearResults() {
  revision++;
  issues = [];
  limit = 50;
  $('results').hidden = $('message').hidden = true;
  $('scenario').hidden = true;
  $('message').textContent = $('explain').textContent = $('heading').textContent = '';
  $('check').disabled = false;
  $('issues').replaceChildren();
  $('instructions').replaceChildren();
  $('instructions').open = false;
  $('instructions').hidden = true;
  $('stats').replaceChildren();
  $('filter').value = 'all';
}
function reset() {
  for (const id of ['staff','bot','date','reviewHeaders']) $(id).value = '';
  clearResults();
}
const reviewLabels = {
  conflict:'Conflicting amounts in one row. Check the listed cells.',
  invalid:'Unclear collection instruction. Verify the original entry.',
  negative:'Negative amount. Ask the owner to check for a refund or credit.',
  gift:'Gift order. Confirm the payer.',
  'different-payer':'Payer and recipient differ. Check who owes the balance.',
  'no-collection':'Check the instruction to skip collection.',
  'cash-instruction':'A written request for money needs review. Confirm the amount with the owner.',
  'payment-note':'A note mentions payment. Verify the receipt with the owner.'
};
const rupees = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
function rowCell(row, showAmount) {
  const cell = node('td', row?.row ?? '—');
  if (!row || !showAmount) return cell;
  const m = row.money.statedCollect;
  const refs = [...new Set(m.cells.map(c=>c.ref.slice(c.ref.lastIndexOf('!')+1)))];
  const label = m.state==='known' ? rupees.format(m.amount) : m.state==='missing' ? 'Unknown' :
    (m.state==='ambiguous' ? 'Conflict' : 'Check') + ' · ' + refs.join(', ');
  const amount = node('span',label);
  amount.className = 'amount';
  cell.append(amount);
  return cell;
}
function render() {
  const filter = $('filter').value;
  const filtered = issues.filter(i => filter === 'all' || i.tags.includes(filter));
  $('heading').textContent = filtered.length ? `Review ${filtered.length} ${filtered.length === 1 ? 'item' : 'items'}` :
    issues.length ? 'No items match this filter' : 'No rows flagged by these checks';
  $('issues').closest('table').hidden = !filtered.length;
  $('issues').replaceChildren(...filtered.slice(0,limit).map(i => {
    const tr = document.createElement('tr');
    const money = i.tags.includes('money');
    tr.append(node('td',i.id || 'No ID'),rowCell(i.staff,money),rowCell(i.bot,money),node('td',i.reason));
    return tr;
  }));
  $('more').hidden = filtered.length <= limit;
}
const labels = {phnumber:'phone',flowerrestriction:'flower restrictions',extrainstruction:'extra instructions',
  timeslot:'time slot',finalnumberofdelivery:'delivery status',type:'order type'};
function review(bot, staff, example) {
  if (!bot.rows.length && !staff.rows.length) throw Error('Both lists are empty. Check both workbooks before proceeding.');
  if (!bot.rows.length || !staff.rows.length) {
    $('message').textContent = (!bot.rows.length ? 'Draft' : 'Shop list') + ' has no delivery rows. Review every entry in the other file before taking action.';
    $('message').hidden = false;
  }
  const reviewHeaders = $('reviewHeaders').value.split(';').map(v=>v.trim()).filter(Boolean);
  const c = compareDeliverySheets(bot,staff,{crossIdCandidates:false,reviewHeaders});
  const manualRows = {staff:new Set(c.instructionRows.staff),bot:new Set(c.instructionRows.bot)};
  const manualLabel = 'Read the written instructions in the original sheet before acting.';
  const paired = new Set(c.uniqueIdPairs.map(p => p.id));
  const repeated = new Set(c.duplicateIdGroups.map(g => g.id));
  for (const [side, sheet] of [['staff',staff],['bot',bot]]) {
    for (const row of sheet.rows) {
      if (paired.has(row.id)) continue;
      const reason = !row.id ? 'Missing or unreadable ID' : repeated.has(row.id) ?
        'Repeated ID. Check every occurrence.' : side === 'staff' ? 'Missing from the draft' : 'Only in the draft';
      const flags = collectionReview(row);
      const messages = [reason,...flags.map(f=>reviewLabels[f])], tags = flags.length ? ['identity','money'] : ['identity'];
      if (manualRows[side].has(row.row)) { tags.push('notes'); messages.push(manualLabel); }
      issues.push({id:row.id,[side]:row,reason:messages.join(' '),tags});
    }
  }
  const unresolved = issues.length;
  const columns = new Map([...staff.table.columns,...bot.table.columns].map(c=>[c.key,c.header]));
  for (const p of c.uniqueIdPairs) {
    const tags = [], notes = p.collectionReview.map(f=>reviewLabels[f]);
    if (notes.length) tags.push('money');
    const fields = p.differences.map(d => labels[d.field] || columns.get(d.field) || d.field);
    if (fields.length) {
      tags.push('detail');
      notes.push('Changed or missing fields — ' + fields.join(', ') + '.');
    }
    for (const [field,label] of [['pack','Pack'],['revenue','Revenue'],['statedCollect','Collection']]) {
      const m = p.money[field];
      if (m.comparison === 'equal' || (field !== 'statedCollect' && m.staff.state === 'missing' && m.bot.state === 'missing')) continue;
      if (!tags.includes('money')) tags.push('money');
      if (field==='statedCollect' && p.collectionReview.some(f=>f==='conflict'||f==='invalid')) continue;
      notes.push(label + (m.comparison === 'different' ? ' differs.' : ' needs confirmation.'));
    }
    if (manualRows.staff.has(p.staffRow.row) || manualRows.bot.has(p.botRow.row)) {
      tags.push('notes');
      notes.push(manualLabel);
    }
    if (notes.length) issues.push({id:p.id,staff:p.staffRow,bot:p.botRow,reason:notes.join(' '),tags});
  }
  // A long list of routine notes must not bury missing stops or cash conflicts.
  const priority = item => item.tags.includes('identity') ? 0 : item.tags.includes('money') ? 1 : item.tags.includes('detail') ? 2 : 3;
  issues.sort((a,b)=>priority(a)-priority(b));
  for (const [label,value,warn] of [['Shop rows',staff.rows.length],['Draft rows',bot.rows.length],
    ['Unique ID pairs',paired.size],['Unpaired rows, both lists',unresolved,true]]) {
    const stat = node('div','');
    stat.className = warn && value ? 'stat warn' : 'stat';
    stat.append(node('b',value),label);
    $('stats').append(stat);
  }
  $('explain').textContent = (example ? 'Fictional example · ' : '') + staff.date +
    ' · Review each unpaired row and flagged pair in the original files. Blank amounts need confirmation. Verify the date and every collection with the shop.';
  const manual = $('instructions');
  const total = c.instructionRows.staff.length + c.instructionRows.bot.length;
  if (total) {
    manual.hidden = false;
    manual.append(node('summary','Review written instructions on ' + total + ' source row' + (total === 1 ? '' : 's')));
    manual.append(node('p','Open these rows in the original files, even when both sheets agree. A warning can miss unfamiliar wording. Check any other free-text columns separately.'));
    for (const [side,label] of [['staff','Shop'],['bot','Draft']]) {
      const rows = c.instructionRows[side];
      if (rows.length) manual.append(node('p',label + ' rows · ' + rows.join(', ')));
    }
  }
  render();
  $('results').hidden = false;
}

async function read(file, date) {
  if (!file || !/\.xlsx$/i.test(file.name) || !file.size || file.size > 12*1024*1024) {
    throw Error('Choose two nonempty .xlsx files up to 12 MB each.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const sha256 = Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('');
  return parseDeliveryBytes(bytes,{path:'',filename:file.name,sha256,sizeBytes:bytes.length,modifiedUtc:''},{date});
}
function sample(rows,headers=['ID','Name','Time slot','Collect'],tab='Orders') {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([headers,...rows]);
  XLSX.utils.book_append_sheet(book,sheet,tab);
  return new File([XLSX.write(book,{bookType:'xlsx',type:'array'})],'sample.xlsx');
}
function giftFile(side, corrected) {
  return sample([['G17','Sample recipient','Gift',corrected ? 0 : 1200,'Buyer paid in full. Do not collect.']],
    ['ID','Name','Type','Collect','Extra Instruction'],side);
}
async function compare(example) {
  if (example) reset();
  else clearResults();
  const run = revision;
  $('check').disabled = true;
  try {
    const gift = example==='gift' || example==='corrected';
    const corrected = example==='corrected';
    const date = example ? '2026-08-01' : $('date').value;
    if (!date) throw Error('Choose the delivery date for both lists.');
    const staff = await read(gift ? giftFile('Shop',corrected) : example ? sample([['A1','Sample A','AM',25],['A2','Sample B','PM',10],
      ['A3','Sample C','AM',15],['A4','Sample D','PM',0]]) : $('staff').files[0],date);
    if (revision !== run) return;
    const bot = await read(gift ? giftFile('Draft',corrected) : example ? sample([['A1','Sample A','PM',20],['A2','Sample B','PM',10],
      ['A2','Sample B','PM',10],['A4','Sample D','PM',0]]) : $('bot').files[0],date);
    if (revision !== run) return;
    if (staff.source.sha256 === bot.source.sha256) throw Error('These files are identical. Select an independent shop list and a separate draft.');
    review(bot,staff,example);
    if (gift) {
      $('scenarioText').textContent = corrected ?
        'In this example the owner checked the receipt and corrected both lists to ₹0 at the door. The checker reread the two revised files. No payment was processed.' :
        'Both lists tell the driver to collect ₹1,200. Both also say “Buyer paid in full. Do not collect.” Check the receipt with the owner before the driver leaves. Then try two corrected lists.';
      $('recheck').textContent = corrected ? 'Show original example' : 'Compare corrected example';
      $('recheck').onclick = () => compare(corrected ? 'gift' : 'corrected');
      $('scenario').hidden = false;
    }
  } catch (err) {
    if (revision !== run) return;
    clearResults();
    $('message').textContent = err.message.includes('Multiple delivery tables') ?
      'Multiple delivery tables found. Make a copy with just one table for the day.' : err.message;
    $('message').hidden = false;
  } finally {
    if (revision === run) $('check').disabled = false;
  }
}
$('example').onclick = () => compare(true);
$('gift').onclick = () => compare('gift');
$('check').onclick = () => compare(false);
$('reset').onclick = reset;
$('filter').onchange = () => { limit = 50; render(); };
$('more').onclick = () => { limit += 50; render(); };
for (const id of ['staff','bot','date','reviewHeaders']) $(id).oninput = clearResults;
window.addEventListener('pagehide', reset);
