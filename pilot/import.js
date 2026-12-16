import {labels,likelyHeader,project,readDelimited,validColumns,suggestions} from '../src/business/dayImport';
import {readExcel} from './excel';

const $=id=>document.getElementById(id);
const text=(tag,value)=>{
  const n=document.createElement(tag);
  n.textContent=value;
  return n;
};

async function fingerprint(header) {
  const bytes=new TextEncoder().encode(JSON.stringify(header));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function setupImport({storage,business,accepted}) {
  let sheets,rows,at,signature,preview,strictWidth,turn=0;
  const fields=labels.map((name,i)=>{
    const label=text('label',['ID · required','Name or alias · required','Zone','Time slot','Collect (₹)'][i]);
    const select=document.createElement('select');
    select.onchange=render;
    label.append(select);
    $('choices').append(label);
    return select;
  });
  const columns=()=>fields.map(s=>Number(s.value));
  function clear(error='') {
    $('mapError').textContent=error;
    $('applySheet').disabled=true;
    $('receipt').textContent='';
    $('preview').replaceChildren();
    preview=null;
  }
  function render() {
    clear();
    try {
      preview=project(rows,at,columns(),strictWidth);
      const {stops,issues,unclear}=preview;
      const table=document.createElement('table');
      const line=table.createTHead().insertRow();
      ['Row',...labels].forEach(value=>line.append(text('th',value)));
      const body=table.createTBody();
      for(const s of stops.slice(0,3)){
        const tr=body.insertRow();
        for(const value of [s.row,s.id,s.name,s.zone,s.slot,s.collect]) tr.insertCell().textContent=value||'—';
      }
      $('preview').replaceChildren(table);
      $('receipt').textContent=stops.length+' stops · '+issues.length+' identity checks'+
        (unclear?' · '+unclear+' unclear amounts excluded':'')+' · First '+Math.min(3,stops.length)+' shown';
      $('applySheet').disabled=false;
    }catch(error){ clear(error.message); }
  }
  async function chooseHeader() {
    const current=++turn;
    $('choices').hidden=true;
    $('keepChoices').hidden=true;
    $('matching').textContent='';
    at=$('headerRow').valueAsNumber-1;
    const header=rows[at];
    if (!header?.some(Boolean)) return clear('Choose the row containing your column names.');
    clear();
    const key=storage ? await fingerprint(header) : null;
    if (current!==turn) return;
    signature=key;
    const layout=business()?.layout;
    const remembered=layout && layout.signature===key && validColumns(layout.columns,header.length);
    const selected=remembered ? layout.columns : suggestions(header);
    fields.forEach((field,i)=>{
      field.replaceChildren(new Option(i<2?'Choose a column':'Skip this field','-1'));
      header.forEach((name,col)=>{
        if(name) field.add(new Option((col+1)+' · '+name.slice(0,80),String(col)));
      });
      field.value=String(selected[i]);
      if (field.selectedIndex<0) field.selectedIndex=0;
    });
    $('matching').textContent=remembered ? 'Using this business’s saved choices. Check them before continuing.' :
      'Suggested from the headings on this computer. Check every match before continuing.';
    $('choices').hidden=false;
    $('remember').checked=false;
    $('keepChoices').hidden=!storage;
    render();
  }
  function chooseSheet() {
    ++turn;
    rows=[];
    $('headerRow').value='';
    $('choices').hidden=true;
    $('keepChoices').hidden=true;
    $('matching').textContent='';
    try{
      rows=sheets[$('sheetTab').selectedIndex].read();
      $('headerRow').max=rows.length;
      $('headerRow').value=likelyHeader(rows)+1;
      chooseHeader();
    }catch(error){clear(error.message);}
  }
  $('headerRow').oninput=chooseHeader;
  $('sheetTab').onchange=chooseSheet;
  $('pickSheet').onclick=()=>{
    if (!$('business').reportValidity() || !$('service').reportValidity()) return;
    $('sheetFile').click();
  };
  $('sheetFile').onchange=async()=>{
    const file=$('sheetFile').files[0];
    $('sheetFile').value='';
    if(!file) return;
    const current=++turn;
    $('importNote').hidden=false;
    $('importNote').textContent='Reading this file on your device…';
    try{
      if(!file.size || file.size>4000000 || !/\.(xlsx|csv|tsv)$/i.test(file.name))
        throw Error('Choose a non-empty .xlsx, CSV or TSV file up to 4 MB.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(current!==turn || !$('start').open) return;
      strictWidth=!/\.xlsx$/i.test(file.name);
      if(strictWidth){
        const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        sheets=[{name:'Text file',read:()=>readDelimited(raw,/\.tsv$/i.test(file.name)?'\t':',')}];
      }else sheets=readExcel(bytes);
      $('sheetTab').replaceChildren(...sheets.map(s=>new Option(s.name)));
      $('target').textContent=$('business').value+' · '+$('service').value;
      $('importNote').hidden=true;
      $('mapSheet').showModal();
      $('mapSheet').scrollTop=0;
      chooseSheet();
    }catch{
      $('importNote').textContent='Could not read this file. Try an unencrypted .xlsx or UTF-8 CSV or TSV for one day (up to 4 MB).';
    }
  };
  $('applySheet').onclick=()=>{
    if(!preview || ($('roster').value.trim() && !confirm('Replace the draft route with these rows?'))) return;
    accepted(preview.roster,storage && $('remember').checked ? {signature,columns:columns()} : null);
    $('importNote').textContent=preview.stops.length+' stops ready. Check the service date and add any updates below.';
    $('importNote').hidden=false;
    $('mapSheet').close();
  };
  function reset(){
    ++turn;
    sheets=rows=signature=preview=null;
    $('sheetTab').replaceChildren();
    fields.forEach(s=>s.replaceChildren());
    $('target').textContent='';
    clear();
  }
  $('mapSheet').onclose=reset;
  return reset;
}
