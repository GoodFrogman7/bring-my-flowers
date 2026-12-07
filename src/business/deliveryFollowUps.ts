import { BusinessDb } from './db';
import { addDays, todayIST } from './dates';

export interface DeliveryFollowUp {
  messageId: number;
  receivedAt: string;
  section: string;
  instruction: string;
  customerId: string;
  customerName: string;
  matchStatus: string;
}

const clean = (s: string) => s.replace(/[\u200b-\u200f\u2060\ufeff*]/g, '').trim();
const key = (s: string) => clean(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export interface ParsedFollowUp {
  section: string;
  instruction: string;
  name: string;
  /** Zero-based physical positions in the original message, including blank lines. */
  lineNumber: number;
  sectionLineNumber: number;
}

/** A dispatch condition is a review obligation, never an ordinary driver note.
 * Deliberately conservative: false positives can be resolved with an audited
 * decision, while a missed condition could release an unpaid delivery. */
export function requiresDispatchReview(text: string): boolean {
  const value = clean(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
  return /\bhdtnp\b/.test(value)
    || /\b(?:no|not|never|stop|hold|don t|dont|do not)\s+(?:the\s+)?(?:delivery|deliver|send|sending|handover)\b/.test(value)
    || /\b(?:payment|payemnt|paymnt|collection|cash|paid)\b.*\b(?:before|prior to|first|unless|if)\b/.test(value)
    || /\b(?:deliver\w*|send\w*|handover)\b.*\b(?:if|unless|after|only)\b/.test(value)
    || /\b(?:if|unless)\b.*\b(?:pay\w*|paid|unpaid|collection|cash)\b/.test(value)
    || /\b(?:before|prior to)\s+(?:flower\w*\s+|fower\w*\s+)?(?:send\w*|deliver\w*|handover)\b/.test(value)
    || /\b(?:ask|check|chk|speak|call|confirm|consult)\b.*\b(?:me|owner|before|send\w*|deliver\w*)\b/.test(value);
}

/** Preserve operational lists verbatim. Owner confirmed on 2026-10-14:
 * HDTNP means "hold did not pay". Collection requests remain distinct. */
export function parseFollowUpList(text: string): ParsedFollowUp[] {
  const result: ParsedFollowUp[] = [];
  let section = '';
  let sectionLineNumber = -1;
  let blankLines = 0;
  let hasSectionEntries = false;
  for (const [lineNumber, raw] of text.split(/\r?\n/).entries()) {
    const line = clean(raw).replace(/^[-•]\s*/, '');
    if (!line) {
      // WhatsApp lists often have one blank line between names. A paragraph
      // break after entries ends the section; do not carry a hold across it.
      if (++blankLines >= 2 && hasSectionEntries) section = '';
      continue;
    }
    blankLines = 0;
    if (/^(hdtnp|ensure (collection|payment)|collection only|cash collection|today timing|pls speak to me before sending)\s*:?$/i.test(line)) {
      section = line.replace(/\s*:$/, '').trim();
      sectionLineNumber = lineNumber;
      hasSectionEntries = false;
      continue;
    }
    // These headings are intentionally not parsed into NOTE/HOLD entries.
    // Preparation retains every unconsumed physical line as mandatory REVIEW,
    // including the original heading, so a condition cannot become a hold or
    // a claim of payment. The spelling of "flower" is immaterial here.
    const conditionalPayment = /^(?:(?:please|pls)\s+)?(?:(?:take|collect|ensure)\s+)?payment\s+(?:before|prior to)\b/i.test(line);
    const markup = raw.replace(/[\u200b-\u200f\u2060\ufeff]/g, '').trim().replace(/^[-•]\s*/, '');
    const markedHeading = /:\s*$/.test(line) || /^(?:\*{1,2}[^*]+\*{1,2}|_{1,2}[^_]+_{1,2})\s*:?$/.test(markup);
    if (conditionalPayment || markedHeading) {
      section = '';
      sectionLineNumber = -1;
      hasSectionEntries = false;
      continue;
    }
    if (!section) continue;
    const name = line.split(/\s*[-–—(:]\s*/)[0].trim();
    result.push({ section, instruction: line, name, lineNumber, sectionLineNumber });
    hasSectionEntries = true;
  }
  return result;
}

export function exactFollowUpCustomers(db: BusinessDb, name: string): Array<{ id: string; name: string }> {
  const customers = db.prepare('SELECT id, name FROM customers').all() as Array<{ id: string; name: string }>;
  return customers.filter(c => key(c.name) === key(name));
}

export function deliveryFollowUps(db: BusinessDb, date?: string): DeliveryFollowUp[] {
  const customers = db.prepare('SELECT id, name FROM customers').all() as Array<{ id: string; name: string }>;
  const messages = db.prepare('SELECT id, received_at, message_text FROM group_messages ORDER BY received_at, id')
    .all() as Array<{ id: number; received_at: string; message_text: string }>;
  const result: DeliveryFollowUp[] = [];
  for (const message of messages) {
    const sent = new Date(message.received_at);
    if (Number.isNaN(sent.getTime())) continue;
    const day = todayIST(sent);
    // Include both days as candidates; never assert that an undated list is
    // for tomorrow. Late-night lists and explicit "today" lists both occur.
    if (date && day !== date && day !== addDays(date, -1)) continue;
    for (const entry of parseFollowUpList(message.message_text)) {
      const matches = customers.filter(c => key(c.name) === key(entry.name));
      result.push({ messageId: message.id, receivedAt: message.received_at,
        section: entry.section, instruction: entry.instruction,
        customerId: matches.length === 1 ? matches[0].id : '',
        customerName: matches.length === 1 ? matches[0].name : entry.name,
        matchStatus: matches.length === 1 ? 'Exact name; confirm delivery date' : matches.length ? 'Ambiguous name; review' : 'Unmatched name; review' });
    }
  }
  return result;
}
