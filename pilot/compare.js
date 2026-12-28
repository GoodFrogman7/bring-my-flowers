import * as XLSX from 'xlsx';
import { parseDeliveryBytes, compareDeliverySheets } from '../src/business/sheetTables';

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
  $('message').textContent = $('explain').textContent = $('heading').textContent = '';
  $('check').disabled = false;
  $('issues').replaceChildren();
  $('stats').replaceChildren();
  $('filter').value = 'all';
}
function reset() {
  for (const id of ['staff','bot','date']) $(id).value = '';
  clearResults();
}
function render() {
  const filter = $('filter').value;
  const filtered = issues.filter(i => filter === 'all' || i.tags.includes(filter));
  $('heading').textContent = filtered.length ? `Review ${filtered.length} ${filtered.length === 1 ? 'item' : 'items'}` : 'No items in this view';
  $('issues').replaceChildren(...filtered.slice(0,limit).map(i => {
    const tr = document.createElement('tr');
    for (const text of [i.id || 'No ID', i.staff ?? '—', i.bot ?? '—', i.reason]) tr.append(node('td',text));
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
  const c = compareDeliverySheets(bot,staff,{crossIdCandidates:false});
  const paired = new Set(c.uniqueIdPairs.map(p => p.id));
  const repeated = new Set(c.duplicateIdGroups.map(g => g.id));
  for (const [side, sheet] of [['staff',staff],['bot',bot]]) {
    for (const row of sheet.rows) {
      if (paired.has(row.id)) continue;
      const reason = !row.id ? 'Missing or unreadable ID' : repeated.has(row.id) ?
        'Repeated ID. Check every occurrence.' : side === 'staff' ? 'Missing from the draft' : 'Only in the draft';
      issues.push({id:row.id,[side]:row.row,reason,tags:['identity']});
    }
  }
  const unresolved = issues.length;
  const columns = new Map([...staff.table.columns,...bot.table.columns].map(c=>[c.key,c.header]));
  for (const p of c.uniqueIdPairs) {
    const tags = [], notes = [];
    const fields = p.differences.map(d => labels[d.field] || columns.get(d.field) || d.field);
    if (fields.length) {
      tags.push('detail');
      notes.push('Changed or missing fields — ' + fields.join(', '));
    }
    for (const [field,label] of [['pack','Pack'],['revenue','Revenue'],['statedCollect','Collection']]) {
      const m = p.money[field];
      if (m.comparison === 'equal' || (field !== 'statedCollect' && m.staff.state === 'missing' && m.bot.state === 'missing')) continue;
      tags.push('money');
      notes.push(label + (m.comparison === 'different' ? ' differs' : ' needs confirmation'));
    }
    if (notes.length) issues.push({id:p.id,staff:p.staffRow.row,bot:p.botRow.row,reason:notes.join('. '),tags});
  }
  for (const [label,value,warn] of [['Shop rows',staff.rows.length],['Draft rows',bot.rows.length],
    ['Unique ID pairs',paired.size],['Unpaired rows, both lists',unresolved,true]]) {
    const stat = node('div','');
    stat.className = warn && value ? 'stat warn' : 'stat';
    stat.append(node('b',value),label);
    $('stats').append(stat);
  }
  $('explain').textContent = (example ? 'Fictional example · ' : '') + staff.date +
    ' · Review each unpaired row and flagged pair in the original files. Blank amounts need confirmation. Verify the date and every collection with the shop.';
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
function sample(rows) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([['ID','Name','Time slot','Collect'],...rows]);
  XLSX.utils.book_append_sheet(book,sheet,'Orders');
  return new File([XLSX.write(book,{bookType:'xlsx',type:'array'})],'sample.xlsx');
}
async function compare(example) {
  if (example) reset();
  else clearResults();
  const run = revision;
  $('check').disabled = true;
  try {
    const date = example ? '2026-08-01' : $('date').value;
    if (!date) throw Error('Choose the delivery date for both lists.');
    const staff = await read(example ? sample([['A1','Sample A','AM',25],['A2','Sample B','PM',10],
      ['A3','Sample C','AM',15],['A4','Sample D','PM',0]]) : $('staff').files[0],date);
    if (revision !== run) return;
    const bot = await read(example ? sample([['A1','Sample A','PM',20],['A2','Sample B','PM',10],
      ['A2','Sample B','PM',10],['A4','Sample D','PM',0]]) : $('bot').files[0],date);
    if (revision !== run) return;
    if (staff.source.sha256 === bot.source.sha256) throw Error('These files are identical. Select an independent shop list and a separate draft.');
    review(bot,staff,example);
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
$('check').onclick = () => compare(false);
$('reset').onclick = reset;
$('filter').onchange = () => { limit = 50; render(); };
$('more').onclick = () => { limit += 50; render(); };
for (const id of ['staff','bot','date']) $(id).oninput = clearResults;
window.addEventListener('pagehide', reset);
