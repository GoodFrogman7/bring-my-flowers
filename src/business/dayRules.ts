import type {CaseKind} from './dispatchCheck';
import {priority} from './dayAgent';
import {say,Language} from './dayLanguage';

export type Notes = Partial<Record<CaseKind,string>>;
export type Playbook = {notes:Notes; approved:string};

export function validateRules(raw:unknown) {
  if (!raw || Array.isArray(raw) || typeof raw!=='object') throw Error('Expected review instructions.');
  const notes:Notes={};
  for (const [name,value] of Object.entries(raw)) {
    const kind=priority.find(k=>k===name);
    if(!kind || typeof value!=='string' || value.length>300 || /[\u0000-\u0008\u000b-\u001f]/.test(value))
      throw Error('Invalid review instruction.');
    if(value.trim()) notes[kind]=value.trim();
  }
  return notes;
}

export function asksForRules(question:string) {
  return /^(?:(?:show|list|what are|what is) )?(?:(?:my|our|the|shop|business|owner) )?(?:(?:payment|change|hold|skip|identity|review) )?(?:rules?|instructions|polic(?:ies|y)|नियम)[?.!]*$/i.test(question.trim());
}

export function describeRules(book:Playbook,lang:Language='en') {
  const items=priority.filter(k=>book.notes[k]).map(k=>k+': '+book.notes[k]);
  return items.length ? say(lang,'Owner instructions · saved ','मालिक के निर्देश · ','Owner ke rules · ')+book.approved.slice(0,10)+' (UTC)\n'+
    items.join('\n')+'\n'+say(lang,'Review guidance only. No actions taken.','सिर्फ़ समीक्षा के लिए। कोई बदलाव नहीं हुआ।','Sirf review ke liye. Kuch nahi badla.') :
    say(lang,'No review instructions saved yet. Add an owner-approved rule for each type of check.',
      'अभी कोई नियम नहीं जोड़ा है। पहले मालिक से पुष्टि करें।','Abhi koi rules save nahi hain. Pehle owner se confirm karein.');
}
