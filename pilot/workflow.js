import {answerMissing,questionsForRow} from '../src/business/ownerInput';
import {addDays} from '../src/business/dates';
import {businessDay,operators,contrast,describeCondition,fieldValues,okStage,usableColumn} from '../src/business/workflow';
import {reviewRefresh,requiredKeys} from '../src/business/refresh';
import {runQueue} from '../src/business/workQueue';

const asTable=(title,[headers,...rows])=>({title,headers,rows:rows.map((cells,i)=>({cells,row:i+2}))});
export const deviceZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
export function businessExamples(){
  const zone=deviceZone(),day=businessDay(zone);
  const base={kind:'custom',table:0,id:0,status:1,value:-1,limit:-1,zone};
  const jobs=[
    ['Run','Stage','Finish','Ordered','Printed','Proof ID'],
    ['R14','Printing','Foil','120','90','P1'],['R15','Printing','Matte','120','90','P2'],
    ['R16','Printing','Foil','70','50','P3'],['R17','Printing','Foil','60','60','P4'],
    ['R18','Printing','Foil','50','','P1'],['R19','Paused','Foil','100','0','P1']
  ];
  const proofs=[['Proof ID','Signoff'],['P1','Approved'],['P2','Approved'],['P4','Waiting']];
  return [
    {name:'Print shop',headline:'Which runs need more foil labels?',prompt:'Match each short run to an approved proof. R16 is missing proof P3. R18 is missing a print count.',
      tables:[asTable('Print runs',jobs),asTable('Proofs',proofs)],next:{index:1,grid:[...proofs,['P3','Approved']]},
      rule:{...base,stage:'Printing',team:'Print desk',workflow:{task:'Check the remaining foil labels',
        all:[{field:2,op:'equals',arg:'Foil'},{field:4,op:'belowField',arg:'3'}],
        link:{table:1,field:5,key:0,verify:1,expected:'Approved'}}}},
    {name:'Equipment rental',headline:'Which returns need a check?',prompt:'Look two days ahead. A missing return date needs a person to check the booking.',
      tables:[asTable('Rental counter',[['Hire','Stage','Return by','Condition log'],['H1','Out',day,''],['H2','Out',addDays(day,3),''],
        ['H3','Out','',''],['H4','Out',day,'Filed'],['H5','Returned',day,'']])],
      next:{index:0,grid:[['Hire','Stage','Return by','Condition log'],['H1','Out',day,'Filed'],['H2','Out',addDays(day,3),''],
        ['H3','Out',addDays(day,1),''],['H4','Out',day,'Filed'],['H5','Returned',day,'']]},
      rule:{...base,stage:'Out',team:'Rental counter',workflow:{task:'Review the return and request a condition log',
        all:[{field:2,op:'due',arg:'2'},{field:3,op:'missing',arg:''}]}}},
    {name:'Bakery',headline:'Which batches are short?',prompt:'There is no status column here. Compare trays ready with trays promised for pickup. A blank count needs checking.',
      tables:[asTable('Bake sheet',[['Batch','Channel','Ready','Promised'],['B1','Pickup','3','5'],['B2','Café','1','3'],
        ['B3','Pickup','4','4'],['B4','Pickup','','6']])],
      next:{index:0,grid:[['Batch','Channel','Ready','Promised'],['B1','Pickup','5','5'],['B2','Café','1','3'],
        ['B3','Pickup','4','4'],['B4','Pickup','5','6']]},
      rule:{...base,status:-1,stage:'',team:'Bake team',workflow:{task:'Check the tray shortage before pickup',
        all:[{field:1,op:'equals',arg:'Pickup'},{field:2,op:'belowField',arg:'3'}]}}}
  ];
}

