import {horizon,operationRows,operationQuery,operationAnswer,needsOperationScope,plannedRoster,money,validateOperations} from '../src/business/dayOperations';
import {addDays,todayIST} from '../src/business/dates';
import {listedPaise} from '../src/business/dayAgent';
import {say} from '../src/business/dayLanguage';
import {ref} from '../src/business/studio';

const $=id=>document.getElementById(id);
const el=(tag,value)=>{
  const node=document.createElement(tag);
  node.textContent=value;
  return node;
};
const titles={subscriptions:'Subscriptions',renewals:'Renewal checks',balances:'Pending balances',visits:'Planned visits'};
const hints={
  subscriptions:'All statuses. Each row is one subscription, not a unique customer.',
  renewals:'Active subscriptions whose last scheduled date was in the previous 21 days. Verify completion and permission before renewing.',
  balances:'Positive pending cycles grouped by active customer, across dates. Not receipts or a collection list for this route.',
  visits:'Eligible planned stops only. No final dispatch, delivery or receipt is implied. Check the current source and any pending instructions.'
};
function demo(shop,date,stops) {
  const asOf=todayIST();
  const visits=stops.map(s=>({...s,date,paise:listedPaise(s.collect)||null}));
  const subscriptions=stops.map((s,i)=>({ref:i+1,id:s.id,name:s.name,plan:'Weekly',status:'ACTIVE',gift:false,renewalAfter:null}));
  subscriptions.push({ref:100,id:'R07',name:'Cedar',plan:'Weekly',status:'ACTIVE',gift:false,renewalAfter:addDays(asOf,-2)});
  const balances=visits.filter(v=>v.paise).map(({id,name,paise})=>({id,name,paise}));
  balances.push({id:'R07',name:'Cedar',paise:45000});
  return {shop,asOf,subscriptions,visits,balances,preview:true,warnings:[]};
}

