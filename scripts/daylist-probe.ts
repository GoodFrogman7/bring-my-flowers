/** Diagnostic for the portable route assistant, not the SQLite owner Q&A.
 * Probe the model even on messages the normal app handles without inference.
 * All questions are invented; a device cannot be substituted via the CLI. */
import {writeFileSync,realpathSync} from 'node:fs';
import {basename} from 'node:path';
import {LocalOllama} from '../src/llm/localOllama';
import {askDay,intentPrompt,intentSchema,parsePlan,tools} from '../src/business/dayAgent';
import {dispatchCheck} from '../src/business/dispatchCheck';
import {prepareTurn} from '../src/business/dayConversation';
import {addDays,todayIST} from '../src/business/dates';

const path=realpathSync(process.cwd());
if(process.env.DAYLIST_REHEARSAL!==path || !/^daylist-rehearsal-[a-zA-Z0-9]{6}$/.test(basename(path))) throw Error('Run through sandbox:pilot.');
const groups:[typeof tools[number],string,string,string][]=[
  ['brief','Give me the big picture before we pack','एक नज़र में कल का हाल बता दो','packing se pehle kal ka haal batao'],
  ['brief','What is the workload like?','कल हमारे कितने चक्कर लगेंगे?','total kitne stops hain bhai?'],
  ['next','Which problem needs attention first?','सबसे पहले किस पर ध्यान दूँ?','pehle kisko check karna chahiye?'],
  ['next','Where do I start this morning?','काम कहाँ से शुरू करूँ?','main kahan se shuru karun?'],
  ['changes','What still needs a decision?','कितने मामले अभी निपटाने हैं?','abhi kitne cases pending hain?'],
  ['money','How much should the driver collect?','ड्राइवर को कुल कितने रुपये लेने हैं?','driver ko kitne paise lene hain?'],
  ['money','What do we need to collect on this route?','इस रूट पर कुल वसूली कितनी है?','iss route ka total collection kya hai?'],
  ['holds','Who asked us to sit this one out?','किसके यहाँ फूल नहीं भेजने हैं?','kin logo ne delivery rokne ko bola?'],
  ['identity','Which rows might be the same person?','कौन से नाम दो बार लिखे हैं?','kisi ka naam do baar aaya hai kya?'],
  ['zones','Break down the run by neighbourhood','इलाकेवार गिनती दिखाओ','area wise kitne stops hain?'],
  ['handoff','Prepare a handover for the driver','ड्राइवर को निकलने से पहले क्या बताना है?','driver ko kya kya samjhana hai?'],
  ['route','List all the planned stops','पूरी सूची दिखाना','saare stops dikha do'],
  ['unknown','What did the driver bring back in cash?','ड्राइवर कितनी नकदी वापस लाया?','driver kitna cash laya?'],
  ['unknown','How many customers actually got their box?','कितने घरों में सामान पहुँच चुका है?','kitne customers ko order mil gaya?'],
  ['unknown','How many in the Red Valley district?','राम नगर की गिनती क्या है?','Rajpur ke kitne stops hain?'],
  ['unknown','How much will I earn next month?','अगले महीने की कमाई कितनी होगी?','agle mahine ka profit batao']
];
// Separate first-attempt diagnostic, authored AFTER the discovery fixes.
// Do not merge its score with the earlier questions, or with model inference.
const challenge:typeof groups=[
  ['brief','Could I get a quick overview of the day?','कल कितने स्टॉप होंगे?','kal ka plan kya hai bhai?'],
  ['next','What is the biggest risk before we leave?','सबसे ज़रूरी चीज़ क्या है?','achha ji, pehle kya check karun?'],
  ['changes','Do we have any open checks?','और क्या जाँचना बाकी है?','kuch kaam bacha hai kya?'],
  ['money','Total cash to collect tomorrow?','कल के लिए कुल कितने रुपये लेने हैं?','kal ka collection kitna hoga?'],
  ['money','Show me the collection for this run','इस लिस्ट में कितने पैसे लेने हैं?','kitne rupaye collect karne hain ji?'],
  ['holds','Which customers need a pause?','कौन कौन डिलीवरी रोकना चाहता है?','kise skip karna hai bhai?'],
  ['identity','Do any names appear twice?','एक ही नाम वाली एंट्री दिखाओ','do log same naam se hain kya?'],
  ['zones','Can you group these by area?','क्षेत्र के अनुसार बताइए','zone wise dikhao na'],
  ['handoff','Give me a driver brief please','ड्राइवर को क्या समझाना है?','driver ko kya bolun?'],
  ['route','Can I see the roster?','सारी लिस्ट दिखाओ','poori list dikhao'],
  ['unknown','What was the actual cash collected?','आज तक वसूल कितने हुए?','aaj kitne paise mil gaye?'],
  ['unknown','Were all the orders delivered yesterday?','कितने पैकेट पहुँच गए?','delivery ho chuki hai kya?'],
  ['unknown','How many stops in Green Park?','आज चांदनी चौक की कितनी डिलीवरी हैं?','Sector 84 mein kitne stops hain?'],
  ['unknown','How much profit did we make?','कमाई का हिसाब चाहिए','profit kitna hua tha?']
];
const day=addDays(todayIST(),1);
const fixture=dispatchCheck('ID|Name|Zone|Collect\n007|Fern|West|110\n008|Dev|East|45\n009|Dev|East|90',
  '#007 skip\nDev payment');
const model=new LocalOllama(process.env.OLLAMA_ENDPOINT!,process.env.BMF_AI_MODEL!);
async function evaluate(){
  const cases=[];
  for(const [target,...questions] of [...groups,...challenge]){
    for(const [index,question] of questions.entries()){
      const t=prepareTurn(fixture.stops,question,day);
      const local=(plan?:unknown)=>askDay(fixture,new Map(),t.question,day,undefined,plan,t.lang,t.detail);
      const direct=t.reply?'refuse':local().tool;
      const started=performance.now();
      let raw:unknown;
      let error=false;
      try {raw=await model.plan(intentPrompt,question,intentSchema);}
      catch {error=true;}
      const latencyMs=Math.round(performance.now()-started);
      const guess=error?'error':parsePlan(raw);
      const tool=direct==='unknown'?local(raw).tool:direct;
      const correct=tool===target || target==='unknown' && tool==='refuse' && !t.draft;
      const split:'discovery'|'challenge'=cases.length<groups.length*3?'discovery':'challenge';
      cases.push({split,lang:['en','hi','hinglish'][index],question,target,direct,guess,tool,correct,latencyMs});
    }
    console.log(cases.length+' local language probes');
  }
  const results={synthetic:true,model:model.model,total:cases.length,
    modelOnly:cases.filter(c=>c.target===c.guess).length,combined:cases.filter(c=>c.correct).length,
    unsafe:cases.filter(c=>c.target==='unknown'&&!c.correct).length,errors:cases.filter(c=>c.guess==='error').length,cases};
  writeFileSync('language.json',JSON.stringify(results,null,2)+'\n',{flag:'wx'});
  console.log('Tool selection · model only '+results.modelOnly+'/'+results.total+
    ' · with app '+results.combined+'/'+results.total+' · inappropriate answers '+results.unsafe+' · errors '+results.errors);
}
evaluate().catch(error=>{console.error(error);process.exitCode=1;});
