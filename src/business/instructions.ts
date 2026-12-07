import { parseDayOfWeek } from '../utils/recurrence';
import { addDays, nextWeekdayAfter } from './dates';

/**
 * Deterministic parser for the fixed customer-instruction types. Money- and
 * schedule-moving messages must parse here: the LLM only classifies what these
 * patterns miss, and anything still unclear escalates to a human.
 *
 * Patterns include the Hinglish tokens customers actually write.
 */

export type Instruction =
  | { type: 'SKIP'; weeks: number }              // this week = 1
  | { type: 'SKIP_TODAY' }                       // only the next delivery
  | { type: 'HOLD_INDEFINITE' }
  | { type: 'RESUME' }
  | { type: 'DAY_CHANGE'; day: number }          // 0=Sunday…6=Saturday
  | { type: 'RESCHEDULE_NEXT'; date: string }
  | { type: 'PAYMENT_CLAIM'; mode: string }
  | { type: 'RESTRICTION'; flower: string }
  | { type: 'ADDRESS_CHANGE'; address: string }
  | { type: 'STATUS' }
  | { type: 'CANCEL_SUBSCRIPTION' }
  | { type: 'RENEW' }
  | { type: 'NEW_ORDER'; text: string };         // never auto-applied; escalated to a human

const WORD_NUMBERS: Record<string, number> = { one: 1, a: 1, two: 2, three: 3, four: 4 };

/** Phrases the restriction patterns must never read as a flower name. */
const NOT_A_FLOWER = /\b(delivery|deliver|need|thanks|thank you|problem|issue|worries|today|tomorrow|aaj|kal|this week|next week|it|anything|now|more)\b/;

/** Flower names. Next to a quantity they signal an order, not a reschedule. */
const FLOWER_WORDS = /\b(rose|roses|lily|lilies|lill?ies|carnation|gerbera|rajni|rajnigandha|tuberose|orchid|sunflower|daisy|daisies|glad|gladioli|eustoma|bop|anthurium|heliconia|guldawari|alstroemeria|tulip|flower|flowers|phool)\b/;

/**
 * New order request. Any one signal is enough: a bouquet in any customer
 * spelling, "I want to send/deliver/order…", "place an order", or a quantity
 * next to a flower word in a send/deliver context.
 */
export function isNewOrder(text: string): boolean {
  if (/\bbo?u?qu?u?et?s?\b|\bbuke\b|\bguldasta\b/.test(text)) return true;
  if (/\b(i|we)\s+(want|would like|need)\s+to\s+(send|deliver|order|gift)\b/.test(text)) return true;
  if (/\b(place|placing)\s+(an?\s+)?order\b|\bnew order\b|\border\s+for\b/.test(text)) return true;
  if (FLOWER_WORDS.test(text) && /\b\d{1,3}\b/.test(text) && /\b(send|deliver|want|need|order|bhej|chahiye)\b/.test(text)) return true;
  return false;
}

function parseWeeks(text: string): number | null {
  const match = text.match(/(\d+|one|two|three|four|a)\s+weeks?/);
  if (match) {
    const n = WORD_NUMBERS[match[1]] ?? parseInt(match[1], 10);
    return n > 0 ? n : null;
  }
  if (/\b(this|next|ek)\s+(week|hafta|hafte)\b/.test(text)) return 1;
  return null;
}

/** Review guard shared by legacy intake and assisted decisions. It recognizes
 * constraints the simple actions cannot represent; it never resolves dates. */
export function hasScheduleDateQualifier(text: string, verb: string): boolean {
  const details = verb === 'hold'
    ? text.replace(/\b(?:till|until)\s+(?:further notice|further update|i (?:say|tell you))\b/gi, '')
    : text;
  return /\b(?:till|until|through|from|starting|between|before|after|by|on|upto|up to)(?=\b|\d)/i.test(details)
    || /\b(?:today|tomorrow|tonight|yesterday|aaj|kal|parso|later|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|weekend)\b/i.test(details)
    || /\b(?:this|next|coming|following|last)\s+(?:week|month|year|delivery)\b/i.test(details)
    || /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an|ek)\s*[- ]?\s*(?:days?|weeks?|months?|years?|din|hafta|hafte)\b/i.test(details)
    || /\b(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?)\b/.test(details)
    || /\b(?:\d{1,2}(?:st|nd|rd|th)?\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})\b/i.test(details);
}

