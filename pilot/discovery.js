import {readExcel} from './excel';
import {readDelimited} from '../src/business/dayImport';
import {todayIST,addDays} from '../src/business/dates';
import {words,replyLanguage,say} from '../src/business/dayLanguage';
import {headerRow,keepColumns,newArchive,inspectTables,suggestTask,candidate,inputAllowed,
  startTraining,correct,signals,effective,appendRecords,evaluate,watchList,toggleWatch} from '../src/business/discovery';
import {resetModel} from '../src/business/discovery';
import {understand,queues,choices,runQueue,validateRule,operate,usableColumn} from '../src/business/workQueue';
import {classifier} from '../src/business/fitLocal';

function sample(){
  const jobs=[['Ticket ID','Device','Issue','Team','Stage','Due date']];
  const log=[['Ticket ID','Date','Stage']];
  const problems=['screen cracked','glass damage','cracked display','screen flicker','glass broken',
    'battery hot','battery dead','charging fault','charging socket','battery swap',
    'screen broken','glass cracked','screen damage','charging issue','battery failure','broken glass'];
  const day=todayIST();
  for(const [i,p] of problems.entries()){
    const id='R-'+String(101+i);
    jobs.push([id,['Handset','Tablet','Laptop'][i%3],p,i<5?'Display':i<10?'Power':'',i%5===0?'Hold':'Open',addDays(day,i-8)]);
    log.push([id,addDays(day,-22+i),'Received']);
    if(i<12)log.push([id,addDays(day,-21+i),'Diagnosed']);
    if(i<10)log.push([id,addDays(day,-19+i),'Ready']);
  }
  log.push(['R-999',day,'Received']);
  return newArchive([keepColumns('Repair tickets',jobs,0,[0,1,2,3,4,5]),keepColumns('Job history',log,0,[0,1,2])]);
}
export function discoveryLab(ui){
  const {page,error,node,div,stack,box,row,bold,small,heading,label,textInput,select,button,link,
    badge,spread,invoke,workspace,storage,desk,exit}=ui;
  let company,archive,example=false,inputs=[],mode,report,reference,notice='',selectedTable=0;
  let cursor=0,search='',filter='waiting',trial=null;
  const section=(text)=>node('h3','',text);
  const info=text=>div('sfBox',text);
  function clear(){
    company={id:null,name:'',version:0};archive=null;example=false;inputs=[];notice='';reference=todayIST();
    selectedTable=0;cursor=0;search='';filter='waiting';trial=null;
  }
  async function start(saved){
    clear();
    if(saved){
      const r=await workspace({action:'lab',op:'read',id:saved.id,version:saved.version,name:saved.name});
      if(!r.archive)throw Error('Reopen this workspace to load its tables.');
      company={id:r.id,version:r.version,name:r.name};archive=r.archive;
    }
    show(archive?'overview':'import');
  }
  function demo(){
    clear();example=true;company.name='Bench & Bolt';archive=sample();show('overview');
  }
  function leave(){
    if((inputs.length||archive&&!example&&!company.id)&&!confirm('Leave without keeping this temporary data?'))return;
    clear();exit();
  }
  async function commit(op,request,local){
    if(storage&&!example){
      const r=await workspace({...company,action:'lab',op,...request,confirmed:true});
      const active=desk();
      if(active&&active.id===r.id&&active.version===company.version)active.version=r.version;
      company={id:r.id,name:r.name,version:r.version};archive=r.archive;
    }else archive=local();
  }
  function show(tab,focus=true){
    mode=tab;
    page.replaceChildren(error);error.hidden=true;
    const title=archive?company.name:'Discover your business';
    page.append(div('sfIntro',spread(row(link('All businesses',leave),badge(example?'Fictional · not saved':company.id?'Saved on this PC':'Local analysis',example)),
      archive&&button('Add records',()=>show('append'))),node('h1','',title)));
    if(tab==='import'||tab==='append')intake(tab==='append');
    else{
      report=inspectTables(archive.tables,reference);
      const menu=div('sfStep');
      for(const [key,name] of [['overview','Business map'],['sources','Sources'],['issues','Checks · '+report.findings.length],
        ['work','Work queue'],['model','Train model'],['watches','Automations'],['review','Review queue']]){
        const b=button(name,()=>show(key));b.setAttribute('aria-current',String(mode===key));menu.append(b);
      }
      page.append(menu);
      if(notice){const n=info(notice);n.setAttribute('role','status');page.append(n);notice='';}
      if(tab==='overview')overview();
      if(tab==='sources')sources();
      if(tab==='issues')checks();
      if(tab==='work')dailyWork();
      if(tab==='model')train();
      if(tab==='watches')automations();
      if(tab==='review')queue();
    }
    if(focus)window.scrollTo(0,0);
  }

  function add(title,grid){
    if(inputs.length>=12)throw Error('Use up to twelve tables.');
    const at=headerRow(grid);
    const choose=i=>!!grid[at]?.[i]&&!/phone|mobile|contact|address|email|password|token|secret|aadhaar|फोन|पता/i.test(grid[at][i]);
    inputs.push({title,grid,at,picks:Array.from(grid[at]??[],(_,i)=>choose(i))});
  }
  async function readFiles(files){
    const before=inputs.length;
    try{
      if(files.length>12)throw Error('Choose up to 12 files.');
      for(const file of files){
        if(file.size>4000000)throw Error('Use files under 4 MB each.');
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(/\.xlsx$/i.test(file.name)){
          for(const tab of readExcel(bytes,true))add(file.name+' · '+tab.name,tab.read());
        }else if(/\.(csv|tsv)$/i.test(file.name)){
          add(file.name,readDelimited(new TextDecoder('utf-8',{fatal:true}).decode(bytes),/\.csv$/i.test(file.name)?',':'\t'));
        }else throw Error('Use Excel XLSX, CSV or TSV.');
      }
      show(mode);
    }catch(e){inputs.length=before;throw e;}
  }
  const project=s=>keepColumns(s.title,s.grid,s.at,s.picks.flatMap((yes,i)=>yes?[i]:[]));
  function sourceCard(s){
    const remove=link('Remove',()=>{inputs=inputs.filter(t=>s!==t);show(mode);});
    const card=box(spread(section(s.title),remove));
    if(s.grid.length<2){card.append(small('No data below the headings. Remove this tab.'));return card;}
    const head=select(Array.from({length:Math.min(40,s.grid.length)},(_,i)=>[i,'Row '+(i+1)+' · '+(s.grid[i]||[]).join(' / ').slice(0,65)]),s.at);
    head.onchange=()=>{s.at=Number(head.value);s.picks=[];show(mode);};
    const title=textInput(s.title,'text',140);
    title.oninput=()=>{s.title=title.value;};
    const choices=div('sfGrid'),preview=div('sfBox');
    function update(){
      try{
        const t=project(s);
        preview.className='sfBox';
        preview.replaceChildren(bold(t.rows.length+' records · '+t.headers.length+' columns'),
          small('Source row '+t.rows[0].row+': '+t.rows[0].cells.map(v=>v||'—').join(' / ').slice(0,280)));
      }catch(e){preview.className='sfError';preview.textContent=e.message;}
    }
    (s.grid[s.at]||[]).forEach((h,i)=>{
      if(!h?.trim())return;
      const check=textInput('','checkbox');check.checked=!!s.picks[i];
      check.onchange=()=>{s.picks[i]=check.checked;update();};
      choices.append(node('label','',check,h));
    });
    update();
    card.append(div('sfGrid',label('Table name',title),label('Header',head)),choices,preview);
    return card;
  }
  function intake(append){
    const uploader=node('input');uploader.type='file';uploader.multiple=!append;uploader.accept='.xlsx,.csv,.tsv';
    uploader.onchange=()=>invoke(()=>readFiles([...uploader.files]));
    const business=textInput(company.name,'text',60);
    business.oninput=()=>{company.name=business.value;};
    const which=append?tableSelect():null;
    const paste=node('textarea');paste.placeholder='Include column headings';paste.rows=4;paste.spellcheck=false;
    const addPasted=button('Add table',()=>{
      if(!paste.value.trim()||paste.value.length>1000000)throw Error('Paste a table of up to 1 million characters.');
      add('Table '+(inputs.length+1),readDelimited(paste.value,paste.value.includes('\t')?'\t':','));show(mode);
    });
    const left=stack(box(heading(append?'Add to one existing table':'No template required'),
      append?label('Destination',which):label('Business name',business),
      label('Select XLSX, CSV or TSV files',uploader),
      node('details','sfFacts',node('summary','','Paste a table'),stack(paste,addPasted))),
      ...inputs.map(sourceCard));
    if(append)left.prepend(link('Cancel import',()=>{inputs=[];show('overview');}));
    const confirmSelection=textInput('','checkbox');
    if(inputs.length)left.append(box(heading('Confirm selection'),
      small(storage&&!example?'Selected records, rules and models are stored in this encrypted vault. Check for private data.':'This is a temporary session. Reloading discards changes.'),
      node('label','',confirmSelection,'I checked the selected columns and source rows.'),button(append?'Append records':'Analyze on this device →',async()=>{
        if(!confirmSelection.checked)throw Error('Confirm the source selection first.');
        company.name=company.name.trim();
        if(!company.name)throw Error('Give the business a name.');
        const tables=inputs.map(project);
        if(append){
          if(tables.length!==1)throw Error('Append one table at a time.');
          const index=Number(which.value);
          const output=appendRecords(archive,index,tables[0]);
          await commit('append',{index,tables},()=>output);trial=null;
          notice='Added '+tables[0].rows.length+' records. New rows have workspace row numbers.';
        }else{
          const output=newArchive(tables);
          await commit('create',{tables},()=>output);
        }
        inputs=[];show('overview');
      },'primary')));
    page.append(div('sfPane',left,box(heading(append?'Append only':'How discovery works'),
      small(append?'Keep the same columns in the same order. Include only new records. This adds rows, not an update by ID. Leave unknown labels blank.':
        'Select any rectangular business tables. We inspect repeated values, identifier overlaps and dated events. No register or schedule template is required.'),
      info('4 MB per file · 12 tables · 64 selected columns per table · 10,000 records total. Dates use YYYY-MM-DD or DD/MM/YYYY.'))));
  }

  const tableSelect=()=>select(archive.tables.map((t,i)=>[i,t.title]),selectedTable);
  const oneRow=(t,r)=>div('sfLine',bold(t.title+' · row '+r.row),small(t.headers.map((h,i)=>h+': '+(r.cells[i]||'—')).join(' · ')));
  function evidence(i,ids,text='View source'){
    const t=archive.tables[i];
    const group=node('details','sfFacts',node('summary','',text+' · '+ids.length));
    group.ontoggle=()=>{
      if(!group.open||group.childElementCount>1)return;
      const rows=new Map(t.rows.map(r=>[r.row,r]));
      for(const id of ids.slice(0,12))if(rows.has(id))group.append(oneRow(t,rows.get(id)));
      if(ids.length>12)group.append(small('First 12 shown. Use Sources to search the full table.'));
    };
    return group;
  }
  function overview(){
    const t=archive.tables;
    const {links,flows,findings,profiles}=report;
    const task=suggestTask(profiles);
    const numbers=[[t.length,'Tables'],[t.reduce((n,v)=>n+v.rows.length,0),'Records'],
      [links.length,'Possible links'],[findings.length,'Check groups']];
    const stats=div('metrics',...numbers.map(([n,title])=>div('metric',node('strong','',String(n)),node('span','',title))));
    const diagram=box(heading('How the records fit together'));
    for(const [i,x] of t.entries()){
      const ps=profiles[i],ids=ps.filter(p=>p.shape==='identifier'),dates=ps.filter(p=>p.shape==='date');
      const main=ids.find(p=>p.unique===p.filled&&p.filled===x.rows.length);
      const level=flows.some(f=>f.table===i)?'Dated activity':main?'One row per '+main.name:dates.length?'Dated records':'Table';
      diagram.append(div('sfLine',spread(bold(x.title),badge(level)),
        small(x.rows.length+' rows · '+ps.length+' fields · '+ps.filter(p=>p.shape==='category').length+' category fields'),
        link('Inspect columns →',()=>{selectedTable=i;show('sources');})));
    }
    if(!links.length&&t.length>1)diagram.append(small('No unique parent with at least three overlapping IDs. Tables remain separate.'));
    for(const l of links.slice(0,10)){
      const parent=t[l.to],child=t[l.from],keys=new Set(parent.rows.map(r=>r.cells[l.key]));
      const match=child.rows.find(r=>keys.has(r.cells[l.field]));
      diagram.append(div('sfBox',bold(child.title+' / '+child.headers[l.field]+' → '+parent.title+' / '+parent.headers[l.key]),
        small(l.matches+' of '+l.filled+' populated rows match. Possible link only.'),
        match&&evidence(l.from,[match.row],'Example child'),match&&evidence(l.to,[parent.rows.find(r=>r.cells[l.key]===match.cells[l.field]).row],'Matching parent')));
    }
    if(links.length>10)diagram.append(small('Showing the first 10 suggested links.'));
    const process=stack();
    for(const f of flows){
      const source=t[f.table],flow=box(spread(heading(source.title),badge('Observed workflow')),
        small(f.trajectories+' histories by '+source.headers[f.entity]+' · ordered by '+source.headers[f.date]+' · '+f.ambiguous+' ambiguous histories excluded.'));
      for(const step of f.steps.slice(0,6)){
        flow.append(div('sfLine',spread(bold(step.from+' → '+step.to),badge(step.count+' / '+step.total)),
          small('Of the recorded next steps after '+step.from+'. Not a rule for every case.'),evidence(f.table,step.rows,'Example transition')));
      }
      process.append(flow);
    }
    const assistant=box(heading('Ask these tables'));
    const input=textInput('','text',240);
    input.placeholder='Search a field, ID or workflow';input.setAttribute('aria-label','Ask these tables');
    const answer=div('sfBox','Ask how tables connect, what to check or search a value such as a ticket ID.');
    answer.setAttribute('aria-live','polite');
    const ask=raw=>{
      input.value=raw;
      const q=words(raw);
      const sayHere=(en,hi,roman)=>say(replyLanguage(raw),en,hi,roman);
      answer.replaceChildren();
      if(!q)return;
      if(/issue|गलत|जाँच|गड़बड़|galat|dikkat|review|check|missing|mistake/.test(q)){
        answer.append(String(findings.length)+sayHere(' groups to verify',' समूह जाँचें',' groups check kijiye'));
        for(const item of findings.slice(0,3))answer.append(evidence(item.table,item.rows,item.title));
      }else if(/link|connect|जुड़|relation|join/.test(q)){
        answer.append(String(links.length)+sayHere(' possible links',' संभावित संबंध',' possible connections'));
        for(const item of links.slice(0,4))answer.append(small(t[item.from].title+' → '+t[item.to].title+' · '+item.matches+'/'+item.filled));
      }else if(/workflow|process|after|flow|बाद|baad|next/.test(q)){
        const found=flows.flatMap(f=>f.steps.filter(step=>!/\bafter\b/.test(q)||q.includes(words(step.from))).map(step=>({f,step})));
        answer.append(sayHere('Observed transitions: ','दर्ज क्रम: ','Recorded steps: ')+found.length);
        for(const {f,step} of found.slice(0,5))answer.append(evidence(f.table,step.rows,step.from+' → '+step.to+' · '+step.count+'/'+step.total));
      }else{
        const hits=t.map(x=>x.rows.filter(r=>r.cells.some(v=>v&&v.toLowerCase()===raw.trim().replace(/^#/,'').toLowerCase())).map(r=>r.row));
        const columns=profiles.flatMap((pp,i)=>pp.filter(p=>p.shape==='category'&&(' '+q+' ').includes(' '+words(p.name)+' ')).map(p=>({p,i})));
        if(hits.some(v=>v.length)){
          for(const [i,ids] of hits.entries())if(ids.length)answer.append(evidence(i,ids,t[i].title));
        }else if(columns.length===1){
          const {p,i}=columns[0];
          answer.append(bold(t[i].title+' / '+p.name),small(p.top.map(([v,n])=>v+': '+n).join(' · ')),evidence(i,p.examples));
        }else answer.append(sayHere('Try an exact value, category, “workflow” or “checks”.','सटीक मान, श्रेणी या जाँच पूछें।','Exact value ya category poochhiye.'));
      }
    };
    const askForm=node('form','askBar row',input,node('button','primary','Ask →'));
    askForm.onsubmit=e=>{e.preventDefault();ask(input.value);};
    assistant.append(askForm,div('chips row',...['Workflow','Connections','क्या गलत है?',...(example?['R-101']:[])].map(q=>button(q,()=>ask(q)))),answer);
    const opportunity=box(badge('On-device learning'),heading(archive.task?'Your local model':'A useful first model'),
      small(archive.task?archive.model.samples+' labeled rows · '+archive.model.labels.length+' classes · '+effective(archive).size+' active corrections':
        task?'Try predicting '+t[task.table].headers[task.target]+' for new rows in '+t[task.table].title+'. Choose only inputs you know before the decision.':
          'Pick a table, select the relevant fields and assign your own review categories.'),
      button(archive.task?'Review predictions →':'Set up training →',()=>show(archive.task?'review':'model'),'primary'));
    const needs=box(heading('What I still need'),
      small('Confirm how the work is tracked before creating tasks.'),
      ...t.map((grid,i)=>{
        const {suggestions,questions}=understand(grid,i);
        return div('sfLine',bold(grid.title),...questions.map(q=>small(q)),
          link(suggestions.length?suggestions.map(r=>queues[r.kind]).join(' · ')+' →':'Map a custom workflow →',
            ()=>{selectedTable=i;show('work');}));
      }));
    const running=(archive.routines||[]).filter(r=>r.enabled);
    if(running.length){
      const count=running.reduce((n,r)=>n+runQueue(archive,r,todayIST(),r.number).active.length,0);
      page.append(div('sfIntro',button(count+(count===1?' open task':' open tasks')+' · View work queue',()=>show('work'),'primary')));
    }
    page.append(stats,div('sfPane',stack(assistant,process,diagram),stack(needs,opportunity,
      box(heading('What needs attention?'),...findings.slice(0,4).map(f=>evidence(f.table,f.rows,f.title)),
        small('Suggestions only. Source tables remain unchanged.'),link('See all checks →',()=>show('issues'))))));
  }
  function sources(){
    const t=archive.tables[selectedTable],ps=report.profiles[selectedTable];
    const pick=tableSelect();
    pick.onchange=()=>{selectedTable=Number(pick.value);show('sources');};
    const fields=box(heading('Column profiles'),label('Table',pick));
    for(const p of ps)fields.append(div('sfLine',spread(bold(p.name),badge(p.shape)),
      small(p.filled+' populated · '+p.unique+' distinct · '+(t.rows.length-p.filled)+' empty'),
      p.shape==='category'?small(p.top.map(([v,n])=>v+' × '+n).join(' · ')):null,
      p.range?small('Range: '+p.range.join(' to ')):null,evidence(selectedTable,p.examples)));
    const q=textInput('','search');
    const rows=stack();
    const match=()=>{
      const text=q.value.toLowerCase().trim();
      const hits=t.rows.filter(r=>!text||String(r.row)===text||r.cells.some(v=>v.toLowerCase().includes(text)));
      rows.replaceChildren(small('First '+Math.min(15,hits.length)+' of '+hits.length+' matching records.'),
        ...hits.slice(0,15).map(r=>oneRow(t,r)));
    };
    q.oninput=match;match();
    page.append(div('sfPane',fields,box(heading('Source rows'),label('Search values or row number',q),rows)));
  }
  function checks(){
    const date=textInput(reference,'date');
    date.onchange=()=>{if(date.value){reference=date.value;show('issues');}};
    const panel=box(spread(heading('Check the original records'),label('Reference date',date)));
    for(const f of report.findings){
      panel.append(div('sfLine',spread(bold(f.title),badge(archive.tables[f.table].title)),small(f.description),evidence(f.table,f.rows)));
    }
    if(!report.findings.length)panel.append(info('No exceptions found by these checks. This is not a complete audit.'));
    page.append(panel);
  }
  function taskName(){
    const t=archive.tables[archive.task.table];
    return t.title+' · '+(t.headers[archive.task.target]??'Custom decision');
  }
  function experiment(){
    const t=archive.tables[archive.task.table],m=archive.model;
    const inputs=archive.task.inputs.map(i=>[t.headers[i],textInput(trial?.values?.[i]||'','text',500),i]);
    const out=div('sfBox');
    out.setAttribute('aria-live','polite');
    const predict=()=>{
      const values=t.headers.map(()=>'');
      for(const [,control,i] of inputs)values[i]=control.value;
      const hint=classifier(m)(signals(t,archive.task.inputs,values));
      trial={values};
      out.replaceChildren(hint?bold('Suggestion: '+hint.label):bold('No reliable suggestion'),
        small(hint?'Strongest signals: '+hint.factors.join(' · '):'Check the training examples or try more familiar inputs.'));
    };
    if(trial)predict();else out.textContent='No record is added. Edits to training labels will refresh this prediction.';
    return box(heading('Test an unseen case'),...inputs.map(([name,control])=>label(name,control)),
      button('Predict locally',predict),out);
  }
  function train(){
    if(archive.task){
      const m=archive.model,score=evaluate(archive),t=archive.tables[archive.task.table];
      const model=box(spread(heading(taskName()),badge(m.rounds?'Trained here':'Needs more labels',!m.rounds)),
        small('Signals: '+archive.task.inputs.map(i=>t.headers[i]).join(' · ')),
        info(m.samples+' usable examples · '+m.labels.length+' labels · '+m.vocabulary.length+' features · '+m.rounds+' training passes'),
        small('Multiclass logistic regression, fitted on this computer. This model does not update Ollama. A score is not a calibrated probability.'),
        ...m.labels.map((name,i)=>{
          const terms=m.vocabulary.map((key,j)=>({key,value:m.weights[i][j]})).filter(r=>r.value>0).sort((a,b)=>b.value-a.value).slice(0,4);
          return div('sfLine',spread(bold(name),badge(m.support[i]+' records')),small(terms.map(v=>v.key+' +'+v.value.toFixed(2)).join(' · ')||'Not enough contrasting labels'));
        }),section('Independent feature groups'),
        info(score?'Tested on '+score.test+' withheld rows: '+score.correct+' correct, '+(score.answered-score.correct)+' wrong, '+(score.test-score.answered)+' abstentions. Fit on '+score.train+' other rows.':
          'No estimate yet. Need at least eight distinct input groups and two training labels.'),
        small('The test fits a separate copy, keeping identical signal sets together. This is an internal diagnostic, not performance at a new business.'),
        button('Review predictions →',()=>show('review'),'primary'));
      const reset=button('Reset model & labels',async()=>{
        if(!confirm('Remove this model and all manual labels from this workspace? Original imported records remain. This cannot be undone.'))return;
        await commit('reset',{},()=>resetModel(archive));trial=null;show('model');
      });
      page.append(div('sfPane',model,stack(experiment(),box(heading('Recent corrections'),
        small('Original values stay intact. Restore an original in the review queue.'),
        ...archive.changes.slice(-8).reverse().map(c=>small('Row '+c.row+' · '+(c.label||'Restored original')+' · '+c.at.slice(0,10))),reset))));
      return;
    }
    const suggested=suggestTask(report.profiles);
    const table=select(archive.tables.map((t,i)=>[i,t.title]),suggested?.table??0);
    const options=stack();
    const populate=()=>{
      const i=Number(table.value),ps=report.profiles[i];
      const choices=ps.filter(candidate);
      const target=select([[-1,'Create my own review labels'],...choices.map(p=>[p.col,p.name])],
        suggested?.table===i?suggested.target:choices[0]?.col??-1);
      const signals=div('sfGrid');
      const prepare=()=>{
        const inputs=[];
        for(const p of ps.filter(p=>inputAllowed(p)&&p.col!==Number(target.value))){
          const check=textInput('','checkbox');
          check.checked=example&&i===0&&Number(target.value)===3 ? p.col===1||p.col===2 : inputs.length<5&&p.shape!=='numeric';
          inputs.push([p.col,check]);
        }
        signals.replaceChildren(...inputs.map(([col,c])=>node('label','',c,ps[col].name)));
        const custom=target.value==='-1';
        const go=button(custom?'Start labeling →':'Train on this device →',async()=>{
          const task={table:i,target:Number(target.value),inputs:inputs.filter(([,c])=>c.checked).map(([idx])=>idx)};
          const result=startTraining(archive,task);
          await commit('train',{task},()=>result);
          cursor=0;filter='waiting';trial=null;search='';
          show(custom?'review':'model');
        },'primary');
        options.replaceChildren(label('Predict this category',target),
          small(custom?'Teach the model by labeling individual cases.':'Non-empty outcomes become training labels. Blank ones go to the review queue.'),
          section('Which fields are known in advance?'),signals,small('Use 1–8 signals. Exclude private data, outcome proxies and fields filled after the decision.'),go);
      };
      target.onchange=prepare;prepare();
    };
    table.onchange=populate;populate();
    page.append(div('sfPane',box(heading('Choose a decision to learn'),label('Use records from',table),options),
      box(heading('Local training'),small('Each saved correction refits a small classifier from the current labels. Corrections replace earlier labels for the same row.'),
        info('No automatic assignment. No payments or messages. Original data stays unchanged.'),
        example?small('Try predicting Team from Issue and Device. Then correct a ticket in Review queue and watch the weights change.'):null)));
  }
  function dailyWork(){
    const today=todayIST(),saved=archive.routines||[];
    const update=async actionData=>{
      await commit('operate',{actionData},()=>operate(archive,actionData));
      show('work',false);
    };
    const list=stack();
    if(!saved.some(r=>!r.retired))list.append(box(heading('Build a daily work queue'),
      small('Choose your trigger and check the preview. Once approved, each routine picks up matching rows automatically when you add records or reopen this view.'),
      small('The queue stays here. Marking a task complete never edits an order, collects money, contacts a customer or sends instructions.')));
    for(const routine of saved.filter(r=>!r.retired)){
      const {number,table,kind,enabled,team,status,stage}=routine;
      const t=archive.tables[table];
      const card=box(spread(heading(team),badge(enabled?'Running':'Paused',!enabled)),
        bold(t.title+' · '+queues[kind]),small((status<0?'No status field':t.headers[status]+' = '+stage)+' · ID from '+t.headers[routine.id]),
        button(enabled?'Pause routine':'Resume routine',()=>update({number,event:enabled?'pause':'resume'})));
      if(!enabled)card.append(link('Retire and remap',()=>{
        if(confirm('Retire this routine? Earlier history stays in the vault. Create a new mapping to replace it.'))
          return update({number,event:'retire'});
      }));
      if(enabled){
        const q=runQueue(archive,routine,today,number);
        const held=q.held.reduce((n,g)=>n+g.rows.length,0);
        card.append(small(q.active.length+' to do · '+q.finished.length+' completed · '+held+' held · '+q.other+' outside rule'));
        for(const group of q.held)card.append(evidence(table,group.rows,'Review · '+group.reason));
        const index=new Map(t.rows.map(r=>[r.row,r]));
        const render=(rows,complete)=>{
          const box=stack();
          let shown=0;
          const more=button('Show more',draw);
          function draw(){
            for(const n of rows.slice(shown,shown+15)){
              const c=index.get(n).cells;
              const detail=kind==='stage'?stage:c[routine.value]+(kind==='stock'?' / '+c[routine.limit]:'');
              box.append(div('sfLine',spread(bold(c[routine.id]+' · '+detail),
                button(complete?'Reopen':'Mark done',()=>update({number,row:n,event:complete?'reopen':'done'}))),evidence(table,[n])));
            }
            shown+=15; more.remove(); if(shown<rows.length)box.append(more);
          }
          draw();
          return box;
        };
        card.append(render(q.active,false));
        if(q.finished.length)card.append(node('details','sfFacts',node('summary','','Completed tasks'),render(q.finished,true)));
      }
      list.append(card);
    }
    const table=tableSelect(),t=archive.tables[selectedTable],profile=understand(t,selectedTable);
    const kind=select(Object.entries(queues),profile.suggestions[0]?.kind||'stage');
    const fields=stack(),preview=stack();
    const setup=box(heading('Set up a routine'),label('Source table',table),
      ...profile.questions.map(q=>small(q)),label('Local task',kind),fields,preview);
    table.onchange=()=>{selectedTable=Number(table.value);show('work',false);};
    function map(){
      fields.replaceChildren();preview.replaceChildren();
      const suggested=profile.suggestions.find(r=>r.kind===kind.value);
      const cols=[[-1,'Choose a field'],...t.headers.flatMap((h,i)=>usableColumn(h)?[[i,h]]:[])];
      const pick=key=>select(cols,suggested?.[key]??-1);
      const id=pick('id'),status=pick('status'),value=pick('value'),limit=pick('limit'),team=textInput('','text',60);
      const stage=select([],''),stageField=label('Run for this exact stage',stage);
      function stages(){
        stage.replaceChildren(new Option('Choose an active stage',''));
        for(const option of choices(t,Number(status.value)))stage.add(new Option(option,option));
        stageField.hidden=kind.value==='stock'&&status.value==='-1';
      }
      stages();
      fields.append(label('Unique record ID',id),label(kind.value==='stock'?'Status if present':'Status or stage',status),stageField);
      if(kind.value!=='stage')fields.append(label(({due:'Due date · YYYY-MM-DD or day/month/year',stock:'Quantity available',balance:'Remaining balance'})[kind.value],value));
      if(kind.value==='stock')fields.append(label('Reorder at or below',limit));
      fields.append(label('Queue or team name',team),small('One item per ID. Check the selected stage, date format and units. Blank values are never assumed to be zero.'));
      status.onchange=stages;
      fields.oninput=fields.onchange=()=>preview.replaceChildren();
      fields.append(button('Preview tasks',()=>{
        const rule=validateRule(archive.tables,{kind:kind.value,table:selectedTable,id:Number(id.value),
          status:Number(status.value),stage:stage.value,value:Number(value.value),limit:Number(limit.value),team:team.value});
        const q=runQueue(archive,rule,today);
        preview.replaceChildren(bold(q.active.length+' tasks · '+q.other+' outside rule'),
          ...q.held.map(h=>evidence(selectedTable,h.rows,h.reason)));
        if(q.active.length)preview.append(evidence(selectedTable,q.active,'Check matching rows'));
        preview.append(small('Also applies to future rows matching this rule. You can pause it at any time.'),
          button('Approve local routine',()=>update({event:'enable',rule}),'primary'));
      }));
    }
    kind.onchange=map;map();
    const history=(archive.journal||[]).slice(-15).reverse();
    if(history.length)list.append(box(heading('Recent activity'),...history.map(j=>small(
      j.at.slice(0,16).replace('T',' ')+' UTC · '+saved[j.number-1].team+' · '+j.event+(j.row?' · row '+j.row:'')))));
    page.append(small('Daily review · '+today+' · India time · This workspace only'),div('sfPane',list,setup));
  }
  function automations(){
    if(!archive.task){
      page.append(box(heading('Choose a learning task to find patterns'),button('Set up training →',()=>show('model'),'primary')));return;
    }
    const watches=watchList(archive);
    const list=box(heading('Review rules'),small('Enable a pattern to flag unlabeled matches on every import. It never assigns a label.'));
    if(!watches.length)list.append(info('No pattern meets the evidence threshold yet.'));
    for(const rule of watches){
      const enabled=rule.enabled&&rule.eligible;
      const toggle=async()=>{
        const watch={signal:rule.signal,label:rule.label};
        await commit('watch',{watch},()=>toggleWatch(archive,watch));show('watches',false);
      };
      list.append(box(spread(bold(rule.signal+' → '+rule.label),badge(rule.enabled?enabled?'Watching':'Paused':'Proposed',!enabled)),
        small(rule.matching+' of '+rule.seen.length+' labeled matches · '+rule.open.length+' unlabeled'),
        evidence(archive.task.table,rule.seen,'Examples behind this suggestion'),
        rule.open.length?evidence(archive.task.table,rule.open,'Unlabeled matches'):null,
        row(button(rule.enabled?'Remove watch':'Watch this pattern',toggle,rule.enabled?'':'primary'),
          enabled&&link('Review matches →',()=>{filter='watched';search='';cursor=0;show('review');}))));
    }
    page.append(div('sfPane',list,box(heading('When a watch runs'),small('At least three examples must agree, at least 80% of matches must support the label and that rate must exceed its general frequency by 15 percentage points.'),
      info('New evidence can pause a watch or let it resume. Multiple watches may disagree. A person makes the decision.'))));
  }
  function queue(){
    if(!archive.task){
      page.append(box(heading('Choose a learning task first'),button('Set up model →',()=>show('model'),'primary')));return;
    }
    const {table,target,inputs}=archive.task;
    const t=archive.tables[table],current=effective(archive),predict=classifier(archive.model);
    const match=select([['waiting','Needs a label'],['watched','Watched cases'],['corrected','Your corrections'],['all','All source rows']],filter);
    match.setAttribute('aria-label','Filter cases');
    const monitored=new Map();
    for(const w of watchList(archive).filter(w=>w.enabled&&w.eligible)){
      for(const id of w.open)monitored.set(id,[...(monitored.get(id)||[]),w]);
    }
    const find=textInput(search,'search',100);find.placeholder='Value or row number';
    const cards=stack(),foot=spread();
    const edited=async(r,value)=>{
      const lesson={row:r.row,label:value};
      const next=correct(archive,lesson);
      await commit('correct',{lesson},()=>next);
      notice='Row '+r.row+(value?' → '+value:' · original restored')+'. Refit on '+archive.model.samples+' usable examples.';
      show('review',false);
    };
    function draw(){
      filter=match.value;search=find.value;
      const q=search.toLowerCase().trim();
      const rows=t.rows.filter(r=> (filter==='all'||(filter==='watched'?monitored.has(r.row):filter==='corrected'?current.has(r.row):!current.has(r.row)&&!r.cells[target]))&&
        (!q||String(r.row)===q||r.cells.some(v=>v.toLowerCase().includes(q))));
      if(cursor>=rows.length)cursor=0;
      const items=rows.slice(cursor,cursor+6);
      cards.replaceChildren(small(rows.length+' matching cases · '+current.size+' corrected · '+archive.model.samples+' training records'));
      if(!items.length)cards.append(info('No rows in this view. Choose All source rows to correct an existing label.'));
      for(const r of items){
        const known=current.get(r.row)||r.cells[target];
        const guess=known?null:predict(signals(t,inputs,r.cells));
        const edit=textInput(known||'','text',64);
        edit.placeholder='Assign or correct a category';
        const save=button('Save & retrain',()=>edited(r,edit.value.trim()||' '),'primary');
        const bar=row(save);
        if(current.has(r.row))bar.append(link('Restore original',()=>edited(r,'')));
        const card=box(spread(section('Row '+r.row),badge(current.has(r.row)?'Corrected':known?'Source label':'Needs review',!known)),
          small(inputs.map(i=>t.headers[i]+': '+(r.cells[i]||'—')).join(' · ')),
          evidence(table,[r.row],'Original record'));
        if(monitored.has(r.row))card.append(small('Watch: '+monitored.get(r.row).map(w=>w.signal+' → '+w.label).join(' · ')));
        if(known)card.append(bold('Label: '+known));
        else if(guess)card.append(div('sfBox',bold('Suggestion: '+guess.label),small('Signals: '+guess.factors.join(' · ')),
          link('Use suggestion',()=>{edit.value=guess.label;edit.focus();})));
        else card.append(small('No suggestion yet. Add your own label if you know the answer.'));
        card.append(label('Decision for row '+r.row,edit),bar);
        cards.append(card);
      }
      foot.replaceChildren();
      if(cursor)foot.append(button('Previous six',()=>{cursor-=6;draw();}));
      if(cursor+6<rows.length)foot.append(button('Next six',()=>{cursor+=6;draw();}));
    }
    find.oninput=match.onchange=()=>{cursor=0;draw();};
    draw();
    page.append(div('sfPane',box(heading(taskName()),row(match,find),cards,foot),
      stack(experiment(),box(heading('Human review'),small('Save only confirmed labels. A suggestion is never fed back automatically. Restoring an original removes its manual label and refits the model.'),
        link('Inspect learned weights →',()=>show('model'))))));
  }
  return {start,demo};
}
