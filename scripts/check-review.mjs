// Drive the bundled page logic against synthetic XLSX files. This tiny DOM
// fixture exercises event handlers, not browser layout or file permissions.
import {runInNewContext} from 'node:vm';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import XLSX from 'xlsx';

const zip=unzipSync(await readFile('release/Offline-pilot.zip'));
const html=new TextDecoder().decode(zip['Compare-deliveries.html']);
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
class Node {
  value=''; textContent=''; children=[];
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  closest(tag){assert.equal(tag,'table');return table;}
  get text(){return [this.textContent,...this.children.map(n=>n.text??n)].join(' ');}
}
const table=new Node(),events={};
const ui=Object.fromEntries([...html.matchAll(/\bid="([\w-]+)"/g)].map(m=>[m[1],new Node()]));
const document={createElement:()=>new Node(),getElementById:id=>ui[id]};
const window={addEventListener:(k,fn)=>events[k]=fn};
runInNewContext(script,{document,window,File,Blob,crypto,TextDecoder,TextEncoder,Uint8Array,ArrayBuffer,DataView},{timeout:10000});
await ui.gift.onclick();
assert.equal(ui.results.hidden,false,ui.message.text);
assert.match(ui.issues.text,/G17.*Gift order/);
assert.match(ui.instructions.text,/Shop rows · 2/);
await ui.recheck.onclick();
assert.equal(ui.results.hidden,false,ui.message.text);
assert.match(ui.issues.text,/written instructions/);
assert.doesNotMatch(ui.issues.text,/Gift order/);
function filter(name){ui.filter.value=name;ui.filter.onchange();}
filter('money');
assert.equal(ui.issues.children.length,0);
filter('notes');
assert.equal(ui.issues.children.length,1);
await ui.example.onclick();
assert.equal(ui.instructions.hidden,true);
assert.equal(ui.instructions.children.length,0);
function file(side){
  const book=XLSX.utils.book_new();
  const rows=Array.from({length:135},(_,i)=>['D'+i,'Fictional',80,'Unclassified test note '+i]);
  rows.push(['D135','Fictional',100,'','Paid via UPI']);
  if(side==='Shop')rows.push(['MISSING','Fictional',80,'','Unknown shorthand']);
  const data=[['ID','Name','Collect','Counter log','Remarks'],...rows];
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(data),side);
  return new File([XLSX.write(book,{bookType:'xlsx',type:'array'})],side+'.xlsx');
}
ui.staff.files=[file('Shop')];
ui.bot.files=[file('Draft')];
ui.date.value='2028-02-29';
ui.reviewHeaders.value='Bad heading';
await ui.check.onclick();
assert.equal(ui.results.hidden,true);
assert.match(ui.message.text,/heading/);
ui.reviewHeaders.value='Counter log';
await ui.check.onclick();
assert.equal(ui.results.hidden,false,ui.message.text);
assert.equal(ui.issues.children.length,50);
assert.match(ui.issues.children[0].text,/MISSING/);
assert.match(ui.issues.children[1].text,/D135.*payment/);
assert.doesNotMatch(ui.issues.text,/Unclassified test note/);
filter('notes');
ui.more.onclick();
ui.more.onclick();
assert.equal(ui.issues.children.length,137);
assert.equal(ui.more.hidden,true);
filter('money');
assert.equal(ui.issues.children.length,1);
ui.reviewHeaders.oninput();
assert.equal(ui.issues.children.length,0);
assert.equal(ui.results.hidden,true);
ui.reviewHeaders.value='';
ui.bot.files=ui.staff.files;
await ui.check.onclick();
assert.match(ui.message.text,/identical/);
const slow=ui.gift.onclick();
ui.reset.onclick();
await slow;
assert.equal(ui.results.hidden,true);
assert.equal(ui.issues.children.length,0);
events.pagehide();
assert.equal(ui.reviewHeaders.value,'');
console.log('Packaged comparison logic passed · gift, correction, 137 review items, priority, filters, custom headings, identical files, interrupted read and reset.');