/** Natural delivery date → YYYY-MM-DD relative to `today`; null if none. */
export function parseTargetDate(text: string, today: string): string | null {
  if (/\b(today|aaj|immediately|asap|right away)\b/.test(text)) return today;
  if (/\b(tomorrow|kal)\b/.test(text)) return addDays(today, 1);
  const weekday = parseDayOfWeek(text);
  if (weekday !== null) return nextWeekdayAfter(today, weekday);
  const dayOfMonth = text.match(/\bon\s+(?:the\s+)?([1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b/);
  if (dayOfMonth) {
    const target = parseInt(dayOfMonth[1], 10);
    // 62 days always reaches the next occurrence of any day-of-month.
    let candidate = today;
    for (let i = 0; i < 62; i++) {
      candidate = addDays(candidate, 1);
      if (Number(candidate.split('-')[2]) === target) return candidate;
    }
  }
  return null;
}

export function parseInstruction(message: string, today: string): Instruction | null {
  // Order matters: most specific and highest-stakes first.
  const text = message.toLowerCase().trim();

  // Must run before the generic stop/band skip patterns.
  if (/\b(cancel|stop|band|close|discontinue)\b.*\b(subscription|service|permanently|pack)\b/.test(text) ||
      /\bcancel my subscription\b/.test(text) ||
      /\bsubscription\s+(band|cancel|bandh)\b/.test(text)) {
    return { type: 'CANCEL_SUBSCRIPTION' };
  }

  if (/\b(renew|renewal|next cycle|continue (with )?(the )?next)\b/.test(text)) {
    return { type: 'RENEW' };
  }

  // Must outrank skip/reschedule: "i want to deliver a bouqet to ananya, 15 lillies,
  // tomorrow 6pm" is new business for a third party, not a reschedule of the
  // sender's own subscription.
  if (isNewOrder(text)) {
    return { type: 'NEW_ORDER', text: message.trim() };
  }

  const payment = text.match(/\b(paytm|gpay|google\s*pay|phonepe|upi|net\s*banking|bank transfer|cash)\b/);
  if (payment && /\b(paid|payment|sent|done|transferred|kar (diya|di)|bhej (diya|di)|de (diya|di))\b/.test(text)) {
    return { type: 'PAYMENT_CLAIM', mode: payment[1].replace(/\s+/g, ' ') };
  }
  if (/\bpayment\s+(done|made|sent|complete)|paisa\s+(bhej|de)\s*(diya|di)|\bpaid\b/.test(text)) {
    return { type: 'PAYMENT_CLAIM', mode: 'online' };
  }

  // Before skip: "resume, don't send today" must resume, not hold.
  if (/\b(resume|restart|start (again|from)|chalu|shuru)\b/.test(text)) {
    return { type: 'RESUME' };
  }

  // Combined messages are rare and address phrasing is distinctive, so this runs before skip.
  const address = text.match(/\b(?:new address|address (?:change[d]?|update)[:\s-]*|shifted to|moved to)\s*(.+)/);
  if (address && address[1].trim().length > 5) {
    return { type: 'ADDRESS_CHANGE', address: message.slice(message.toLowerCase().indexOf(address[1])).trim() };
  }

  // Must outrank the skip family: "don't send sunflowers" is a restriction, "don't send today" is a skip.
  const restriction = text.match(/\bno (?:more )?([a-z][a-z ]{2,25}?)(?:\s+please|\s+from now|\s+onwards)?$/) ||
    text.match(/\bdon'?t (?:send|want)\s+([a-z][a-z ]{2,25}?)(?:\s+please)?$/) ||
    text.match(/^([a-z][a-z ]{2,25}?)\s+(?:nahi|mat)\s*(?:bhejna|bhejo|chahiye)?$/);
  if (restriction) {
    const flower = restriction[1].trim();
    if (!NOT_A_FLOWER.test(flower)) {
      return { type: 'RESTRICTION', flower };
    }
  }

  const skipIntent = /\b(hold|skip|no delivery|don'?t (send|deliver)|do not (send|deliver)|mat (bhejna|bhejo)|nahi? (chahiye|bhejna)|rok (do|dena))\b/.test(text);
  if (skipIntent) {
    if (/\b(till further notice|until further|next update|jab tak|indefinite|till i (say|tell))\b/.test(text)) {
      return { type: 'HOLD_INDEFINITE' };
    }
    const weeks = parseWeeks(text);
    if (weeks !== null) return { type: 'SKIP', weeks };
    // A bare hold or skip only touches the next delivery: the least destructive reading.
    return { type: 'SKIP_TODAY' };
  }

  if (/\b(change|shift|make it|instead|switch|badal)\b/.test(text) || /\bko\s+(bhej|kar)\b/.test(text)) {
    const day = parseDayOfWeek(text);
    if (day !== null && /\b(day|deliver|delivery|se|ko|every)\b/.test(text)) {
      return { type: 'DAY_CHANGE', day };
    }
  }

  if (/\b(send|deliver|bhej)\b/.test(text)) {
    const target = parseTargetDate(text, today);
    if (target) return { type: 'RESCHEDULE_NEXT', date: target };
  }

  if (/\b(when|kab|kitna|status|balance|next delivery|kaunsi delivery|how many)\b/.test(text) ||
      text.endsWith('?')) {
    return { type: 'STATUS' };
  }

  return null;
}
