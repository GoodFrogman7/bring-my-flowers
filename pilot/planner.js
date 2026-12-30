import { addDays } from '../src/business/dates';
import { businessDay } from '../src/business/workflow';
import { headerRow, keepColumns, validateGrids } from '../src/business/discovery';
import { readDelimited } from '../src/business/dayImport';
import { readExcel } from './excel';
import { updateWorkList } from '../src/business/planUpdate';
import { stagesFor, proposePlan, buildPlan, answerPlan, classifyAsk,
  checkMoney, dayGroups, jobTitle, dailyBrief, needsDateOrder, dateOf } from '../src/business/planner';

const $=id=>document.getElementById(id);
const el=(tag,cls='',...children)=>{
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  node.append(...children.flat().filter(x=>x!=null&&x!==false));
  return node;
};
const div=(cls,...children)=>el('div',cls,...children);
const span=(text,cls='')=>el('span',cls,text);
const p=(text,cls='')=>el('p',cls,text);
const h=(level,title)=>el('h'+level,'',title);
// A decorative asset should never prevent an owner from opening their plan.
const icon=id=>$('i-'+id)?.content.firstElementChild?.cloneNode(true) ?? span('');
const btn=(label,fn,glyph='',cls='')=>{
  const b=el('button',cls,glyph?icon(glyph):null,label);
  b.type='button';
  b.onclick=fn;
  return b;
};
const glyph=(id,label,fn)=>{
  const b=btn('',fn,id,'pl-icon');
  b.setAttribute('aria-label',label); b.title=label;
  return b;
};
const field=(label,control)=>el('label','pl-field',span(label),control);
const input=(value='',type='text',limit=120)=>{
  const control=el('input');
  control.type=type;control.value=value;control.maxLength=limit;
  control.autocomplete='off';
  return control;
};
const select=(items,value,change)=>{
  const box=el('select');
  for(const [key,name] of items)box.add(new Option(name,String(key)));
  box.value=String(value);box.onchange=()=>change(box.value);
  return box;
};
const tick=(text,checked=false)=>{
  const control=input('','checkbox'); control.checked=checked;
  return {control,label:el('label','pl-tick',control,span(text))};
};
const fold=(title,...contents)=>el('details','pl-fold',el('summary','',title),...contents);
const labelFor={id:'Unique job ID',date:'Date due',item:'Job or item',name:'Customer or recipient',stage:'Current stage',time:'Time',place:'Destination',collect:'Amount due at handoff',payment:'Payment status',note:'Instructions',approval:'Approval',ordered:'Quantity ordered',made:'Quantity completed'};
const dateLabel=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const smallButton=(text,action,glyph)=>btn(text,action,glyph,'pl-plain');
const primary=(text,action,glyph)=>btn(text,action,glyph,'pl-primary');
const newGrid=(title,rows,rect=false)=>{
  const i=headerRow(rows);
  return keepColumns(title,rows,i,Array.from({length:rows[i]?.length||0},(_,n)=>n),rect);
};
const sampleGrid=(title,rows)=>newGrid(title,rows.map(row=>row.map(String)),true);
const zoneHere=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';

function scenario(print){
  const zone=print?zoneHere():'Asia/Kolkata';
  const today=businessDay(zone), day=addDays(today,1);
  if(print)return {name:'Paper & Press',zone,context:'We print short runs. An approved proof is required before production.',tables:[
    sampleGrid('Print runs',[
      ['Run','Customer','Job','Due date','Time','Stage','Ordered','Printed','Proof ID'],
      ['R14','Olive Kitchen','Foil labels',day,'09:00','Printing',120,90,'P1'],
      ['R16','East Market','Foil labels',day,'11:30','Confirmed',70,50,'P3'],
      ['R18','Kite Studio','Menu cards',day,'14:30','Printing',50,'','P1'],
      ['R20','Common Ground','Coffee sleeves',day,'16:00','Ready',200,200,'P2'],
      ['R21','Stone Café','Gift cards',today,'09:00','Collected',60,60,'P2']]),
    sampleGrid('Proofs',[['Proof ID','Signoff'],['P1','Approved'],['P2','Approved']])]};
  return {name:'Marigold & Co.',zone,context:'A neighbourhood florist in Gurugram. Gift buyers and recipients may be different people.',tables:[
    sampleGrid('Deliveries',[
      ['Order ID','Recipient','Item','Delivery date','Time','Area','Status','Collect','Instructions'],
      ['G17','Mira Sen','Birthday bouquet',day,'09:00','DLF Phase 1','Packed','₹1,200','Gift. Buyer paid in full by UPI. Do not collect from the recipient.'],
      ['G18','Leena Rao','White lilies',day,'10:30','Sector 43','Packed','₹0',''],
      ['G19','Harish Shah','Weekly flowers',day,'12:00','Golf Course Road','Preparing','₹0',''],
      ['G20','Kiran Roy','Orchid arrangement',day,'15:30','Sector 29','Confirmed','₹450',''],
      ['G21','Anil Jain','Table centrepieces',today,'17:30','Sector 56','Packed','₹0',''],
      ['G22','Dev Sharma','Rose bouquet',today,'11:00','Sector 15','Delivered','₹0',''],
      ['G23','Nila Bose','Sunflower bunch',addDays(day,1),'11:30','Sector 45','Confirmed','₹0','']]),
    sampleGrid('Payment log',[
      ['Order ID','Payment status','Channel','Amount recorded','Payer','Reference'],
      ['G17','Paid','UPI · Shop phone 2','₹1,200','Gift buyer','SAMPLE-017'],
      ['G18','Paid','UPI · Shop phone 1','₹850','Customer','SAMPLE-018'],
      ['G19','Prepaid','Subscription','₹600','Subscriber','SAMPLE-019'],
      ['G20','Unpaid','Pay on delivery','₹0','',''],
      ['G21','Paid','UPI · Shop phone 2','₹1,500','Customer','SAMPLE-021'],
      ['G22','Paid','Cash','₹650','Customer','SAMPLE-022'],
      ['G23','Paid','UPI · Shop phone 1','₹900','Customer','SAMPLE-023']])]};
}

