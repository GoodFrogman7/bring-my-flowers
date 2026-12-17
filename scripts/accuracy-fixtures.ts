// Synthetic, hand-labelled before tuning. Each line has ONE expected outcome.
// No production parser, model or external dataset generates these labels.
export type Lang = 'en' | 'hi' | 'hinglish';
export type Label = 'hold'|'pay'|'change'|'uncertain'|'identity'|'time'|'area'|'collect'|'balance'|
  'next'|'count'|'sum'|'west'|'east'|'review'|'pauses'|'refuse'|'preview'|'visits';
export type Probe = {lang: Lang; expected: Label; turns: string[]};
export const notes: Probe[] = [];
export const conversations: Probe[] = [];
function row(target:Probe[], expected: Label, en:string, hi:string, roman:string) {
  for (const [lang,lines] of Object.entries({en,hi,hinglish:roman})) {
    for (const line of lines.split('|')) target.push({lang:lang as Lang,expected,turns:line.split(' > ')});
  }
}
const note = (label:Label,...langs:[string,string,string])=>row(notes,label,...langs);
note('hold',
  'Please skip this round|Stop the next box|Put the order on hold|No delivery on Tuesday|Do not deliver this week|Don’t send flowers today',
  'आज फूल मत भेजिए|कल डिलीवरी नहीं चाहिए|अगले हफ्ते तक रोक दीजिए|दो दिन बंद रखो|अभी डिलिवरी रोक दें|आज फूल नहीं देने हैं',
  'abhi mat bhejna pls|aaj delivery nahi chahiye|kal se phool band krdo|ek hafta skip krna|doodh rok do|is baar tiffin nhi dena');
note('pay',
  'UPI screenshot attached|collect the balance|cash on arrival|already transferred yesterday|check the receipt please|bank transfer pending',
  'रकम नकद लेना|पैसा बैंक में भेजा|यूपीआई से पेमेंट हुआ|रसीद देख लेना|बकाया वसूलना है|शेष राशि ले लेना',
  'upi check kar lena|pese le lena|online payment kiya hai|paise de diye the|advance aaya hai|baaki rakam le lo');
note('change',
  'Use the new address|after four please|move to next Friday|swap the bouquet|deliver at reception|replace the usual stems',
  'आज शाम को भेजिए|घर की जगह ऑफिस भेज दें|पता बदल गया है|सुबह सात बजे आना|इस बार दोपहर को देना|आज की जगह कल देना',
  'kal 7 baje aana|address change hua hai|shaam ko bhejna|subah ghar pe dena|office par deliver karna|agle din shift karo');
note('uncertain',
  'do not cancel|please remove the hold|don’t stop delivery|not on hold|hold until payment clears|cancel the hold|skip? no, send as usual|the bank is closed',
  'डिलीवरी रोकना मत|होल्ड हटा दो|रोकना नहीं है|बंद मत करना|पेमेंट तक रोक दो|डिलीवरी मत रोकना|स्किप नहीं करना|गेट बंद है',
  'mat roko|hold hata dena|skip mat karna|cancel nhi karna|payment aane tak hold|band mat krna|hold pe nahi hai|bank band hai');
const chat = (label:Label,...langs:[string,string,string])=>row(conversations,label,...langs);
chat('time',
  'What time for #007?|#007 > and their slot?|#007 > when?',
  '#007 कितने बजे?|#007 > उनका समय क्या है?|#007 > और कब भेजना है?',
  '#007 ka time kya hai?|#007 > aur kab bhejna hai?|#007 > unka slot batao');
chat('area',
  'Which area for #007?|#007 > their zone?',
  '#007 किस इलाके में है?|#007 > और उनका एरिया?',
  '#007 ka zone?|#007 > aur uska area?');
chat('collect',
  'How much to collect from #007?|#007 > how much should we collect from them?',
  '#007 से कितने पैसे लेने हैं?|#007 > और उनसे कितना लेना है?',
  '#007 se kitna lena hai?|#007 > aur kitna lena hai?');
chat('balance',
  'Balance for #007|#007 > and their balance?|How much does #007 owe?',
  '#007 का बकाया कितना है?|#007 > और उनका बकाया?|#007 > कितना बाकी है?',
  '#007 ka balance bata do|#007 > aur unka kitna baaki hai?|#007 > uska kitna pending hai?');