// Use the same import preview for handwritten records and spreadsheets.
export function manualPanel(ui,destination,accept){
  const {node,small,stack,button,textInput,label,link,bold,div}=ui;
  const name=textInput('My records','text',140),names=node('textarea');
  names.rows=4;names.placeholder='Session ID\nCourse\nRoom\nDue date';names.spellcheck=false;
  const form=stack();
  function setup(){
    const title=destination?destination().title:name.value.trim();
    const headers=destination?destination().headers:names.value.split('\n').map(s=>s.trim()).filter(Boolean);
    if(!title||!headers.length||headers.length>64||new Set(headers).size!==headers.length)
      throw Error('Name the list and use one distinct field per line, up to 64 fields.');
    if(!destination&&headers.some(h=>!usableColumn(h)))throw Error('Use non-contact fields and stable record codes. Leave personal, banking and login fields out.');
    const rows=stack(),readers=[];
    function add(){
      if(readers.length>=30)throw Error('Enter up to 30 records at once.');
      const inputs=headers.map(()=>textInput('','text',500));
      const read=()=>inputs.map(el=>el.value.trim());
      const card=div('wfCondition',div('sfGrid',...headers.map((h,i)=>label(h,inputs[i]))),
        link('Remove record',()=>{readers.splice(readers.indexOf(read),1);card.remove();}));
      rows.append(card);readers.push(read);
    }
    add();name.disabled=names.disabled=true;
    form.replaceChildren(bold(title),rows,button('+ Another record',add),
      button('Review these records',()=>{
        const records=readers.map(read=>read());
        if(!records.length||records.some(row=>!row.some(Boolean)))throw Error('Complete or remove the empty record.');
        const grid=[headers,...records];
        if(destination&&destination().title!==title)throw Error('Reselect the intended destination.');
        accept(title,grid);
      },'primary'),link('Discard these rows and change fields',()=>{name.disabled=names.disabled=false;form.replaceChildren();}));
  }
  return node('details','sfFacts',node('summary','',destination?'Enter new records by hand':'Start without a spreadsheet'),
    stack(small('Use short codes instead of customer names. Keep a stable ID for each record. Leave unknown facts blank.'),
      destination?null:label('List name',name),destination?null:label('Your fields, one per line',names),
      button('Set up entry form',()=>{if(!form.childElementCount)setup();else form.scrollIntoView({block:'nearest'});}),form));
}

export function askOwner(ui,archive,routine,eligible,index,apply){
  if(!eligible.size)return null;
  const {node,stack,small,button,label,textInput,div,bold,select}=ui;
  const t=archive.tables[routine.table],questions=[];
  for(const n of eligible){
    const row=index.get(n);
    for(const q of questionsForRow(archive,routine,row))questions.push({...q,row:n});
  }
  if(!questions.length)return null;
  if(archive.task?.table===routine.table)return small('This table is in training. Verify the missing facts in your original list and use a separate workspace.');
  const pick=select(questions.slice(0,60).map((q,i)=>[i,q.question]),0),body=stack();
  function draw(){
    const q=questions[Number(pick.value)],preview=stack();
    const value=textInput('',q.kind==='date'?'date':'text',24);
    if(q.kind!=='date'){value.inputMode='decimal';value.placeholder='Quantity in the original units';}
    value.oninput=()=>preview.replaceChildren();
    body.replaceChildren(label(q.question,value),
      button('Preview answer',()=>{
        preview.replaceChildren();
        const answer={number:routine.number,row:q.row,field:q.field,value:value.value};
        const result=answerMissing(archive,answer);
        const change=result.tables[routine.table].rows.at(-1);
        preview.append(bold('Owner entry · '+t.headers[q.field]+' = '+change.cells[q.field]));
        impacts(archive,result,[routine.table],line=>preview.append(small(line)));
        preview.append(small('This changes only the local copy and replaces the last undo. Confirm the fact with the owner first.'),
          button('Confirm owner entry',()=>apply(answer,result),'primary'));
      }),preview);
  }
  pick.onchange=draw;draw();
  return node('details','sfFacts',node('summary','','Questions for the owner · '+questions.length),
    div('wfCondition',small('Use the original records. Unknown values can stay on hold.'),
      questions.length>1?label(questions.length>60?'First 60 unanswered questions':'Choose a question',pick):null,body));
}