export function startPlanner({storage,workspace,canPlan,vault,model}){
  const root=$('planner'), bar=document.querySelector('nav .tools');
  const note=div('pl-alert');note.setAttribute('role','alert');note.hidden=true;
  const surface=div('pl-surface');
  root.append(note,surface);root.hidden=false;
  let current=null, day='', filter='all', limit=25, modal=null, generation=0, busy=false;
  const warn=e=>{
    note.textContent=e instanceof Error?e.message:String(e);note.hidden=false;
    (modal||root).prepend(note);note.scrollIntoView({block:'nearest'});
  };
  function clearNotice(){note.hidden=true;note.textContent='';root.prepend(note);}
  function close(){if(modal){modal.close();modal.remove();modal=null;}clearNotice();}
  function dialog(title,...contents){
    close();
    modal=el('dialog','pl pl-dialog');
    const heading=h(2,title);heading.id='plTitle';
    modal.setAttribute('aria-labelledby',heading.id);
    const box=div('pl-inner',div('pl-between',heading,glyph('x','Close',close)),...contents);
    modal.append(box);document.body.append(modal);
    modal.oncancel=e=>{e.preventDefault();if(!busy)close();};
    modal.showModal();return box;
  }
  async function run(action){
    if(busy)return;
    clearNotice();busy=true;
    const container=modal||root;
    container.inert=true;container.setAttribute('aria-busy','true');
    try{await action();}catch(e){warn(e);}
    finally{container.inert=false;container.removeAttribute('aria-busy');busy=false;}
  }
  function screen(...content){
    generation++;close();surface.replaceChildren(...content);
    window.scrollTo(0,0);
  }
  const tools=btn('More tools',()=>{
    if(busy)return;
    const advanced=document.body.dataset.planner==='on';
    document.body.dataset.planner=advanced?'off':'on';
    root.hidden=advanced;
    tools.textContent=advanced?'Back to planner':'More tools';
    window.scrollTo(0,0);
  },'','bar pl-tools');
  const privacy=btn(storage?'Private vault':'On this device',()=>{
    const active=model();
    dialog('How your data stays local',
      div('pl-tip',icon('shield-check'),p(storage?'This workspace saves confirmed changes in an encrypted vault on this computer.':'This preview keeps records in this tab. Reloading or closing it clears them.')),
      h(3,'What reads my records?'),p('The planner reads the selected tables here. Rules match dates, IDs and instructions. No file is sent to a cloud AI service.'),
      h(3,'Language model'),p(active?'Ollama · '+active+' on this device. The planner only passes your typed question when you choose local AI. The model suggests a question type. Your rows stay in the planner. Advanced tools may also send selected headings or notes to this local model.':'No language model connected. The planner answers supported questions directly from your rows. There is no cloud fallback.'),
      h(3,'What should I protect?'),p('Keep original files and exports in a private folder. They are outside the vault. Browser extensions, device backups and screen sharing are outside this app’s control.'),
      p(storage?'Lock the vault when leaving this device. Use separate vaults for different owners.':'For saved records, use Open private workspace.cmd from the private package.','pl-muted'));
  },'shield-check','pl-privacy');
  bar.append(privacy,tools);
  window.addEventListener('bmf-lock',()=>{current=null;generation++;});
  function activate(book){
    buildPlan(book.tables,book.plan);
    current=book;day=addDays(businessDay(book.plan.zone),1);filter='all';limit=25;
    render();
  }
  function sample(print){
    const data=scenario(print),plan=proposePlan(data.tables,data.zone);
    plan.context=data.context;
    activate({...data,example:true,plan});
  }
  async function save(book,plan){
    buildPlan(book.tables,plan);
    if(book.example||!storage)return {...book,plan};
    const result=await workspace({action:'lab',op:book.id?'plan':'create',id:book.id||null,
      name:book.name,version:book.version||0,tables:book.id?undefined:book.tables,plan,confirmed:true});
    return {...book,id:result.id,version:result.version,archive:result.archive,tables:result.archive.tables,plan:result.archive.plan};
  }
  function openBook(shop){
    run(async()=>{
      const r=await workspace({action:'lab',op:'read',id:shop.id,name:shop.name,version:shop.version});
      const book={id:r.id,name:r.name,version:r.version,archive:r.archive,tables:r.archive.tables,plan:r.archive.plan};
      if(!book.plan)configure({...book,plan:proposePlan(book.tables,zoneHere())});
      else activate(book);
    });
  }
  async function readFiles(list){
    if(list.length>12||list.some(f=>f.size>4*1024*1024))throw Error('Choose up to 12 files of 4 MB or less each.');
    const tables=[];
    for(const file of list){
      const title=file.name.replace(/\.[^.]+$/,'').slice(0,96);
      if(/\.xlsx$/i.test(file.name)){
        const sheets=readExcel(new Uint8Array(await file.arrayBuffer()),true);
        if(sheets.length+tables.length>12)throw Error('Choose a workbook with 12 or fewer visible tables.');
        for(const s of sheets)tables.push(newGrid(title+' · '+s.name,s.read()));
      }else if(/\.(csv|tsv)$/i.test(file.name)){
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
        tables.push(newGrid(title,readDelimited(text,/\.tsv$/i.test(file.name)?'\t':','),true));
      }else throw Error('Use a CSV, TSV or XLSX file.');
    }
    return validateGrids(tables);
  }
  function updateRecords(){
    const book=current;
    const target=select(book.tables.map((t,i)=>[i,t.title]),book.plan.table,()=>{});
    const edit=el('textarea');edit.rows=4;edit.maxLength=2600000;
    const files=el('input');files.type='file';files.accept='.csv,.tsv,.xlsx';
    const preview=async()=>{
      const index=Number(target.value);
      if(files.files.length&&edit.value.trim())throw Error('Choose a file or paste one table. Use only one source.');
      if(!files.files.length&&!edit.value.trim())throw Error('Choose a full list or paste the revised table first.');
      const input=files.files.length?await readFiles([files.files[0]]):
        validateGrids([newGrid('Update',readDelimited(edit.value,edit.value.split('\n')[0].includes('\t')?'\t':','),true)]);
      if(input.length!==1)throw Error('Use a workbook with one sheet. Update one list at a time.');
      const {next,diff,projection,addedStages,reset}=updateWorkList({
        task:null,model:null,changes:[],...book.archive,tables:book.tables,plan:book.plan
      },index,input[0]);
      const changes=(label,items)=>items.length?fold(label+' · '+items.length,p(items.join(', '))):null;
      const removals=diff.removed.length;
      const confirm=tick('I reviewed the IDs leaving this plan. This is the complete list.');
      const apply=primary('Update records',()=>run(async()=>{
        if(removals&&!confirm.control.checked)return;
        let updated=next,version=book.version;
        if(book.id){
          const r=await workspace({action:'lab',op:'updatePlan',id:book.id,name:book.name,version,
            tables:input,index,removedCount:removals,confirmed:true});
          updated=r.archive;version=r.version;
        }
        current={...book,version,archive:updated,tables:updated.tables,plan:updated.plan};
        filter='all';limit=25;render();
        const msg=p('Updated '+book.tables[index].title+'. The original file is unchanged.','pl-tip pl-saved-msg');
        msg.setAttribute('role','status');surface.prepend(msg);
      }),'check');
      apply.disabled=!!removals;confirm.control.onchange=()=>{apply.disabled=!confirm.control.checked;};
      dialog('Review changes',p(book.name+' · '+book.tables[index].title),
        changes('New IDs',diff.added),changes('Changed IDs',diff.changed),changes('Leaving the list',diff.removed),
        p(diff.unchanged+' unchanged. '+reset+' owner decisions will reset.','pl-muted'),
        addedStages.length?p('New stages stay on hold until you review them in workflow settings. '+addedStages.map(s=>s.label).join(', '),'pl-tip pl-caution'):null,
        h(3,'After this update · '+dateLabel(day)),p(dailyBrief(projection.jobs,day,projection.unmatched.length),'pl-tip'),
        removals?confirm.label:null,apply);
    };
    const sample=book.example&&book.name==='Paper & Press'?smallButton('Try the new proof list',()=>{
      target.value='1';files.value='';edit.value='Proof ID,Signoff\nP1,Approved\nP2,Approved\nP3,Approved';
    },'clipboard-list'):null;
    dialog('Update records',p('Bring in one complete list for '+book.name+'. Keep the same column names. I’ll compare IDs before you confirm.'),
      field('List to update',target),field('Choose a complete CSV, TSV or Excel file',files),field('Or paste the full table with column names',edit),
      sample,primary('Preview changes',()=>run(preview),'arrow-right'));
  }
  function home(){
    const saved=div('pl-saved');saved.hidden=true;
    const picker=el('input');picker.type='file';picker.multiple=true;picker.accept='.csv,.tsv,.xlsx';picker.hidden=true;
    const area=btn('',()=>picker.click(),'','pl-drop');
    area.append(div('pl-emblem',icon('file-up')),h(2,'Choose your files'),p('or drop spreadsheets here','pl-muted'),span('Excel, CSV or TSV','pl-type'));
    area.addEventListener('dragover',e=>{e.preventDefault();area.classList.add('over');});
    area.ondragleave=()=>area.classList.remove('over');
    area.ondrop=e=>{e.preventDefault();area.classList.remove('over');if(e.dataTransfer.files.length)read(e.dataTransfer.files);};
    picker.onchange=()=>{if(picker.files.length)read(picker.files);picker.value='';};
    function read(files){
      const list=Array.from(files);
      run(async()=>prepare(await readFiles(list)));
    }
    function prepare(raw){
      const tables=validateGrids(raw);
      configure({tables,plan:proposePlan(tables,zoneHere()),name:''});
    }
    function paste(){
      const a=el('textarea');a.rows=7;a.maxLength=2600000;
      a.placeholder='Order ID,Item,Due date,Status\n101,Bouquet,2027-01-14,Ready';
      dialog('Paste a work list',field('Include column names on the first line',a),
        p('Copy rows from a spreadsheet or use comma-separated text.','pl-muted'),
        primary('Review columns',()=>run(()=>{
          const delimiter=a.value.split('\n')[0].includes('\t')?'\t':',';
          prepare([newGrid('Pasted list',readDelimited(a.value,delimiter),true)]);
        }),'arrow-right'));
      a.focus();
    }
    const card=(title,detail,g,fn)=>btn(div('pl-col',el('strong','',title),span(detail,'pl-muted')),fn,g,'pl-sample');
    screen(div('pl-welcome',
      current?smallButton('Back to '+current.name,render,'arrow-left'):null,
      h(1,'Plan tomorrow’s work'),p('Start with your orders, bookings or jobs. You’ll review the details before anything is saved.','pl-lead'),
      saved,area,picker,div('pl-caption',smallButton('Paste a table',paste,'clipboard-list'),span(storage?'Saved only after you confirm':'Preview only · clears on reload','pl-muted')),
      div('pl-example-title',h(3,'Try a sample business'),span('Fictional data','pl-muted')),
      div('pl-pair',card('Flower shop','Catch a paid gift','flower-2',()=>sample(false)),card('Print shop','Match jobs to approvals','printer',()=>sample(true)))));
    if(storage){
      const ticket=generation;
      workspace({action:'list'}).then(({shops})=>{
        if(ticket!==generation)return;
        const plans=shops.filter(s=>s.lab);
        if(plans.length){
          saved.hidden=false;saved.append(h(3,'On this computer'),...plans.map(s=>btn(s.name,()=>openBook(s),'folder-open','pl-saved-row')));
        }
      }).catch(e=>{if(ticket===generation)warn(e);});
    }
  }


  function configure(book,editing=false){
    const plan=structuredClone(book.plan);
    const name=input(book.name,'text',60);name.readOnly=!!book.id||!!book.example;
    const zone=input(plan.zone,'text',80);zone.setAttribute('list','plannerZones');
    const zones=el('datalist');zones.id='plannerZones';
    const common=['UTC','Asia/Kolkata',zoneHere(),...(Intl.supportedValuesOf?.('timeZone')||[])];
    zones.append(...[...new Set(common)].map(z=>new Option(z,z)));
    const context=el('textarea');context.maxLength=500;context.rows=2;context.value=plan.context;
    context.placeholder='e.g. We deliver weekly flowers and one-off gifts.';
    const chooser=div('pl-stack'),steps=div('pl-stack'),preview=div('pl-stack'),feedback=p('','pl-tip');
    const dateHelp=div('pl-stack'),omitted=p('','pl-muted');
    const format=select([['','Choose date order'],['dmy','Day / Month / Year'],['mdy','Month / Day / Year']],plan.dateOrder||'',v=>{
      plan.dateOrder=v||undefined;update();
    });
    const formatLabel=field('How are dates written in this file?',format);
    const dateExample=p('','pl-muted');
    dateHelp.append(formatLabel,dateExample);
    function reviewFields(){
      const grid=base();
      const unused=grid.headers.filter((_,i)=>!Object.values(plan.fields).includes(i)&&!plan.links.some(l=>l.from===i));
      omitted.hidden=!unused.length;
      omitted.textContent='Outside the checks · '+unused.join(', ')+'. Still included in the source records.';
      dateHelp.hidden=!needsDateOrder(grid,plan.fields);
      if(!dateHelp.hidden&&!plan.dateOrder){
        dateExample.textContent='Choose once for the whole list. ISO dates always use year-month-day.';
        throw Error('I need to know whether the day or month comes first.');
      }
      if(!dateHelp.hidden){
        const cell=grid.rows.map(r=>r.cells[plan.fields.date]).find(v=>/^\d{1,2}[/-]/.test(v));
        const parsed=cell&&dateOf(cell,plan.dateOrder);
        dateExample.textContent=parsed?cell+' means '+dateLabel(parsed)+'.':'Check the date order. Some dates could not be read.';
      }
    }
    const base=()=>book.tables[plan.table];
    const issue=e=>{feedback.className='pl-tip pl-caution';feedback.textContent=e.message;};
    function update(){
      try{
        clearNotice();
        plan.zone=zone.value.trim();plan.context=context.value.trim();
        reviewFields();
        const {jobs,unmatched}=buildPlan(book.tables,plan);
        const target=addDays(businessDay(plan.zone),1);
        const {held,ready,undated}=dayGroups(jobs,target);
        const dated=jobs.filter(j=>j.date).length;
        const message=dated?(jobs.length===1?'One record. ':jobs.length+' records. ')+'Tomorrow, '+ready.length+' open and '+held.length+' held.':'I couldn’t read any due dates. Check the date column and format.';
        feedback.className='pl-tip'+(!dated||undated.length||unmatched.length?' pl-caution':'');
        feedback.textContent=message+(undated.length===1?' One job needs a date.':undated.length?' '+undated.length+' still need dates.':'')+(unmatched.length?' '+unmatched.length+' unmatched supporting rows.':'');
      }catch(e){issue(e);}
    }
    const options=grid=>[[-1,'Choose a column'],...grid.headers.map((s,i)=>[i,s])];
    function showStages(){
      steps.replaceChildren();
      if(!plan.stages.length){
        steps.append(p('Without a stage column, jobs are grouped by date.','pl-muted'));return;
      }
      steps.append(p('I found these labels. Confirm the order and tell me which ones stop work.','pl-muted'));
      const move=(i,j)=>{
        const stage=plan.stages.splice(i,1)[0];plan.stages.splice(j,0,stage);
        showStages();steps.querySelectorAll('select')[j].focus();
      };
      plan.stages.forEach((s,i)=>{
        const up=glyph('arrow-up','Move '+s.label+' up',()=>move(i,i-1));
        const down=glyph('arrow-down','Move '+s.label+' down',()=>move(i,i+1));
        up.disabled=i===0;down.disabled=i===plan.stages.length-1;
        const how=select([['open','Open'],['pause','On hold'],['closed','Closed']],s.kind,v=>{s.kind=v;update();});
        how.setAttribute('aria-label','Treatment of '+s.label);
        steps.append(div('pl-order',span(String(i+1),'pl-step'),el('strong','',s.label),how,up,down));
      });
    }
    function buildFields(){
      chooser.replaceChildren();
      const grid=base();
      function mapped(k){
        const control=select([[-1,k==='date'||k==='id'?'Choose a column':'Skip field'],...options(grid).slice(1)],plan.fields[k]??-1,value=>{
          if(Number(value)<0) delete plan.fields[k];else plan.fields[k]=Number(value);
          if(k==='stage'){
            try{plan.stages=stagesFor(grid,plan.fields);showStages();}
            catch(e){issue(e);return;}
          }
          update();
        });
        return field(labelFor[k],control);
      }
      const fields=Object.keys(labelFor);
      chooser.append(div('pl-pair',mapped('id'),mapped('date'),mapped('stage'),mapped('item')),dateHelp);
      const extras=fields.filter(k=>!['id','date','stage','item'].includes(k));
      const additional=fold('Check other fields',div('pl-pair',...extras.map(mapped)));
      chooser.append(omitted,additional);
      for(const link of plan.links){
        const linked=book.tables[link.table];
        const col=(label,k,g)=>field(label,select(options(g),link[k],value=>{link[k]=Number(value);update();}));
        chooser.append(h(3,'Match '+linked.title),p('Each job needs one matching record. Missing or duplicate matches go to review.','pl-muted'),
          div('pl-pair',col('ID in '+grid.title,'from',grid),col('ID in '+linked.title,'key',linked),
            col('Check this column','value',linked),field('Treat as',select([['note','Instructions'],['approval','Approval'],['payment','Payment status']],link.role,v=>{link.role=v;update();}))));
      }
      preview.replaceChildren(...book.tables.map(g=>{
        const content=fold(g.title+' · '+g.rows.length+' rows',...g.rows.slice(0,2).map(row=>sourceTable(g,row)));
        return content;
      }));
      showStages();update();
    }
    const choose=select(book.tables.map((g,i)=>[i,g.title]),plan.table,v=>{
      const next=proposePlan(book.tables,zone.value.trim(),Number(v));
      Object.assign(plan,next);plan.dateOrder=undefined;format.value='';buildFields();
    });
    const savePlan=()=>run(async()=>{
      if(!name.value.trim()){name.focus();throw Error('What do you call this business?');}
      plan.zone=zone.value.trim();plan.context=context.value.trim();
      reviewFields();
      const setup=p=>JSON.stringify([p.links,p.fields,p.table,p.stages,p.dateOrder]);
      const changed=setup(plan)!==setup(book.plan);
      if(changed&&book.plan.reviews.length){
        if(!confirm('Changing the workflow clears the previous owner decisions. Continue?'))return;
        plan.reviews=[];
      }
      const checked=buildPlan(book.tables,plan);
      const dated=checked.jobs.filter(j=>j.date);
      if(!dated.length)throw Error('I need at least one valid due date. Choose the right column or correct your list.');
      const result=await save({...book,name:name.value.trim()},plan);
      activate(result);
    });
    const cancel=()=>{if(current)render();else home();};
    screen(div('pl-top',smallButton('Back',cancel,'arrow-left')),
      h(1,editing?'Your workflow':'Does this look right?'),
      p('I found '+book.tables.length+' '+(book.tables.length===1?'list':'lists')+'. Check the matches and put the steps in the order you use.','pl-lead'),
      div('pl-setup',div('pl-box pl-stack',h(2,'Your business'),div('pl-pair',field('Business name',name),field('Time zone',zone)),zones,
        field('About your business · optional note for your team',context),
        book.tables.length>1?field('Main work list',choose):null,h(2,'Column matches'),chooser),
        div('pl-col pl-stack',div('pl-box pl-stack',h(2,'Workflow'),steps,preview,
          feedback,p(book.example?'Fictional data. Changes last until you leave.':storage?'Saves all selected tables and columns in the local vault. Remove private fields before importing.':'Temporary preview. The planner keeps these rows until you close or reload this tab.','pl-muted'),
          primary(storage&&!book.example?'Save and open plan':'Open plan',savePlan,'arrow-right')))));
    zone.onchange=update;buildFields();if(!name.value)name.focus({preventScroll:true});
  }

  function sourceTable(grid,row){
    const list=el('dl','pl-evidence');
    for(const [i,name] of grid.headers.entries())list.append(el('dt','',name),el('dd','',row.cells[i]||'Blank'));
    return div('pl-stack',p(grid.title+' · record '+row.row,'pl-muted'),list);
  }
  function dayName(date,today){return date===today?'Today':date===addDays(today,1)?'Tomorrow':dateLabel(date);}
  function changeDay(value){
    day=value;filter='all';limit=25;render();
  }
  function changeFilter(value){
    filter=value;limit=25;render();
  }
  function jobCard(job,showDate=false){
    const state=job.state==='held'?'Review':job.state==='done'?'Closed':job.stage||'Open';
    const details=[job.id,job.item?job.name:'',job.place,showDate?job.time:'',job.review?.noCollection?'Nothing due':showDate&&job.collect?'Recorded '+job.collect:''].filter(Boolean);
    const when=showDate?(job.date?dateLabel(job.date):'No date'):job.time||'Any time';
    const text=div('pl-col',el('strong','',jobTitle(job)),span(details.join(' · ')||'Row '+job.source.row,'pl-muted'));
    if(job.remaining>0)text.append(span(job.remaining+' left to make','pl-quantity'));
    const b=btn('',()=>openJob(job),'','pl-job');
    b.append(span(when,'pl-time'),text,span(state,'pl-label '+job.state),icon('chevron-right'));
    return b;
  }
  function openJob(job){
    const {tables,plan}=current, grid=tables[plan.table];
    const money=checkMoney(job);
    const summary=div('pl-sub',p([job.id,job.name,job.place].filter(Boolean).join(' · ')),p([job.date?dateLabel(job.date):'Date missing',job.time,job.stage].filter(Boolean).join(' · ')));
    const contents=[summary];
    if(job.collect||job.payment)contents.push(div('pl-amount',span(money?'Listed amount · verify first':'Due at handoff'),el('strong','',job.collect||'Unknown')),job.payment?p('Recorded payment status · '+job.payment):null);
    if(job.note)contents.push(el('blockquote','pl-quote',job.note));
    if(job.approval)contents.push(p('Approval · '+job.approval));
    if(job.remaining!==null)contents.push(p(job.remaining+' left to make according to this row.'));
    if(job.review?.noCollection)contents.push(p('Owner confirmed nothing is due. The original amount stays in the source row.','pl-tip'));
    if(job.review?.date)contents.push(p('The owner supplied this date.','pl-muted'));
    for(const key of ['made','ordered','time','place']){
      if(job.review?.[key])contents.push(p('Owner entry · '+labelFor[key]+' · '+job.review[key],'pl-muted'));
    }
    if(job.review?.noteChecked)contents.push(p('The owner reviewed the instructions.','pl-muted'));
    if(job.issues.length)contents.push(div('pl-tip pl-caution pl-stack',...job.issues.map(i=>p(i.text))));
    contents.push(fold('View source · record '+job.source.row,sourceTable(grid,job.source)));
    for(const ref of job.support){
      const table=tables[ref.table],row=table.rows.find(r=>r.row===ref.row);
      contents.push(fold('View '+ref.name+' · '+(ref.value||'Missing value'),sourceTable(table,row),
        ref.role==='payment'?p('This entry came from a shop file. Confirm the receipt in your payment app.','pl-muted'):null));
    }
    const actions=div('pl-actions');
    function decide(change){
      run(async()=>{
        const reviews=plan.reviews.filter(r=>r.row!==job.source.row);
        if(change)reviews.push({row:job.source.row,...job.review,...change});
        current=await save(current,{...plan,reviews});filter='all';render();
        const updated=buildPlan(current.tables,current.plan).jobs.find(j=>j.source.row===job.source.row);
        const result=updated.state==='held'?'Other checks remain.':updated.state==='done'?'Closed in this plan.':'On the plan for '+dateLabel(updated.date)+'.';
        const status=div('pl-tip pl-saved-msg',icon('circle-check'),p((job.id||'Row '+job.source.row)+' · '+result+' Source files unchanged.'));
        status.setAttribute('role','status');surface.prepend(status);
      });
    }
    const fixDate=job.issues.some(i=>i.kind==='date');
    const fixNote=job.issues.some(i=>i.kind==='note');
    const confirmPay=tick('I checked the receipt. Nothing is due at handoff.');
    const read=tick('I reviewed the instructions. This work can go ahead.');
    const date=input('','date');
    const inputs=[];
    if(job.state==='held')for(const key of ['made','ordered','time','place']){
      const col=plan.fields[key];
      if(col===undefined||job.source.cells[col].trim()||job.review?.[key]||
        !job.issues.some(i=>i.kind===key||(i.kind==='count'&&(key==='ordered'||key==='made'))))continue;
      const count=key==='made'||key==='ordered',control=input('',key==='time'?'time':'text',count?9:180);
      if(count)control.inputMode='numeric';
      inputs.push([key,control]);
      contents.push(field(labelFor[key]+' · leave blank if unsure',control));
    }
    if(job.state==='held'&&(money||fixNote||fixDate||inputs.length)){
      if(money)contents.push(confirmPay.label);
      if(fixNote)contents.push(read.label);
      if(fixDate)contents.push(field('Confirmed due date',date));
      const submit=primary('Update plan',()=>{
        const change={};
        if(money&&confirmPay.control.checked)change.noCollection=true;
        if(fixNote&&read.control.checked)change.noteChecked=true;
        if(fixDate&&date.value)change.date=date.value;
        for(const [key,control] of inputs)if(control.value.trim())change[key]=control.value.trim();
        if(Object.keys(change).length)decide(change);
      },'check');
      submit.disabled=true;
      const valid=()=>{submit.disabled=!confirmPay.control.checked&&!read.control.checked&&!date.value&&!inputs.some(([,c])=>c.value.trim());};
      for(const c of [date,confirmPay.control,read.control,...inputs.map(([,c])=>c)])c.oninput=valid;
      actions.append(submit);
    }else if(job.state==='open')actions.append(primary('Mark done',()=>decide({done:true}),'check'));
    if(job.review)actions.append(smallButton('Undo owner decisions',()=>decide(null),'undo-2'));
    if(!actions.childElementCount)actions.append(btn('Back to plan',close));
    contents.push(p('Only this plan changes. No payment, message or delivery is sent.','pl-muted'),actions);
    dialog(jobTitle(job),...contents);
  }


  function askBox(jobs){
    const area=div('pl-ask');
    const q=input('','text',300);q.placeholder='Ask about an order, a destination or a hold…';
    q.setAttribute('aria-label','Ask about your work');
    const submit=glyph('arrow-up','Ask the planner',()=>ask(q.value));submit.className='pl-primary';
    const answer=div('pl-answer');answer.setAttribute('aria-live','polite');answer.hidden=true;
    const prompts=['What needs attention?',current.plan.fields.place!==undefined?'Where are we going?':'What comes first?',
      current.plan.fields.collect!==undefined||current.plan.fields.payment!==undefined?'Which payments need checking?':
      current.plan.fields.made!==undefined?'What’s left to make?':'What’s due today?'];
    const suggestions=div('pl-prompts',...prompts.map(s=>smallButton(s,()=>{q.value=s;ask(s);})));
    const dismiss=glyph('x','Clear answer',()=>{request++;answer.replaceChildren();answer.hidden=true;q.value='';q.focus();});
    let request=0;
    async function ask(raw,withModel=false){
      const question=raw.trim();if(!question){q.focus();return;}
      const turn=++request;
      const ctx=generation;
      answer.hidden=false;
      const known=classifyAsk(question);
      let guess;
      if(withModel&&canPlan&&storage&&model()){
        answer.replaceChildren(p('Interpreting your question on this computer…'));
        try{
          const response=await fetch('/interpret',{method:'POST',headers:{'Content-Type':'application/json','X-BMF-Session':await vault.unlock()},
            body:JSON.stringify({question}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(62000)});
          if(response.status===401)vault.expired();
          if(response.ok)guess=await response.json();
        }catch{ /* keep the local answers available */ }
      }
      if(ctx!==generation||turn!==request)return;
      const reply=answerPlan(jobs,current.plan,day,question,guess);
      answer.replaceChildren(div('pl-between',el('strong','',reply.message),dismiss));
      if(withModel)answer.append(p(guess&&guess.intent!=='unknown'?'Local AI suggested the question type. Check the matching records below.':'No usable local suggestion. Try a shorter question.','pl-muted'));
      if(reply.rows.length){
        const result=div('pl-results');answer.append(result);
        const more=btn('Show more',()=>append());
        let count=0;
        function append(){
          more.remove();
          result.append(...reply.rows.slice(count,count+15).map(job=>jobCard(job,true)));
          count+=15;
          if(count<reply.rows.length)result.append(more);
        }
        append();
      }else if(!withModel&&known.intent==='unknown'&&known.when!=='unknown'&&model()&&storage&&reply.message.startsWith('I can check dates')){
        answer.append(smallButton('Interpret this question with '+model()+' locally',()=>ask(question,true),'message-circle'));
      }
      answer.scrollIntoView({block:'nearest'});
    }
    q.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();ask(q.value);}};
    q.oninput=()=>{request++;answer.hidden=true;};
    area.append(div('pl-search',icon('message-circle'),q,submit),suggestions,answer);return area;
  }

  function render(){
    const {name,plan,tables,example}=current;
    const today=businessDay(plan.zone),tomorrow=addDays(today,1);
    const {jobs,unmatched}=buildPlan(tables,plan);
    const {dated,ready,held,finished,undated}=dayGroups(jobs,day);
    const past=jobs.filter(j=>j.date&&j.date<today&&j.state!=='done');
    const date=input(day,'date');date.setAttribute('aria-label','Choose a plan date');date.min='1901-01-01';date.max='2199-12-31';
    date.onchange=()=>{if(date.value&&date.validity.valid)changeDay(date.value);};
    const tab=(title,id,count)=>{
      const button=btn(title+'  '+count,()=>changeFilter(id),'','pl-tab');
      button.setAttribute('aria-pressed',String(filter===id));return button;
    };
    const top=div('pl-between pl-top',smallButton('Businesses',home,'arrow-left'),
      div('pl-actions',span(example?'Sample business':storage?'Saved in vault':'Temporary plan','pl-type'),smallButton('Update records',updateRecords,'file-up')));
    const picker=div('pl-calendar',...[[today,'Today'],[tomorrow,'Tomorrow']].map(([d,label])=>{
      const b=btn(label,()=>changeDay(d),'','pl-day');b.setAttribute('aria-pressed',String(day===d));return b;
    }),date);
    const header=div('pl-between pl-hd',div('pl-col',h(1,name),span(plan.zone.replaceAll('_',' ')+'  ·  '+tables.length+' '+(tables.length===1?'list':'lists'),'pl-muted')),picker);
    const flow=div('pl-flow');
    const group=(s,i)=>{
      const rows=dated.filter(j=>j.stage===s.label);
      const id='stage'+i;
      const b=btn('',()=>changeFilter(filter===id?'all':id),'','pl-stage');
      b.setAttribute('aria-pressed',String(filter===id));
      b.append(span(String(i+1),'pl-step'),div('pl-col',el('strong','',s.label),s.kind==='pause'?span('Paused','pl-muted'):null),span(String(rows.length),'pl-count'));
      flow.append(b);
    };
    plan.stages.forEach(group);
    if(!plan.stages.length)flow.append(p('This list has no stage field. I can group by date and flag missing information.','pl-muted'));
    const side=div('pl-side',div('pl-between',h(2,'Workflow'),glyph('pencil','Edit workflow',()=>configure(current,true))),flow);
    if(plan.context)side.append(p(plan.context,'pl-context'));
    const sourceDetails=fold('Business records',...tables.map(t=>p(t.title+' · '+t.rows.length+' rows')),
      p('All dates in this list','pl-muted'));
    const days=[...new Set(jobs.map(j=>j.date).filter(Boolean))];
    const jump=select([['','Jump to a date'],...days.map(d=>[d,dateLabel(d)])],'',value=>{if(value)changeDay(value);});
    jump.setAttribute('aria-label','Jump to an imported date');
    sourceDetails.append(jump);
    side.append(sourceDetails);
    const urgent=held.find(checkMoney)||held[0]||undated[0];
    const brief=div('pl-brief');
    if(urgent){
      const issue=urgent.issues.find(i=>['payment','collection'].includes(i.kind))||urgent.issues[0];
      const title=checkMoney(urgent)?'Check a collection':!urgent.date?'Confirm a date':'One thing to check';
      brief.append(div('pl-between',h(3,title),icon('circle-alert')),
        p([urgent.id,jobTitle(urgent)].filter(Boolean).join(' · '),'pl-key'),
        p(urgent.collect&&checkMoney(urgent)?'The list shows '+urgent.collect+'. '+issue.text:issue.text),btn('Review '+(urgent.id||'row '+urgent.source.row),()=>openJob(urgent),'arrow-right','pl-next'));
    }else{
      brief.classList.add('pl-clear');
      brief.append(div('pl-between',h(3,'No holds on this date'),icon('circle-check')),
        p(ready.length?'Open the first job to check its source or record progress.':'There are no open jobs for this date.'));
    }
    const extras=div('pl-extra');
    for(const [items,label] of [[undated,'Missing dates'],[past,'Past due']]){
      if(items.length)extras.append(smallButton(label+' · '+items.length,()=>dialog(label,p('Open a record to review it.'),...items.slice(0,100).map(j=>jobCard(j,true)),items.length>100?p('Showing the first 100 rows. Review the full list at the source.'):null),'calendar-clock'));
    }
    if(unmatched.length)extras.append(smallButton('Unmatched records · '+unmatched.length,()=>dialog('Unmatched records',p('These rows have no matching job. Check your ID columns before relying on the plan.'),...unmatched.slice(0,100).map(r=>p(r.name+' · row '+r.row))),'circle-alert'));
    const left=div('pl-stack',brief,side,extras);
    const stage=filter.startsWith('stage')?plan.stages[Number(filter.slice(5))]:undefined;
    const rows=stage?dated.filter(j=>j.stage===stage.label):filter==='ready'?ready:filter==='held'?held:filter==='done'?finished:dated;
    const heading=h(2,dayName(day,today));
    const filters=div('pl-filters',tab('All','all',dated.length),tab('Open','ready',ready.length),tab('Review','held',held.length),tab('Closed','done',finished.length));
    const list=div('pl-list');
    function more(){
      list.replaceChildren(...rows.slice(0,limit).map(j=>jobCard(j)));
      if(rows.length>limit)list.append(btn('Show 25 more',()=>{limit+=25;more();}));
    }
    more();
    if(!rows.length){
      const next=days.find(x=>x>day)||days.at(-1);
      list.append(p(!dated.length?'No jobs dated '+dateLabel(day)+'.':'No matching jobs for this filter.','pl-empty'));
      if(!dated.length&&next)list.append(smallButton('View '+dateLabel(next),()=>changeDay(next),'calendar-days'));
      else if(dated.length)list.append(smallButton('Show all',''===filter?render:()=>changeFilter('all'),'list-checks'));
    }
    const pane=div('pl-board',div('pl-between pl-title',heading,span(dateLabel(day),'pl-muted')),
      p(dailyBrief(jobs,day,unmatched.length),'pl-summary'),askBox(jobs),filters,
      stage?smallButton('Clear stage · '+stage.label,()=>changeFilter('all'),'x'):null,
      list);
    screen(top,header,div('pl-layout',left,pane));
  }
  home();
}