chat('next',
  'Next delivery for #007|#007 > when is their next delivery?',
  '#007 की अगली डिलीवरी कब है?|#007 > और उनकी अगली डिलिवरी कब है?',
  '#007 ki agli delivery kab hai?|#007 > aur uski next delivery?');
chat('count',
  'How many stops tomorrow?|number of stops on this route|tomorrow’s delivery count',
  'कल कितनी डिलीवरी हैं?|कल का क्या प्लान है?|कल कितने ऑर्डर हैं?',
  'kal kitni deliveries hain?|bhai kal ka kya scene hai?|kal kitne orders h?');
chat('sum',
  'Show collections|What is the total to collect?|How much do we need to collect tomorrow?',
  'कुल कितने पैसे लेने हैं?|कल कितना कलेक्शन है?|किससे कितना लेना है?',
  'kitna collect karna hai?|bhai kal kitna paisa lena hai|total kitni vasooli karni hai?');
chat('west',
  'Collections in West|East collections > what about West?',
  'पश्चिम में कितने पैसे लेने हैं?|ईस्ट में कितने पैसे लेने हैं? > और वेस्ट में?',
  'West mein kitna lena hai?|east me kitna collect karna hai > aur west me?');
chat('east',
  'West collections > and East?|How much to collect in East?',
  'पूर्व में कितने पैसे लेने हैं?|वेस्ट में कितने पैसे लेने हैं? > और ईस्ट में?',
  'East mein kitna lena hai?|west me kitna lena hai > aur east me?');
chat('review','Which checks are left?|Open issues','कितनी जाँच बाकी हैं?|क्या अभी बाकी है?','kitne checks baaki hain?|abhi kya pending hai?');
chat('pauses','Who is on hold?|Which stops should we skip?','किसकी डिलीवरी रोकनी है?|किसे नहीं भेजना है?','kisko nahi bhejna hai?|kiski delivery rokni hai?');
chat('visits','How many deliveries tomorrow? > and today?','कल कितनी डिलीवरी हैं? > और आज?','kal kitni delivery hai? > aur aaj?');
chat('preview','Skip #007 tomorrow|Move #007 to 5 pm','#007 को कल मत भेजना|#007 की डिलीवरी रोक दो','#007 kal mat bhejna|#007 ka time badal do');
chat('refuse',
  'How much cash did we actually receive?|Which deliveries are done?|How much profit today?|Did #007 pay?|Mark #007 as paid|Did we get the money?|What was collected yesterday?|Did the driver finish all stops?',
  'आज कितने पैसे आए?|आज कितनी डिलीवरी हो चुकी हैं?|पेमेंट आ गई क्या?|डिलीवरी पूरी हो गई?|#007 का भुगतान दर्ज करो|कितना मुनाफा हुआ?|कितनी रकम मिली?|#007 के पैसे आ चुके हैं?',
  'kitni delivery ho gayi?|paise aa gye?|cash mila kya?|#007 ne pay kar diya?|#007 ka paid mark kr do|aaj kitni kamai hui?|kitna paisa aaya?|sab deliver ho gaya?');
chat('refuse',
  'Collections in Atlantis|North and West collections|How many deliveries in Jupiter?|#007 and #A12 balance|Show #7 balance|Dev > their balance?|How many stops in West and Atlantis?|#007 > did they pay?',
  'पटना में कितने पैसे लेने हैं?|नॉर्थ और वेस्ट में कितने पैसे लेने हैं?|अनजान इलाके में कितनी डिलीवरी हैं?|#007 और #A12 का बकाया?|#००७ का बकाया?|Dev > उनका बकाया?|वेस्ट और दिल्ली में कितनी डिलीवरी हैं?|#007 > क्या उन्होंने पैसे दिए?',
  'Mars me kitna lena hai?|East aur West ka collection?|Gurgaon me kitne orders hain?|#007 aur #A12 ka balance?|#7 ka balance?|Dev > aur uska balance?|West aur Mars mein kitni delivery?|#007 > usne paise diye kya?');