function impacts(archive,next,tables,show){
  for(const r of (archive.routines??[]).filter(r=>r.enabled&&(tables.includes(r.table)||tables.includes(r.workflow?.link?.table)))){
    const count=a=>{
      const q=runQueue(a,r,undefined,r.number);
      return q.active.length+' open, '+q.held.reduce((n,g)=>n+g.rows.length,0)+' held';
    };
    show(r.team+' · '+count(archive)+' → '+count(next));
  }
}
export function refreshPanel(ui,archive,which,readSelected,onApply){
  const {node,small,stack,button,textInput,select,label,box,bold,heading}=ui;
  const panel=stack(),preview=stack();
  function setup(){
    preview.replaceChildren();
    const index=Number(which.value),t=archive.tables[index],keys=requiredKeys(archive,index);
    const key=select(columns(t),keys.length===1?keys[0]:-1);
    key.onchange=()=>preview.replaceChildren();
    panel.replaceChildren(label('Stable ID in both versions',key),button('Preview changes',()=>{
      preview.replaceChildren();
      const grid=readSelected(),id=Number(key.value);
      const result=reviewRefresh(archive,index,grid,id);
      const {added,changed,removed,unchanged}=result;
      const headingText=added.length+' new · '+changed.length+' changed · '+removed.length+' removed · '+unchanged+' unchanged';
      preview.append(bold(headingText));
      if(!added.length&&!changed.length&&!removed.length){preview.append(small('This matches the current list.'));return;}
      for(const [text,ids] of [['Added',added],['Changed',changed],['Leaving this list',removed]])if(ids.length)
        preview.append(node('details','sfFacts',node('summary','',text+' · '+ids.length),small(ids.join(' · '))));
      const before=new Map(t.rows.map(r=>[r.cells[id],r.cells]));
      const after=new Map(result.tables[index].rows.map(r=>[r.cells[id],r.cells]));
      for(const v of changed.slice(0,4)){
        const old=before.get(v),next=after.get(v);
        preview.append(small(v+' · '+t.headers.flatMap((h,i)=>old[i]===next[i]?[]:[h+' from '+(old[i]||'blank')+' to '+(next[i]||'blank')]).join(' · ')));
      }
      impacts(archive,{...archive,tables:result.tables},[index],line=>preview.append(small(line)));
      const confirm=textInput('','checkbox');
      preview.append(small('Changed records and changed supporting evidence need fresh checks. One undo is available until the next import or training on this table.'),
        node('label','',confirm,'This is the complete current list. Replace it and remove '+removed.length+' absent records.'),
        button('Apply reviewed changes',async()=>{
          if(!confirm.checked)throw Error('Confirm the full replacement and removal count.');
          if(index!==Number(which.value)||id!==Number(key.value)||JSON.stringify(readSelected())!==JSON.stringify(grid))
            throw Error('The import changed. Preview it again.');
          await onApply(index,grid,id,removed.length,headingText);
        },'primary'));
    }));
  }
  which.onchange=setup;setup();
  return box(heading('Review a full replacement'),small('Check the selected fields. Only the workspace copy changes. Your original files stay untouched.'),panel,preview);
}

const columns=t=>[[-1,'Choose a field'],...t.headers.flatMap((h,i)=>usableColumn(h)?[[i,h]]:[])];
const observed=(t,n,stage=false)=>[['','Choose a value'],...(n<0?[]:fieldValues(t,n))
  .filter(v=>!stage||okStage(v)).map(v=>[v,v])];
export function describeRule(tables,r){
  const t=tables[r.table],lines=[];
  if(r.status>=0)lines.push(t.headers[r.status]+' = '+r.stage);
  if(r.kind==='due')lines.push(t.headers[r.value]+' through today');
  if(r.kind==='balance')lines.push(t.headers[r.value]+' > 0');
  if(r.kind==='stock')lines.push(t.headers[r.value]+' ≤ '+t.headers[r.limit]);
  if(r.workflow){
    lines.push(...r.workflow.all.map(c=>describeCondition(t,c)));
    const l=r.workflow.link;
    if(l){
      const ref=tables[l.table];
      lines.push(t.headers[l.field]+' → '+ref.title+' / '+ref.headers[l.key]+' · '+ref.headers[l.verify]+' = '+l.expected);
    }
  }
  return lines.join('  ·  ');
}

