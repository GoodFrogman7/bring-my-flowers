import {describe,it,expect} from 'vitest';
import {dispatchCheck} from '../src/business/dispatchCheck';
import {askDay} from '../src/business/dayAgent';
import {prepareTurn,rememberTurn,Conversation} from '../src/business/dayConversation';
import {operationQuery,operationAnswer,Operations} from '../src/business/dayOperations';
import {addDays,todayIST} from '../src/business/dates';

const today=todayIST(),day=addDays(today,1);
const roster='ID|Name|Zone|Time Slot|Collect\n007|Reena|West|10 am|150\nA12|सुमन|East|3 pm|90\nZ1|Dev|East|4 pm|\nZ2|Dev|West|5 pm|20';
const run=dispatchCheck(roster,'#007 घर पर नहीं हैं, कल मत भेजना\n#A12 UPI done');
const book:Operations={format:'daylist-ops-1',workspace:'demo',shop:'Test',asOf:today,exportedAt:'',preview:false,warnings:[],
  subscriptions:[{ref:1,id:'007',name:'Reena',plan:'Weekly',status:'ACTIVE',gift:false,renewalAfter:addDays(today,-2)}],
  balances:[{id:'007',name:'Reena',paise:49900}],
  visits:[{id:'007',name:'Reena',date:day,zone:'West',slot:'10 am',paise:15000}]};

function conversation(){
  let memory:Conversation={};
  return (raw:string)=>{
    const turn=prepareTurn(run.stops,raw,day,memory);
    const query=operationQuery(turn.question);
    const result=query && !turn.reply ? operationAnswer(book,query,day,today,turn.lang):null;
    const answer=turn.reply||result?null:askDay(run,new Map(),turn.question,day,memory.row,undefined,turn.lang,turn.detail);
    memory=rememberTurn(turn,run.stops,answer?.focus,result?.source?.id);
    return {turn,answer,text:turn.reply??result?.text??answer?.text??'',memory};
  };
}

