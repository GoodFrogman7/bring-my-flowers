/** Small offline language layer shared by the browser and the owner console.
 * These keys are for matching only. Never rewrite IDs, evidence or a draft. */
export type Language='en'|'hi'|'hinglish';
export const say=(language:Language,en:string,hi:string,hinglish:string)=>
  language==='hi' ? hi : language==='hinglish' ? hinglish : en;

// Route IDs are ASCII and case-sensitive. Never match just the valid prefix of
// "#007अ", a zero-width split, or one valid tag beside an unreadable second ID.
export function invalidTag(text:string) {
  return /[#＃]/.test(text.replace(/#[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}(?![\p{L}\p{M}\p{N}\p{Cf}_-])/gu,''));
}

export function words(text:string){
  return text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g,'')
    .toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
}

export function replyLanguage(text:string,previous?:Language):Language {
  if(/[\u0900-\u097f]/.test(text)) return 'hi';
  if(/\b(?:suno|madad|koi|unse|usse|usko|unko|rok\w*|baaki|bakaya|vasooli|vasuli|lijiye|zara|baje|humare|hamare|agli|agla|nhi)\b/i.test(text)) return 'hinglish';
  if(/\b(namaste|namaskar|bhai|yaar|ji|bata\w*|dikh\w*|kitn\w*|kaun\w*|kon|kis\w*|kya|kyu\w*|kab|kahan|kidhar|pehle|pahle|abhi|aaj|kal|parso\w*|hai|hain|hoga|tha|thi|ka|ke|ki|ko|se|mein|aur|iska|uska|un\w{0,2}ka|unka|unke|iski|uski|uske|mujhe|paisa|paise|baki|baaki|lena|lene|bhej\w*|chahiye|mat|nahi\w*|shukriya|dhanyavaad|theek)\b/i.test(text))
    return 'hinglish';
  if(/^\s*(?:#\S+|ok|yes|no|thanks|time|slot|balance|zone|and (?:their|his|her) \w+)[ !?.]*$/i.test(text)) return previous??'en';
  return 'en';
}

// Use bounded words: an alias such as Rokit or a note about a closed bank
// must not be read as an instruction to stop a delivery.
export function dispatchSignals(source:string) {
  const q=words(source.replace(/#[a-z0-9_-]+/gi,' '));
  const reverse=/\b(?:(?:do not|don t|dont|never|mat|nahi|nahin|nhi) (?:skip|stop|hold|cancel|pause|rok\w*|band)|(?:hold|cancel|skip|band|pause|rok\w*) (?:mat|nahi|nahin|nhi|na)\b|(?:remove|lift) (?:the )?hold)\b|(?:मत|नहीं) (?:रोक|बंद|कैंसिल)|(?:रोक\S*|बंद|होल्ड|कैंसिल) (?:मत|नहीं|ना)|(?:hold|skip|cancel) (?:मत|नहीं)/.test(q);
  const hold=/\b(?:hdtnp|hold|pause|skip|cancel|stop|(?:mat|nahi|nahin|nhi|nai|na) (?:bhej\w*|dena|deliver\w*|cha+hiy\w*)|(?:rok|rokna|rokni|rokne|roko|rukwa|rokwa)(?: do| dena| dijiye|na)?|band (?:kar\w*|kr\w*|rakh\w*)|do not send|don t send|dont send|no delivery)\b|(?:मत|नहीं|नही|ना) (?:भेज|देना|चाहिए|चाहिये|आना)|रोक(?:ो|ना|नी|ने|ें|कर|वा| दो| द| रख)|बंद (?:कर|रख)|होल्ड|स्किप|कैंसिल/.test(q);
  const payment=/\b(?:paid|pay|payment|paymnt|collect\w*|advance|cash|upi|gpay|paytm|balance|bank transfer|transferred|receipt|refund|dues?|paisa|paise|pese|pymt|bhugtan|rupay\w*|rakam|udhaar|bakaya|vasooli)\b|₹|पैस[ेाों]|रुप[यए]|रसीद|भुगतान|पेमेंट|पेमेन्ट|नकद|कैश|बकाया|यूपीआई|वसूली|उधार|बैंक ट्रांसफर/.test(source.includes('₹')?'₹ '+q:q);
  const change=/\b(?:move|instead|slot|after|before|address|time|timing|resume|restart|replace\w*|change|shift|reschedul\w*|send|gift|deliver\w*|morning|afternoon|evening|baje|subah|shaam|sham|dopahar|dop[eha]+r|pata|badal\w*|bhej\w*|chalu|shuru|wapas)\b|बजे|सुबह|दोपहर|शाम|पता बदल|नया पता|समय|टाइम|पहुंच|पहुँच|चालू|दोबारा|शुरू|भेज|बदल|डिलीवरी|डिलिवरी|रिप्लेस/.test(q);
  const undo=/\b(?:hold|pause|skip|rok) (?:ko )?(?:hata\w*|hta\w*|remove|cancel|khatam|withdraw)\b|(?:होल्ड|रोक|hold|pause) (?:को )?(?:हटा|खत्म|ख़त्म)/.test(q);
  const conflict=hold && /\b(?:restart|resume|chalu|shuru)\b|(?:होल्ड|रोक).*(?:फिर शुरू|चालू)/.test(q);
  const negated=/\b(?:not (?:on )?(?:hold|paused|cancelled)|cancel (?:the )?(?:pause|hold)|(?:skip|hold|pause|cancel|stop) (?:pe |par )?(?:no|nahi|nhi|nahin)\b|(?:no )?(?:send|deliver) as usual)\b|(?:स्किप|कैंसिल|होल्ड) (?:नहीं|मत)/.test(q);
  const withheld=/\b(?:do not|don t|dont|never) deliver\b|(?:नहीं|मत|नही) (?:देने|दें|दीजिए)/.test(q);
  return {
    hold:hold||withheld,
    reverse:reverse||undo||conflict||negated,
    payment:payment||/राशि|रक़?म/.test(q),
    change:change||/\bswap\b|की जगह|के बजाय/.test(q)
  };
}

export const asksForProof=(q:string)=>
  /\b(?:actually (?:paid|received|collected|delivered)|paid|received|collected|verified|delivered|completed|settled|proof|mila|mili|mile|mil (?:gaya|gayi|gaye|gya|gye|chuka|chuke)|aa (?:gaya|gaye|gya|gye)|aa?ye|jama (?:hua|hue|ho)|payment (?:ho|hua|hui|ki|kar)|(?:cash|paisa|paise|delivery|deliveries|deliver|collect|upi) (?:ho|hua|hui|hue|ki|kiya|kiye|kar diya|kar di|kar liya|liya|done)|de diya|pahunch\w*|pohanch\w*|bhej (?:di|diya|diye))\b|(?:मिल[ेाी]|मिल ग|प्राप्त|आ गए|आ गया|आये|जमा हो|पहुंच|पहुँच|हो (?:गई|गया|गए)|कर (?:दी|दिया|लिया)|दे दिए|भेज दि|वसूल किए|भुगतान किया|डिलीवर हुआ)/i.test(q);

export const asksToWrite=(q:string)=>
  /\b(?:mark|refund|approve|delete|erase|modify|execute|apply|post|send (?:a )?(?:message|whatsapp)|paid (?:kar|kr)|payment (?:likh|record|update|chadha)|confirm (?:kar|kr)|entry (?:kar|kr))\b|मार्क|दर्ज|हटा दो|डिलीट|रिफंड|भुगतान लिख|पेड कर|पुष्टि कर|अपडेट कर|मैसेज भेज/.test(q);

export const wantsPause=(q:string)=>
  /\b(?:holds?|skip\w*|paus\w*|hdtnp|ruke|ruk[ia]|rok\w*|band|mat bhej\w*|nahi bhej\w*)\b|रोक|रुक|मत भेज|नहीं भेज|स्किप|होल्ड|बंद/.test(q);

export const wantsBalance=(q:string)=>
  /\b(?:balance|balances|bakaya|outstanding|udha+a?r|owe\w*|pending (?:payments?|amount|balances?|dues?)|(?:paisa|paise|payment|rupaye|kitna) (?:baki|baaki|pending)|(?:baki|baaki) (?:paisa|paise|payment|amount))\b|बकाया|बैलेंस|उधार|(?:पैसे|कितना|रुपये) बाकी|बाकी (?:पैसे|रकम)/.test(q);

export const wantsMoney=(q:string)=>
  /\b(?:collect\w*|cash|money|paisa|paise|pese|payment\w*|rupay\w*|vasooli|vasuli|lena|lene|len[ai] hai|dues?)\b|पैस[ाे]|रुपये|कलेक्शन|लेना|लेने|वसूल|कैश|पेमेंट/.test(q);

export const pastTense=(q:string)=>/\b(?:was|were|did|yesterday|tha|thi|theen|thay|hua|hui|hue|gayi|gaye)\b|था|थी|थे|हुई|हुआ|हुए/.test(q);

export function conversationGuard(raw:string,lang:Language) {
  const q=words(raw.replace(/#[a-z0-9_-]+/gi,''));
  if(asksToWrite(q)) return say(lang,
    'Nothing changed. A person must verify payments and approve edits in the original records.',
    'मैंने कोई बदलाव नहीं किया। भुगतान की पुष्टि और रिकॉर्ड में बदलाव के लिए मालिक की मंज़ूरी ज़रूरी है।',
    'Maine kuch nahi badla. Payment verify karne aur record badalne ke liye owner ki approval chahiye.');
  const finished=/\b(?:ho (?:chuk[aiye]+|gayi|gai|gaya|gaye|gye|gyi|gya)|kar (?:chuk[aiye]+|liye|li|diye)|mil (?:chuki|gai)|(?:payments?|collections?|delivery|deliveries|upi) (?:hua|hui|hue|done))\b|हो (?:चुक|गई|गयी|गए|गये|गया)|कर (?:चुक|ली|लिए|दिए)|मिल चुक|(?:डिलीवरी|डिलिवरी|पेमेंट|भुगतान|कलेक्शन) (?:हुआ|हुई|हुए|हो गई)|पूरी (?:हुई|हो)|पैसे आ (?:गए|गये)/.test(q);
  const receiptOrResult=/\b(?:done|did .{0,45}\b(?:pay|receive|get|finish)|pay (?:kar|kr) (?:diya|di|dia)|paise (?:diye|aa chuke)|paisa aaya)\b|पैसे (?:आ चुक|दि[एये]|आए|आयी)|पेमेंट आ (?:गई|गयी|चुकी)|भुगतान हो/.test(q);
  const returned=/\b(?:brought|bring back|got|took in|came in|waapas|wapas|laaya|laya|aaya|aayi)\b|(?:लाया|लाए|लायी|लाकर|लेकर आ|ले आया|ले आए|वापस आए)/.test(q) &&
    /\b(?:cash|money|cashflow|rupees|amount|payment|paise|paisa|rupay\w*|driver|box|order)\b|ड्राइवर|नकद|कैश|रकम|पैसे|भुगतान/.test(q);
  if(asksForProof(q)||finished||receiptOrResult||returned) return say(lang,
    'I can show the plan, not verify a receipt or completed delivery. Check the receipt or driver record.',
    'मेरे पास सिर्फ़ प्लान है। पैसे मिले या डिलीवरी हुई, इसकी पुष्टि के लिए रसीद या ड्राइवर का रिकॉर्ड देखें।',
    'Mere paas sirf plan hai. Paise mile ya delivery hui, ye confirm karne ke liye receipt ya driver ka record dekhiye.');
}