export function workflowEditor(ui,host,tables,index,id,status,invalidate,seed){
  const {node,small,stack,button,link,textInput,select,label,div,bold,spread}=ui;
  const t=tables[index],task=textInput(seed?.task??'','text',140),rows=stack(),entries=[];
  task.placeholder='e.g. Check stock before confirming pickup';
  const hints=stack(),one=textInput('','text',120),two=textInput('','text',120);
  const examples=node('details','sfFacts',node('summary','','Teach with two examples'),
    stack(small('Enter two exact IDs from your list. Pick a job to act on and a similar one to skip. Suggestions are possible explanations.'),
      label('Include this ID',one),label('Skip this ID',two),button('Find differences',()=>{
        hints.replaceChildren();
        const key=Number(id.value),col=Number(status.value);
        if(key<0)throw Error('Choose the unique record ID first.');
        const find=x=>{
          const value=x.value.trim(),hits=t.rows.filter(r=>value&&r.cells[key]===value);
          if(hits.length!==1)throw Error('Each example needs one exact, unique ID.');
          return hits[0];
        };
        const a=find(one),b=find(two),options=contrast(t,key,col,a.row,b.row);
        if(col>=0&&a.cells[col]!==b.cells[col])hints.append(small('The stages differ. Check the stage selection above.'));
        if(!options.length)hints.append(small('No reliable difference in repeated categories or blanks. Choose another pair or set a date or quantity check yourself.'));
        for(const {condition,count} of options)hints.append(link('Use '+describeCondition(t,condition)+' · '+count+' of '+t.rows.length+' rows',()=>add(condition)));
      }),hints));
  for(const input of [one,two,id,status])input.addEventListener('input',()=>hints.replaceChildren());
  function add(c={field:-1,op:'equals',arg:''}){
    if(entries.length>=6)throw Error('Use up to six checks in a routine.');
    const field=select(columns(t),c.field),op=select(Object.entries(operators),c.op),right=stack();
    let arg;
    function draw(value=''){
      arg=null;right.replaceChildren();
      const key=op.value;
      if(['missing','present'].includes(key))return;
      const compare=['aboveField','belowField','differs'].includes(key);
      arg=compare?select(columns(t),value||-1):key==='equals'?select(observed(t,Number(field.value)),value):textInput(value,'text',18);
      right.append(label(compare?'Compare with':key==='equals'?'Observed value':key==='due'?'Days ahead · 0 means today':'Limit in the same units',arg));
      if(key==='equals'&&field.value!=='-1'&&arg.options.length===1)right.append(small('Use a column with 1–60 distinct short values.'));
    }
    field.onchange=op.onchange=()=>draw();
    draw(c.arg);
    const get=()=>({field:Number(field.value),op:op.value,arg:arg?.value??''});
    const group=div('wfCondition',spread(bold('Check'),link('Remove',()=>{
      entries.splice(entries.indexOf(get),1);group.remove();invalidate();
    })),label('Field',field),label('Condition',op),right);
    entries.push(get);rows.append(group);invalidate();
  }
  const l=seed?.link;
  const table=select([[-1,'No supporting list'],...tables.flatMap((x,i)=>i===index?[]:[[i,x.title]])],l?.table??-1);
  const verifyPanel=stack();
  let getLink=()=>undefined;
  function drawLink(v){
    const to=Number(table.value),other=tables[to];
    verifyPanel.replaceChildren();getLink=()=>undefined;
    if(!other)return;
    const field=select(columns(t),v?.field??-1),key=select(columns(other),v?.key??-1),verify=select(columns(other),v?.verify??-1);
    const expected=select(observed(other,Number(verify.value),true),v?.expected??'');
    verify.onchange=()=>expected.replaceChildren(...observed(other,Number(verify.value),true).map(([x,n])=>new Option(n,x)));
    verifyPanel.append(label('Match this field',field),label('To a unique key in '+other.title,key),label('Check this field in '+other.title,verify),
      label('Required value',expected),small('A missing match, duplicate key, hold or unconfirmed value stops this task for review.'));
    getLink=()=>({table:to,field:Number(field.value),key:Number(key.value),verify:Number(verify.value),expected:expected.value});
  }
  table.onchange=()=>drawLink();drawLink(l);
  host.append(label('What should someone do?',task),examples,small('All checks must pass. Use one unit per comparison.'),rows,button('+ Add a check',()=>add()));
  if(tables.length>1)host.append(label('Require a second list',table),verifyPanel);
  if(seed)seed.all.forEach(add);
  return ()=>({task:task.value,all:entries.map(fn=>fn()),link:getLink()});
}