export function operationsPanel({workspace,storage,openSource,openDraft,showAnswer}) {
  let space, input, book, candidate, fictional=false, request=0, view='subscriptions', loading, error='';
  const data=()=>({id:space.id,version:space.version,name:input.shop});
  const date=()=>$('opsDate').value;
  const stale=()=>book?.asOf!==todayIST();
  function hideFile(){
    candidate=null;
    $('opsConfirm').checked=false;
    $('opsAttach').disabled=true;
    $('opsFile').value='';
    $('opsDescription').textContent='';
    $('opsPreview').hidden=true;
    $('opsError').textContent='';
  }
  function display() {
    const connected=!!space?.id;
    $('opsLink').hidden=!connected;
    $('opsContent').hidden=!book;
    $('opsStatus').className='badge'+(book && (book.preview||stale())?' example':' neutral');
    $('opsStatus').textContent=!book?'No snapshot':fictional?'Fictional example':book.preview?'Owner preview':stale()?'Not current':'Owner snapshot';
    $('opsContext').textContent=error || (!book ?
      loading?'Opening this workspace’s records…':connected?'Connect the owner console to see subscription and payment records. A single day’s route cannot establish balances or renewal dates.':
      storage?'Save this workday to this PC to connect owner records.':'Open Daylist.cmd with Node 24 for saved workspaces and owner records.' :
      (fictional?'Practice data only.':('Exported '+new Date(book.exportedAt).toLocaleString()+' · '+(stale()?'Refresh before planning.':'Not a live connection.')))+
      ' As of '+book.asOf+' IST. Plans through '+addDays(book.asOf,horizon)+'.');
    if(!book) return;
    $('opsWarnings').hidden=!book.warnings.length;
    $('opsWarningCount').textContent='Check the sources · '+book.warnings.length+' notes';
    $('opsWarningList').replaceChildren(...book.warnings.map(w=>el('li',w)));
    const groups=operationRows(book,date());
    const inRange=date()>=book.asOf && date()<=addDays(book.asOf,horizon);
    const sum=book.balances.reduce((n,r)=>n+r.paise,0);
    $('opsTabs').replaceChildren(...Object.keys(titles).map(key=>{
      const b=el('button','');
      const label=key==='visits'?'Visits · '+(date()||'Choose date'):titles[key];
      b.append(el('span',label),el('strong',key==='balances'?money(sum):key==='visits'&&!inRange?'—':groups[key].length));
      b.setAttribute('aria-pressed',String(view===key));
      b.onclick=()=>select({view:key});
      return b;
    }));
    $('opsWhen').hidden=view!=='visits';
    $('opsDraft').hidden=view!=='visits' || book.preview || stale() || !groups.visits.length || !!$('opsFind').value;
    $('draftError').textContent='';
    const query=$('opsFind').value.trim();
    const rows=groups[view].filter(row=>!query ||
      (query.startsWith('#') ? row.id===query.slice(1) : (row.id+' '+row.name).toLowerCase().includes(query.toLowerCase())));
    $('opsListTitle').textContent=titles[view]+(view==='visits'?' · '+date():'')+' · '+rows.length+' of '+groups[view].length;
    $('opsReadme').textContent=hints[view]+(query?' Totals above are unfiltered.':'');
    $('opsRows').replaceChildren();
    if(!rows.length){
      $('opsRows').textContent=view==='visits'&&!inRange?'Choose a date inside this export.':'No matching records listed in this snapshot.';
      return;
    }
    const table=el('table','');
    const headings=table.createTHead().insertRow();
    const extra={subscriptions:['Plan','Status','Subscription'],renewals:['Last scheduled','Check','Subscription'],
      balances:['Pending · all cycles'],visits:['Zone','Time slot','Collect']};
    ['Customer ID','Name',...extra[view]].forEach(v=>headings.append(el('th',v)));
    const body=table.createTBody();
    for(const r of rows){
      const fields=view==='balances'?[money(r.paise)]:view==='visits'?[r.zone,r.slot,r.paise?money(r.paise):'Not listed']:
        view==='renewals'?[r.renewalAfter,r.gift?'Gift · explicit renewal only':r.plan,'S'+r.ref]:
        [r.plan,r.status+(r.gift?' · Gift':''),'S'+r.ref];
      const tr=body.insertRow();
      for(const field of ['#'+r.id,r.name,...fields]) tr.insertCell().textContent=field||'—';
    }
    $('opsRows').append(table);
    $('opsRows').scrollTop=0;
  }
  function select(source){
    view=source.view;
    $('opsFind').value=source.id?'#'+source.id:'';
    if(source.date && view==='visits') $('opsDate').value=source.date;
    display();
  }
  $('opsDate').onchange=display;
  $('opsFind').oninput=display;

  function setBook(value){
    book=value;
    $('opsDate').min=value?.asOf??'';
    $('opsDate').max=value?addDays(value.asOf,horizon):'';
    $('opsDate').value=value && (input.date<$('opsDate').min || input.date>$('opsDate').max) ? value.asOf : input.date;
    $('opsLink').open=!!space?.id && !book;
    display();
  }
  let studio=null;
  function reset(current,day,example,stops,source=null){
    const turn=++request;
    space=current;
    input=day;
    studio=day.origin==='studio'?source:null;
    fictional=example;
    view='subscriptions';
    loading=null;
    error='';
    hideFile();
    $('opsFile').disabled=$('opsCancel').disabled=$('opsConfirm').disabled=false;
    $('opsFind').value=$('copyResult').textContent='';
    $('opsCode').value=current?.id?'DL1:'+current.id+':'+day.shop:'';
    $('opsWarnings').open=false;
    for(const id of ['opsRows','opsTabs','opsWarningList','opsListTitle','opsReadme','draftError']) $(id).replaceChildren();
    if(space?.id){
      loading=workspace({action:'operations',...data()}).then(reply=>{
        if(turn===request) setBook(reply.operations);
      }).catch(e=>{if(turn===request) error=e.message;}).finally(()=>{
        if(turn===request){loading=null;display();}
      });
    }
    setBook(example&&day.origin!=='studio'?demo(day.shop,day.date,stops):null);
  }
  $('copyCode').onclick=async()=>{
    try{await navigator.clipboard.writeText($('opsCode').value);$('copyResult').textContent='Copied. Paste in Export for Daylist.';}
    catch{$('opsCode').select();$('copyResult').textContent='Press Ctrl+C to copy.';}
  };
  $('opsConfirm').onchange=()=>{ $('opsAttach').disabled=!$('opsConfirm').checked; };
  $('opsCancel').onclick=hideFile;
  $('opsFile').onchange=async()=>{
    const file=$('opsFile').files[0], turn=request;
    hideFile();
    if(!file || !space?.id) return;
    $('opsFile').disabled=true;
    try{
      if(file.size>3500000) throw Error('Choose a Daylist operations export up to 3.5 MB.');
      const raw=JSON.parse(await file.text());
      if(turn!==request) return;
      candidate=validateOperations(raw,space.id,input.shop);
      const at=new Date(candidate.exportedAt).toLocaleString();
      $('opsDescription').textContent=(candidate.preview?'Owner preview · ':'')+input.shop+' · '+at+' · '+
        'Subscriptions: '+candidate.subscriptions.length+' · Pending accounts: '+candidate.balances.length+
        ' · Planned visits across all dates: '+candidate.visits.length+'. '+(candidate.asOf===todayIST()?'':'Not current. ');
      $('opsPreview').hidden=false;
    }catch(e){if(turn===request) $('opsError').textContent=e instanceof SyntaxError || e instanceof TypeError?
      'Select the unmodified JSON from Export for Daylist.':e.message;}
    finally{if(turn===request) $('opsFile').disabled=false;}
  };
  $('opsAttach').onclick=async()=>{
    if(!candidate || !$('opsConfirm').checked || !space?.id) return;
    const turn=request;
    $('opsAttach').disabled=$('opsFile').disabled=$('opsCancel').disabled=$('opsConfirm').disabled=true;
    try {
      const reply=await workspace({action:'attach',...data(),confirmed:true,operations:candidate});
      if(turn!==request) return;
      space.version=reply.version;
      error='';
      setBook(candidate);
      hideFile();
      select({view:'subscriptions'});
      showAnswer('Subscriptions');
    }catch(e){if(turn===request) $('opsError').textContent=e.message;}
    finally{
      if(turn===request){
        $('opsFile').disabled=$('opsCancel').disabled=$('opsConfirm').disabled=false;
        $('opsAttach').disabled=!$('opsConfirm').checked;
      }
    }
  };
  $('opsDraft').onclick=async()=>{
    const turn=request;
    try{
      const day=date();
      const roster=plannedRoster(book,day);
      const {shops}=await workspace({action:'list'});
      if(turn!==request || date()!==day) return;
      const current=shops.find(s=>s.id===space.id);
      if(current?.version!==space.version) throw Error('The workspace changed. Reopen it first.');
      if(current.dates.includes(day)) throw Error('This date already has a saved workday. Open it in Workspaces.');
      openDraft(day,roster,current);
    }catch(e){if(turn===request) $('draftError').textContent=e.message;}
  };
  function lookup(question,lang) {
    const query=operationQuery(question);
    if(!query) return needsOperationScope(question) ? Promise.resolve({
      text:'I can only look up supported records. Try “Pending balances”, “Renewals due”, “Subscription for #007” or “Delivery plan for tomorrow”. Nothing changed.',
      source:null
    }) : null;
    const turn=request;
    return Promise.resolve(loading).then(()=>{
      if(turn!==request) return null;
      if(!book && studio && query.id && query.view==='balances'){
        const who=studio.accounts.get(query.id);
        if(who){
          const label=say(lang,'Register balance (not a receipt): ','रजिस्टर का बकाया (रसीद नहीं): ','Register balance (receipt nahi): ');
          const value=who.balance?money(listedPaise(who.balance)):say(lang,'Not listed','दर्ज नहीं','Listed nahi');
          return {text:who.name+' #'+who.id+' · '+ref(who)+'\n'+label+value,source:null,registerId:who.id};
        }
      }
      if(!book && input.origin==='studio') return {text:say(lang,
        'Open Business Studio to inspect the register. This day alone cannot establish subscription history.',
        'रजिस्टर देखने के लिए Business Studio खोलें। सिर्फ़ इस दिन से सदस्यता पता नहीं चलती।',
        'Register ke liye Business Studio kholiye. Sirf is din se subscription history nahi pata chalti.'),source:null};
      if(!book) return {text:error||say(lang,'No owner snapshot connected. Open Operations for setup. A route alone cannot establish subscription records.',
        'मालिक का रिकॉर्ड जुड़ा नहीं है। Operations खोलिए। सिर्फ़ रूट से सदस्यता का बकाया पता नहीं चलता।',
        'Owner ka record connected nahi hai. Operations kholiye. Sirf route se subscription balance nahi pata chalta.'),source:{...query,id:undefined}};
      return operationAnswer(book,query,input.date,undefined,lang);
    });
  }
  function open(source){
    openSource();
    select(source);
    $('opsHeading').focus();
  }
  return {reset,lookup,open,display};
}
