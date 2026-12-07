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

/** Preserve operational lists verbatim. Owner confirmed on 2026-10-14:
 * HDTNP means "hold did not pay". Collection requests remain distinct. */
export function parseFollowUpList(text: string): ParsedFollowUp[] {
  const result: ParsedFollowUp[] = [];
  let section = '';
  let sectionLineNumber = -1;
  for (const [lineNumber, raw] of text.split(/\r?\n/).entries()) {
    const line = clean(raw).replace(/^[-•]\s*/, '');
    if (!line) continue;
    if (/^(hdtnp|ensure (collection|payment)|today timing|pls speak to me before sending)\s*:?[\s]*$/i.test(line)) {
      section = line.replace(/:$/, '');
      sectionLineNumber = lineNumber;
      continue;
    }
    if (!section) continue;
    const name = line.split(/\s*[-–—(:]\s*/)[0].trim();
    result.push({ section, instruction: line, name, lineNumber, sectionLineNumber });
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
