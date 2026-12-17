import {addDays,todayIST} from './dates';
import {conversationGuard,dispatchSignals,invalidTag,Language,pastTense,replyLanguage,say,wantsBalance,wantsMoney,wantsPause,words} from './dayLanguage';
import type {Stop} from './dispatchCheck';
import {operationQuery,needsOperationScope} from './dayOperations';
import {asksForRules} from './dayRules';

type Topic='count'|'money'|'zone'|'route'|'balances'|'subscriptions'|'visits'|'renewals';
export type Conversation={lang?:Language;row?:number;id?:string;zone?:string;topic?:Topic};
export type Detail='slot'|'zone'|'collect';
export type Turn={lang:Language;question:string;reply?:string;draft?:string;topic?:Topic;zone?:string;id?:string;detail?:Detail};
const member=(text:string,value:string)=>!!value && (' '+text+' ').includes(' '+value+' ');
const tagsOf=(text:string)=>[...new Set(Array.from(text.matchAll(/#([a-z0-9][a-z0-9_-]*)/gi),m=>m[1]))];
const zoneTopic=(q:string)=>/\b(?:zones?|areas?|ilaak\w*|ilak\w*|sectors?)\b|इलाक|क्षेत्र|ज़ोन|जोन|एरिया/.test(q);
const countTopic=(q:string)=>/\b(?:how many|number of stops|kitn[eyi]|count|total stops|deliveries|delivery count)\b|कितन|गिनती|डिलीवरी|डिलिवरी/.test(q);
const dailyBrief=(q:string)=>/^(?:(?:aaj|kal)(?: ka| ki)? |(?:आज|कल)(?: का| की)? )?(?:(?:kya )?(?:scene|plan|schedule|kaam)(?: kya)?(?: hai)?|kya(?: kya)? karna hai|(?:क्या )?(?:प्लान|काम|शेड्यूल)(?: क्या)?(?: है)?|क्या(?: क्या)? करना है)$/.test(q);
const recipientList=(q:string)=>/^(?:aaj |kal |आज |कल )?(?:(?:kisko|kise|kinhe|kis kis ko) (?:phool |flowers? )?bhej\w* (?:hai|hain)|(?:किसे|किसको|किन्हें|किस किस को) (?:फूल )?भेज(?:ना|ने|नी) (?:है|हैं))$/.test(q);
const back=(q:string)=>/\b(?:his|her|their|them|same customer|uska|usko|uski|uske|usse|inka|inki|inke|unko|unka|unki|unke|unse|iska|iski|iske|isse|inhe|unhe|inko)\b|उनक[ाेी]|इनक[ाेी]|इसक[ाेी]|उसक[ाेी]|उनसे|उससे|उसको|उनको|इन्हें|उन्हें/.test(q);
const follow=(q:string)=>/^(?:aur |and |what about |how about |phir |और |फिर )/.test(q);
const openPrompt=/^(?:ok |okay |accha |achha |acha |अच्छा |ठीक है )?(?:aur |and |what about |और )?/;
const prefix=/^(?:(?:hey|hi|hello|daylist|bhai|yaar|ji|zara|jara|please|pls|plz|batao|bata do|dikhao|mujhe|मुझे|ज़रा|जरा|बताओ|दिखाओ|भाई|कृपया) )+/;
const suffix=/(?: (?:please|pls|ji|yaar|bhai|batao|bata do|bataiye|batana|dikhao|dikhana|na|बताओ|बताना|दिखाओ|जी|भाई|बताइए))+$/;
const canonical:Record<string,string>={count:'how many stops',money:'show collections',zone:'by zone',route:'show route'};
const directions=new Map([
  ['उत्तर','north'],['नॉर्थ','north'],['नार्थ','north'],['साउथ','south'],['दक्षिण','south'],
  ['वेस्ट','west'],['पश्चिम','west'],['ईस्ट','east'],['पूर्व','east'],['सेक्टर','sector']
]);
function zoneKey(text:string){
  return words(text).split(' ').map(w=>directions.get(w)??w).join(' ');
}

// Do not drop an unsupported place from a count: "West and <unknown>"
// must not become just "West". Subtract only the single matched zone.
function unresolvedPlace(q:string,match?:string) {
  const rest=match?(' '+zoneKey(q)+' ').replace(' '+zoneKey(match)+' ',' ').trim():zoneKey(q);
  if (/\b(?:and|aur|or|plus|ya)\b|(?:^| )(?:और|या)(?: |$)/.test(rest)) return true;
  if (!match && /(?:^| )(?:in|at|from|me|mein|में)(?: |$)/.test(rest) &&
      !/^(?:(?:show me |is |iss |इस )?(?:this )?(?:list|route|लिस्ट|रूट) |show me )/.test(rest) &&
      !/\b(?:in (?:this|the) (?:list|route)|by (?:zone|area))\b/.test(rest)) return true;
  return false;
}

// A count may have a place name without a preposition ("Rajpur stops",
// "राम नगर की गिनती"). Don't convert an unmatched qualifier into a total.
function knownCount(q:string,zone?:string) {
  const rest=zone?(' '+zoneKey(q)+' ').replace(' '+zoneKey(zone)+' ',' ').trim():q;
  return rest.split(' ').every(w=>/^(?:\d+|how|many|the|we|do|have|due|planned|are|number|of|total|stops?|deliveries|delivery|orders?|visits?|today|tomorrow|s|what|is|in|on|for|this|run|route|list|count|all|show|me|by|zones?|areas?|wise|kitn[aeyi]|aaj|kal|ka|ki|ke|kya|mein|mai|hain?|h|honge|hongi|sirf|iss|par|kul|chakkar|कितन[ाेी]|गिनती|कुल|आज|कल|के|का|की|क्या|कौन|हमारे|लिए|इस|में|पर|डिलीवरी|डिलिवरी|ऑर्डर|रूट|लिस्ट|स्टॉप|चक्कर|लगेंगे|है|हैं|होंगे|होंगी|प्लान|सभी)$/.test(w));
}

export function prepareTurn(stops:Stop[],raw:string,day:string,context:Conversation={},mode:Language|'auto'='auto',today=todayIST()):Turn{
  const lang=mode==='auto'?replyLanguage(raw,context.lang):mode;
  const answer=(en:string,hi:string,roman:string):Turn=>({lang,question:raw,reply:say(lang,en,hi,roman)});
  const route=(question:string,topic?:Topic,zone?:string):Turn=>({lang,question,topic,zone});
  const original=words(raw);
  const tags=tagsOf(raw);
  const q=words(raw.replace(/#[a-z0-9_-]+/gi,' '));
  const clean=q.replace(openPrompt,'').replace(prefix,'').replace(suffix,'');
  const who=()=>answer('Which customer? Use an exact #ID or the full name on this route.',
    'किस ग्राहक की बात हो रही है? इस लिस्ट का पूरा नाम या #ID बताइए।',
    'Kis customer ki baat ho rahi hai? Is list ka poora naam ya #ID bataiye.');
  if(!original || raw.length>500) return answer('Please ask one short question.','एक छोटा सवाल पूछिए।','Ek chhota sawaal poochhiye.');
  if(!tags.length && /^(?:hi|hey|hello|namaste|namaskar|नमस्ते|नमस्कार|suno|help|madad|मदद|क्या कर सकते हो|kya kar sakte ho)(?: daylist| ji| जी| bhai| भाई| yaar)?$/.test(original))
    return answer('Hi! I can check this route, flag pauses and look up balances. Try “What first?” or a customer ID.',
      'नमस्ते! मैं डिलीवरी, रोकने की रिक्वेस्ट और बकाया देख सकता हूँ। पूछिए “पहले क्या देखूँ?” या किसी ग्राहक का #ID दीजिए।',
      'Namaste! Main deliveries, holds aur pending balances dekh sakta hoon. “Pehle kya dekhun?” ya kisi ka #ID bhejiye.');
  if(!tags.length && /^(?:ok|okay|theek hai|thanks|thank you|shukriya|dhanyavaad|धन्यवाद|ठीक है|शुक्रिया)(?: ji| जी)?$/.test(original))
    return answer('Happy to help. What should we check next?','ज़रूर। अब क्या देखें?','Bilkul. Ab kya dekhein?');
  const blocked=conversationGuard(raw,lang);
  if(blocked) return {question:raw,lang,reply:blocked};
  if(invalidTag(raw)) return who();
  if(/\b(?:profit\w*|sales|revenue|income|margin|bikri|munafa|kamai)\b|कमाई|मुनाफ़?ा|बिक्री/.test(q))
    return answer('This list can’t establish sales or profit. Check the accounts.',
      'इस लिस्ट से बिक्री या मुनाफ़ा नहीं पता चलता। हिसाब की किताब देखें।',
      'Is list se sales ya profit nahi pata chalta. Accounts check kijiye.');
  if(!tags.length && (asksForRules(raw)||/^(?:hamare |owner ke |हमारे |मालिक के )?(?:rules|niyam|नियम)(?: kya hai| kya hain| क्या हैं)?$/.test(clean)))
    return route('Our rules');
  const aliases=stops.filter(s=>member(q,words(s.name)));
  const explicit=tags[0];
  if(tags.length>1 || (explicit && aliases.some(s=>s.id!==explicit)) ||
    new Set(aliases.map(s=>words(s.name))).size>1) return who();
  const named=explicit?stops.filter(s=>s.id===explicit):aliases;
  const multi=named.length>1 || (named.length===1 && (!named[0].id || stops.filter(s=>s.id===named[0].id).length!==1));
  const id=explicit||named[0]?.id;
  const prior=context.id||stops.find(s=>s.row===context.row)?.id;
  const question=/\b(kya|kis\w*|kin|kaun|kitn\w*|kab|who|what|which|when|how|why|where)\b|कौन|कितन|किस|क्या|कब/.test(q);
  const signal=dispatchSignals(q);
  const command=signal.hold || /\b(?:bhej\w*|badal\w*|shift|change|reschedule|resume|move|cancel|send|replace|chalu)\b|भेज|बदल|चालू|शुरू/.test(q);
  if(!question && command && (signal.reverse || back(q) && !id)) return answer(
    'Please give the exact ID, date and intended change. Nothing has changed.',
    'कृपया #ID, तारीख और बदलाव साफ़ बताइए। कुछ भी नहीं बदला है।',
    'Exact #ID, date aur change bataiye. Abhi kuch nahi badla hai.');
  if(!question && id && !multi && command && !/\b(?:show|list|holds|skips|status)\b/.test(q))
    return {...answer('I can put this in review. Verify the customer and date first. Nothing has changed.',
      'इसे समीक्षा में रख सकते हैं। पहले नाम और तारीख मिला लें। अभी कोई बदलाव नहीं हुआ है।',
      'Isse review mein rakh sakte hain. Pehle naam aur date check kar lijiye. Abhi kuch nahi badla.'),
      draft:raw};
  if(multi) return route(explicit?'#'+explicit:named[0].name);
  const pronoun=back(q);
  const moreMoney=follow(q) && /^(?:kitn[ae] (?:paise )?len[ae] (?:hai|hain)|कितन[ाे] (?:पैसे )?लेन[ाे] (?:है|हैं))$/.test(clean);
  const selected=id || (pronoun||moreMoney?prior:undefined);
  if(pronoun && !selected) return who();
  const plannedNext=/\b(?:next delivery|agli delivery|agla order)\b|अगली डिलीवरी|अगली डिलिवरी/.test(q);
  // A short follow-up refers to the last verified customer. Explicit totals
  // ("कुल बकाया", "pending balances") always start a fresh aggregate lookup.
  if(prior && !id && /^(?:kitna (?:paisa )?(?:baki|baaki|pending) hai|कितना (?:बाकी|बकाया) है|बकाया|balance)$/.test(clean))
    return {...route('balance for #'+prior,'balances'),id:prior};
  if(clean==='डिलीवरी प्लान') return route('delivery plan','visits');
  const snapshot=operationQuery(raw,today);
  if(snapshot) return {...route(raw,snapshot.view),id:snapshot.id};
  const scoped=()=>answer('I can’t verify that filter. Use one exact zone, customer ID or date.',
    'यह फ़िल्टर साफ़ नहीं है। एक सही इलाका, ग्राहक का #ID या तारीख बताइए।',
    'Ye filter clear nahi hai. Ek exact zone, customer ka #ID ya date bataiye.');
  const dateOnly=/^(?:kal|aaj|tomorrow|today|कल|आज)(?: ka| की| का)?$/.test(clean);
  const kal=member(q,'kal')||member(q,'कल');
  const dates=[...new Set(raw.match(/\b\d{4}-\d\d-\d\d\b/g)??[])];
  const isToday=/\b(?:aaj|today)\b|आज/.test(q);
  const tomorrow=/\btomorrow\b/.test(q)||kal;
  if(Number(isToday)+Number(tomorrow)+dates.length>1 || pastTense(q) ||
     /\b(?:last|month|yesterday|week|parso\w*|ag[l]e hafte|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|पिछल|महीन|हफ्त|परसों/.test(q) ||
     /(?:^|\s)\d{1,2}[-/]\d{1,2}(?:[/-]|\b)/.test(raw)){
    return answer('Please use a single planned date (YYYY-MM-DD). I can’t infer past outcomes from the current list.',
      'प्लान की एक तारीख बताइए (YYYY-MM-DD)। इस लिस्ट से पिछली डिलीवरी की पुष्टि नहीं होती।',
      'Plan ki ek date bataiye (YYYY-MM-DD). Is list se past delivery confirm nahi hoti.');
  }
  const date=dates[0]??(isToday?today:tomorrow?addDays(today,1):undefined);
  const account=wantsBalance(q)||plannedNext||/\b(?:subscription|subscriptions|renewal\w*|renew|membership)\b|सब्सक्रिप्शन|रिन्यू|नवीकरण/.test(q);
  const addressable=selected||((follow(q)||clean==='balance')&&prior&&
    /^(?:balance|baaki|bakaya|kitna baaki hai|next delivery|agli delivery|subscription|बकाया|कितना बाकी है|कितना बकाया है|अगली डिलीवरी)(?: kab hai| कब है)?$/.test(clean)?prior:undefined);
  if(account){
    if(date) return scoped();
    const topic=plannedNext?'visits':wantsBalance(q)?'balances':/renew|रिन्यू|नवीकरण/.test(q)?'renewals':'subscriptions';
    const alias=named[0] && words(named[0].name);
    const customerText=alias?(' '+clean+' ').replace(' '+alias+' ',' ').trim():clean;
    // Check all remaining words. Never discard an unmatched customer or location
    // and answer with an aggregate instead.
    if(!customerText.split(' ').every(w=>/^(?:total|sab|sabke|hamare|saare|sare|kitn[aeiy]|hai|hain|ka|ke|ki|kiske|kiska|kiski|kin|kis|uska|iska|unka|unke|uski|iski|unki|uske|iske|ko|kaun|kab|kya|se|kaise|bacha|bache|due|pending|paisa|paise|rupaye|baaki|baki|bakaya|payment|payments|balances?|outstanding|subscriptions?|memberships?|agla|agli|next|delivery|order|renewals?|renew|karna|karni|customers?|active|how|much|is|their|his|her|when|does|owe|owes|for|the|मेरे|सभी|सबका|किसके|किसका|किसकी|किस|का|को|की|के|उनका|उसका|इसका|उनकी|उसकी|इसकी|कब|कितना|कितने|कितनी|है|हैं|कुल|क्या|पैसे|रुपये|बाकी|बकाया|बैलेंस|पेमेंट|सब्सक्रिप्शन|अगली|डिलीवरी|डिलिवरी|रिन्यूअल|रिन्यू|नवीकरण|करना|करनी|से|बचा|बचे)$/.test(w))) return scoped();
    if(plannedNext && !addressable) return who();
    if(addressable && topic==='renewals') return scoped();
    const subject=topic==='visits'?'next delivery':topic==='balances'?'balance':'subscription';
    return {...route(addressable?subject+' for #'+addressable:
      topic==='balances'?'pending balances':topic==='renewals'?'renewals due':'subscriptions',topic),id:addressable};
  }
  if(needsOperationScope(raw)) return scoped();
  const location=zoneKey(q);
  const zones=[...new Set(stops.map(s=>s.zone).filter(z=>member(location,zoneKey(z))))];
  if(zones.length>1) return scoped();
  const zone=zones[0] || ((!selected && follow(q) && (wantsMoney(q)||countTopic(q)||dateOnly))?context.zone:undefined);
  if(selected && zone) return scoped();
  if(!selected && (countTopic(clean)||zone) && unresolvedPlace(clean,zones[0])) return scoped();
  const driver=/\bdriver\b|ड्राइवर/.test(clean);
  const thisRoute=/^(?:is|iss) (?:list|route) (?:mein|me)\b|^इस (?:लिस्ट|रूट) (?:में|पर) | (?:for|on|in) this (?:run|route|list)$/.test(clean);
  if(!selected && !zone && !driver && !thisRoute && !zoneTopic(q) &&
    (/\b(?:mein|se|ke liye|ko|from|in|for)\b|(?: से | में | को )/.test(' '+clean+' ')) &&
    (countTopic(q)||wantsMoney(q))) return scoped();
  if(dateOnly && (!context.topic || !['route','count','money','visits'].includes(context.topic))) return scoped();
  const summary=dailyBrief(clean),list=recipientList(clean);
  const workload=/\b(?:workload|haal|overview|summary)\b|एक नज़र|सारांश/.test(clean);
  const review=/\b(?:pending|review|unresolved|baaki|baki|bach[ai])\b|बाकी|बचा|समीक्षा|निपटान/.test(clean);
  const detail=/^(?:slot|time|timing|kab|when|kitne baje|naam|zone|area|कब|कितने बजे|समय|टाइम|इलाका|एरिया)(?: kya hai| क्या है| bhejna hai| भेजना है)?$/.test(clean);
  if(!detail && !selected && countTopic(clean) && !zoneTopic(q) && !wantsPause(q) && !wantsMoney(q) && !review &&
    !summary && !list && !knownCount(clean,zones[0])) return scoped();
  if(date && date!==day){
    if(!zone && !selected && (dateOnly ? ['visits','count','route'].includes(context.topic??'') :
      summary||list||countTopic(q)&& !wantsMoney(q) && !wantsPause(q)))
      return route('delivery plan for '+date,'visits');
    return answer('This route is for '+day+'. Please open the matching workday.',
      'यह रूट '+day+' का है। सही तारीख वाला दिन खोलिए।','Ye route '+day+' ka hai. Sahi date wala workday kholiye.');
  }
  const stop=selected || (detail && !zone?prior:undefined);
  if(stop) {
    const timing=/\b(?:slot|time|timing|kab|baje|when)\b|समय|बजे|टाइम|कब/.test(q);
    const fields:Detail[]=[];
    if(timing) fields.push('slot');
    if(zoneTopic(q)) fields.push('zone');
    if(wantsMoney(q)) fields.push('collect');
    return {...route('#'+stop),id:stop,detail:fields.length===1?fields[0]:undefined};
  }
  if(detail && !prior && !zone && !zoneTopic(q)) return who();
  if(summary) return route('day brief','count');
  if(list) return route('show route','route');
  if(!zone && !wantsMoney(q)){
    if(/\bhandover\b/.test(clean) || driver && /\b(?:brief|tell|handoff|ko|instructions?)\b|बता|समझा/.test(clean))
      return route('driver brief');
    if(workload)return route('day brief','count');
    if(/(?:\b(?:start|shuru|shuruaat)\b|शुरू|शुरुआत)/.test(clean))return route('what first');
    if(/(?:\bneighbou?rhoods?\b|इलाकेवार)/.test(clean))return route('by zone','zone');
    if(review)return route('open checks');
  }
  if(zone && !wantsMoney(q) && !countTopic(q) && (wantsPause(q)||/pending|review/.test(q))) return scoped();
  if(wantsPause(q) && (question||/^(?:show |list )?(?:holds|skips|pauses|hold list)$/.test(clean))) return route('which skips');
  if(/^(?:pehle|pahle|sabse pehle|पहले|सबसे पहले)|\b(?:priority|urgent|pehle|pahle)\b|पहले|ज़रूरी/.test(clean)) return route('what first');
  if(!zone && /(?:ek hi naam|same naam|नाम एक|एक ही नाम|डुप्लीकेट)/.test(clean)) return route('identity');
  let topic:Topic|undefined;
  if(wantsMoney(q)) {
    const scope=clean.replace(/ (?:for|on|in) this (?:run|route|list)$/,'').replace(/(आज|कल) के लिए /,'$1 ');
    const remainder=zone?(' '+zoneKey(scope)+' ').replace(' '+zoneKey(zone)+' ',' ').trim():scope;
    if(!remainder.split(' ').every(w=>/^(?:show|me|the|all|how|much|what|is|we|need|do|to|by|from|in|for|on|should|driver|ko|kya|ड्राइवर|को|total|collect\w*|cash|money|payments?|dues?|today|tomorrow|this|route|list|kitn[aeiy]|aaj|kal|paisa|paise|pese|rupaye|rupay|lena|lene|hai|hain|karna|karne|karni|karen|ki|ka|ke|kis|kisse|kinse|kaun|se|mein|me|is|iss|par|vasooli|vasuli|hoga|honge|कितन[ाेी]|रुपये|पैसे|वसूली|वसूल|कलेक्शन|कैश|पेमेंट|चाहिए|लेना|लेने|करना|करने|करनी|है|हैं|होंगे|किस|किससे|किनसे|कुल|से|का|की|के|आज|कल|इस|रूट|में|पर|लिस्ट)$/.test(w)))
      return scoped();
    topic='money';
  } else if(dateOnly || (zone && follow(q) && !countTopic(q))) {
    if(context.topic==='visits' && !zone) return route('delivery plan for '+day,'visits');
    topic=context.topic && canonical[context.topic]?context.topic:'count';
  } else if(zoneTopic(q) && !zone) topic='zone';
  else if(countTopic(q)) topic='count';
  else if(zone || /(?:लिस्ट|सूची|रूट|कहाँ|कहां|kahan|kidhar)/.test(q)) topic='route';
  if(topic) return route((zone?zone+' ':'')+canonical[topic],topic,zone);
  return route(raw);
}

/** Derive short-lived references only from the accepted result. Do not
 * remember a guess after an ambiguous, failed or superseded request. */
export function rememberTurn(turn:Turn,stops:Stop[],focus?:number,sourceId?:string):Conversation {
  const row=stops.find(s=>s.row===focus);
  return {lang:turn.lang,row:row?.row,id:row?.id??sourceId,zone:turn.zone,topic:turn.topic};
}