describe('Daylist conversation, offline',()=>{
  it('understands a collection request for this run without losing unknown qualifiers',()=>{
    for(const q of ['कल के लिए कुल कितने रुपये लेने हैं?', 'Show me the collection for this run', 'इस लिस्ट में कितने पैसे लेने हैं?', 'इस रूट पर कुल कितने रुपये लेने हैं?']){
      expect(conversation()(q).text,q).toContain('₹260');
    }
    for (const q of ['Show me the collection for Tulsa on this run','इस लिस्ट में पुणे से कितने पैसे लेने हैं?', 'कल के लिए पुणे में कितने रुपये लेने हैं?']){
      expect(conversation()(q).text,q).not.toContain('₹');
    }
  });
  it('follows an exact ID through changes of topic and script without treating the ledger as the route',()=>{
    const ask=conversation();
    const slot=ask('#007 ka slot kya hai?').text;
    expect(slot).toContain('10 am');
    expect(slot).not.toMatch(/150|West/);
    expect(ask('aur kitna lena hai?').text).toContain('₹150');
    expect(ask('और उनका बकाया कितना है?').text).toContain('₹499');
    expect(ask('aur unki agli delivery kab hai?').text).toContain(day);
    expect(ask('unse kitna lena hai?').text).toContain('150');
    expect(ask('paise aa gaye?').text).not.toMatch(/₹|499|150/);
    expect(ask('उनका बकाया?').text).toContain('#ID');
    expect(ask('#404 ka balance?').memory.id).toBeUndefined();
    expect(ask('aur unka time?').text).toContain('#ID');
  });
  it('preserves topic for an area follow-up and refuses unknown zones',()=>{
    const ask=conversation();
    expect(ask('East mein kitna collect karna hai?').text).toContain('₹90');
    expect(ask('aur West mein?').text).toContain('₹170');
    expect(ask('वेस्ट में कितने पैसे लेने हैं?').text).toContain('₹170');
    expect(ask('Gurgaon mein kitna lena hai?').text).not.toMatch(/₹/);
    expect(ask('रीना से कितने पैसे लेने हैं?').text).not.toMatch(/₹/);
    expect(ask('#००७ का बकाया कितना है?').text).toContain('#ID');
    expect(ask('kitna profit hai?').text).toContain('Accounts');
  });
  it('handles a change of day and keeps an ambiguous person out of the next answer',()=>{
    const ask=conversation();
    expect(ask('कल कितनी डिलीवरी हैं?').text).toContain('4');
    expect(ask('और आज?').text).toContain(today);
    expect(ask('Dev ka time?').answer?.sources).toHaveLength(2);
    expect(ask('uska balance?').text).toContain('#ID');
    expect(ask('#007 aur #A12 ka balance?').text).not.toContain('499');
    expect(ask('कल कितनी डिलीवरी हुई?').text).not.toMatch(/₹|\d/);
  });
  it('preserves staff wording for previews and never treats proof or ambiguous edits as lookups',()=>{
    const ask=conversation();
    const text='#007 kal phool mat bhejna';
    expect(ask(text).turn.draft).toBe(text);
    for(const q of ['#007 को पेमेंट मार्क कर दो','confirm kar do #007','hold mat karna #007','कितने रुपये मिले?','kal kitne paise mile the?','#007 paid mark kr do','delivery ho gayi?']){
      const result=ask(q);
      expect(result.turn.draft).toBeUndefined();
      expect(result.answer).toBeNull();
      expect(result.text).not.toMatch(/₹|499|150/);
    }
    expect(dispatchCheck(roster,'').cases).toHaveLength(0);
  });
  it('supports operational and review questions without a model',()=>{
    const ask=conversation();
    expect(ask('नमस्ते').text).toContain('नमस्ते');
    expect(ask('namaste bhai').text).toContain('Namaste');
    expect(ask('bhai kal ka kya scene hai?').answer?.tool).toBe('brief');
    expect(ask('कल क्या क्या करना है?').answer?.tool).toBe('brief');
    expect(ask('kal kisko phool bhejne hain?').answer?.sources).toHaveLength(4);
    expect(ask('कल किसे फूल भेजने हैं?').answer?.sources).toHaveLength(4);
    expect(ask('aur aaj?').text).toContain(today);
    expect(ask('किसकी डिलीवरी रोकनी है?').answer?.tool).toBe('holds');
    expect(ask('kitne checks baaki hain?').answer?.tool).toBe('changes');
    expect(ask('किसका रिन्यूअल है?').text).toContain('Reena');
    expect(ask('कुल बकाया कितना है?').text).toContain('₹499');
    expect(ask('West mein kitni deliveries hain?').answer?.sources).toHaveLength(2);
    expect(ask('सुमन की टाइमिंग क्या है?').text).toContain('3 pm');
    const area=ask('और उसका एरिया?').text;
    expect(area).toContain('East');
    expect(area).not.toContain('3 pm');
    expect(ask('और कब भेजना है?').text).toContain('3 pm');
  });
  it.each(['कल कितनी डिलीवरी हो चुकी हैं?', 'आज कितनी डिलीवरी हुई हैं?', 'पैसे आ गये?', 'kitni deliveries ho chuki hain?', 'payment ho gyi?', 'aaj kitna collection hua?'])(
    'does not substitute plans or balances for a result: %s', q=>{
      const reply=conversation()(q);
      expect(reply.turn.reply).toMatch(/रसीद|receipt/);
      expect(reply.text).not.toMatch(/₹|\d/);
    });
  it.each([
    ['phool kuch din ke liye rok dena','Hold / skip'],['अगले सोमवार तक डिलीवरी बंद कर दें','Hold / skip'],
    ['client ne bola abhi nhi bhejna','Hold / skip'],['इस बार फूल नहीं चाहिए','Hold / skip'],
    ['paise mil chuke hain','Payment'],['बैंक ट्रांसफर हुआ है','Payment'],['नकद लेना होगा','Payment'],
    ['shaam ko bhejna plz','Change'],['दूसरे पते पर पहुँचा दो','Change'],['time shift karna','Change'],
    ['hold mat karna','Unclear'],['डिलीवरी रोकना नहीं','Unclear'],['do not cancel','Unclear'],
    ['delivery ka hold hata do','Unclear'],['gate band hai','Unclear']
  ])('categorizes a new phrase: %s',(message,kind)=>{
    const source='#007 '+message;
    expect(dispatchCheck(roster,source).cases[0]).toMatchObject({source,kind,candidates:[{id:'007'}]});
  });
});
