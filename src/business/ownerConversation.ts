import {addDays} from './dates';
import {conversationGuard,invalidTag,replyLanguage,say,words,wantsBalance} from './dayLanguage';
import {readQaTool} from './qaTools';
import type {QaToolContext} from './qaTools';
import type {OwnerAnswer} from './localAgent';

// A small, literal grammar for high-value owner questions. Resolve only
// unambiguous scopes here. Customer values never enter a model prompt.
export function ownerConversation(context:QaToolContext,raw:string,history:readonly string[]=[]):OwnerAnswer|null {
  const lang=replyLanguage(raw);
  if(lang==='en')return null;
  const speak=(hi:string,roman:string)=>say(lang,'',hi,roman);
  const reply=(answer:string,source?:string):OwnerAnswer=>({mode:'local-tools',answer,...(source?{sources:[source]}:{})});
  const q=words(raw.replace(/#[a-z0-9_-]+/gi,' ')).replace(/^(?:please|zara|मुझे|कृपया|bhai|aur|और) /,'');
  const guard=conversationGuard(raw,lang);
  if(guard)return reply(guard);
  const tags=Array.from(raw.matchAll(/#([a-z0-9][a-z0-9_-]{0,39})(?![a-z0-9_-])/gi),m=>m[1]);
  const clarify=()=>reply(speak('एक ग्राहक का सही #ID बताइए।','Ek customer ka exact #ID bataiye.'));
  const money=(value:number)=>'₹'+value.toLocaleString('en-IN',{maximumFractionDigits:2});
  const earlier=history[history.length-1]??'';
  if(invalidTag(raw) || tags.length>1 || raw.includes('#') && tags.length!==1) return clarify();
  if(wantsBalance(q)){
    const pronoun=/^(?:uska|iska|unka|उनका|इसका|उसका) /.test(q);
    const prior=pronoun && !tags.length && !invalidTag(earlier) ? earlier.match(/#[a-z0-9][a-z0-9_-]*/gi) : null;
    const id=tags[0]??(prior?.length===1?prior[0].slice(1):undefined);
    if(pronoun&&!id)return clarify();
    if(!q.split(' ').every(w=>/^(?:ka|kitna|baaki|baki|bakaya|balance|total|hai|hain|kya|uska|iska|unka|batao|paisa|pending|payment|का|कितना|बाकी|बकाया|बैलेंस|कुल|है|हैं|क्या|उनका|इसका|उसका|बताओ|पैसा|पेमेंट)$/.test(w)))
      return clarify();
    if(id){
      if(id.includes('_'))return clarify();
      const result=readQaTool(context,'find_customer',{name:'#'+id,field:'balance'});
      if(result.name!=='find_customer'||result.data.length!==1||result.data[0].id!==id)return clarify();
      const c=result.data[0];
      const older=c.inactivePending ? speak(' होल्ड या बंद खातों में अलग से दर्ज बकाया: ',' Hold ya band accounts mein alag se pending: ')+money(c.inactivePending) : '';
      return reply('#'+id+' '+c.name+' · '+money(c.amountOwed)+speak(' बकाया है (सक्रिय सदस्यता)। यह रसीद नहीं है।',
        ' baaki hain (active subscription). Ye receipt nahi hai.')+older,'Customer register · #'+id);
    }
    if(pronoun || /^(?:ka|का) /.test(q)) return clarify();
    const result=readQaTool(context,'get_pending_collections',{limit:5});
    if(result.name!=='get_pending_collections')return null;
    const ledger=result.data;
    return reply(money(ledger.totalPending)+speak(' बकाया है। सक्रिय खाते: ',' baaki hain. Active accounts: ')+ledger.customerCount+
      speak('। यह मिली हुई रकम नहीं है।','. Ye received payment nahi hai.'),'Pending subscription cycles');
  }
  if(tags.length)return null;
  if(/^(?:kiski renewal(?: due)? hai|renewal kiski hai|किसका रिन्यूअल है|रिन्यूअल किसका है|किसका नवीकरण करना है)$/.test(q)){
    const result=readQaTool(context,'get_renewals_due',{});
    if(result.name!=='get_renewals_due')return null;
    const names=result.data.slice(0,5).map(r=>r.name+' #'+r.customerId);
    return reply(result.data.length+speak(' रिन्यूअल जाँचने हैं। पहले डिलीवरी की पुष्टि करें।',' renewals check karne hain. Pehle delivery verify kijiye.')+
      (names.length?'\n'+names.join(' · '):''),'Renewal list · '+context.today);
  }
  const when=/^(आज|कल)(?: की)?(?: कितनी)? (?:डिलीवरी|डिलिवरी|डिलीवरीज़|ऑर्डर)(?: कितनी| कितने)? (हैं|है|थीं|थी|होंगी)$/.exec(q);
  const follow=/^(?:आज|कल)$/.test(q) && /^(आज|कल)(?: की)? कितनी (?:डिलीवरी|डिलिवरी) (?:हैं|होंगी)$/.test(words(earlier));
  if(when||follow){
    const date=q.startsWith('आज')?context.today:addDays(context.today,when?.[2].startsWith('थ')?-1:1);
    const result=readQaTool(context,'get_deliveries',{date});
    if(result.name!=='get_deliveries')return null;
    return reply(date+' के प्लान में '+result.data.count+' डिलीवरी हैं। यह डिलीवरी पूरी होने का प्रमाण नहीं है।','Delivery sheet · '+date);
  }
  return null;
}
