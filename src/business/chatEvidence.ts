import { BusinessDb } from './db';
import { addDays, todayIST } from './dates';

/**
 * Links delivery-sheet mismatches to what staff said in the Updates group, so
 * each miss can be blamed on the right layer: the parser (message seen, not
 * understood), the review queue (understood, waiting on a human), the
 * transport (message never reached the bot), or the process (the instruction
 * never went through the group at all).
 */

export interface ChatMessage {
  date: string;           // IST, YYYY-MM-DD
  sender: string;
  text: string;
  /** Present only for messages the bot staged in group_messages. */
  staged?: {
    messageId: number;
    processed: boolean;
    classification: string | null;
    matchedCustomerId: string | null;
    matchedOrderId: string | null;
    actionTaken: string;
    escalated: boolean;
    resolved: boolean;
  };
}

export type EvidenceCode =
  | 'APPLIED_TO_CUSTOMER'   // bot acted on this customer, yet the sheet still disagrees: logic gap
  | 'APPLIED_ELSEWHERE'     // bot acted, but on a different customer: name matching gap
  | 'LOGGED_AS_NEW_ORDER'   // bot created a one-off order from it: check its delivery date
  | 'IN_REVIEW_QUEUE'       // escalated and still unresolved: human backlog
  | 'REVIEWED_NOT_APPLIED'  // escalated, marked resolved, but nothing changed the schedule
  | 'TREATED_AS_NOTE'       // classified as a note, so nothing was applied: parser gap
  | 'NOT_PROCESSED'         // staged but the nightly job has not run on it
  | 'NOT_STAGED'            // in the chat export but never reached the bot: transport gap
  | 'NO_CHAT';              // nothing about this customer in the window: info lives outside the group

export interface Evidence {
  code: EvidenceCode;
  messages: ChatMessage[];
}

const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'sir', 'madam', 'mam', 'maam', 'ji', 'shri', 'smt']);

function nameTokens(name: string): string[] {
  return name.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter(token => token.length >= 3 && !HONORIFICS.has(token));
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean));
}

export interface CustomerRef {
  id: string;
  name: string;
  phones: string[];
}

/**
 * Does the message refer to this customer? A full name (every token), a
 * first + last name pair, an explicit "#id" / "id 588", or a 10-digit phone.
 * Bare numbers are not enough: amounts and times look the same.
 */
export function mentionsCustomer(text: string, customer: CustomerRef): boolean {
  const lower = text.toLowerCase();
  const id = customer.id.toLowerCase();
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`(?:#|\\bid\\s*[:#-]?\\s*)${escapedId}\\b`, 'i').test(lower)) return true;
  if (/^[a-z]+-\d+$/i.test(id) && new RegExp(`\\b${escapedId}\\b`, 'i').test(lower)) return true;

  const digits = text.replace(/\D/g, ' ');
  for (const phone of customer.phones) {
    const last10 = phone.replace(/\D/g, '').slice(-10);
    if (last10.length === 10 && (digits.includes(last10) || text.replace(/[\s-]/g, '').includes(last10))) return true;
  }

  const tokens = nameTokens(customer.name);
  if (tokens.length === 0) return false;
  const present = words(text);
  if (tokens.every(token => present.has(token))) return tokens.length >= 2 || tokens[0].length >= 5;
  return tokens.length >= 2 && present.has(tokens[0]) && present.has(tokens[tokens.length - 1]);
}

const EXPORT_LINE = /^\[?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[ap]\.?\s?m\.?)?\]?\s*(?:-\s*)?([^:]+?):\s(.*)$/i;

/**
 * WhatsApp "Export chat" text, Android ("12/08/26, 9:41 pm - Name: text") or
 * iOS ("[12/08/26, 9:41:03 PM] Name: text"). Dates are day-first, as Indian
 * phones export them. Continuation lines belong to the previous message.
 */
export function parseWhatsAppExport(content: string): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const raw of content.replace(/‎| /g, ' ').split(/\r?\n/)) {
    const match = raw.match(EXPORT_LINE);
    if (match) {
      const [, day, month, yearRaw, , sender, text] = match;
      const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
      messages.push({
        date: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`,
        sender: sender.trim(),
        text: text.trim()
      });
    } else if (messages.length > 0 && raw.trim()) {
      messages[messages.length - 1].text += `\n${raw.trim()}`;
    }
  }
  return messages.filter(message => !/^<media omitted>$|^this message was deleted$/i.test(message.text));
}

/** Messages the bot staged, with what the nightly job decided about each. */
export function loadStagedMessages(db: BusinessDb): ChatMessage[] {
  const rows = db.prepare(`
    SELECT m.id, m.participant, m.message_text, m.received_at, m.processed_at,
           l.classification, l.matched_customer_id, l.matched_order_id, l.action_taken, l.escalated, l.resolved_at
    FROM group_messages m
    LEFT JOIN group_update_log l ON l.message_id = m.id
    ORDER BY m.id
  `).all() as Array<{
    id: number; participant: string; message_text: string; received_at: string; processed_at: string | null;
    classification: string | null; matched_customer_id: string | null; matched_order_id: string | null; action_taken: string | null;
    escalated: number | null; resolved_at: string | null;
  }>;
  return rows.map(row => ({
    date: todayIST(new Date(row.received_at)),
    sender: row.participant,
    text: row.message_text,
    staged: {
      messageId: row.id,
      processed: row.processed_at !== null,
      classification: row.classification,
      matchedCustomerId: row.matched_customer_id,
      matchedOrderId: row.matched_order_id,
      actionTaken: row.action_taken ?? '',
      escalated: row.escalated === 1,
      resolved: row.resolved_at !== null
    }
  }));
}

function normalizedText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Export messages the bot never staged (same IST day and text), plus every staged message. */
export function mergeChats(staged: ChatMessage[], exported: ChatMessage[]): ChatMessage[] {
  const seen = new Set(staged.map(message => `${message.date}|${normalizedText(message.text)}`));
  const unstaged = exported.filter(message => !seen.has(`${message.date}|${normalizedText(message.text)}`));
  return [...staged, ...unstaged];
}

/** Most specific explanation wins: an applied action outranks a pending review, which outranks silence. */
const PRECEDENCE: EvidenceCode[] = [
  'APPLIED_TO_CUSTOMER', 'LOGGED_AS_NEW_ORDER', 'IN_REVIEW_QUEUE', 'REVIEWED_NOT_APPLIED', 'APPLIED_ELSEWHERE',
  'TREATED_AS_NOTE', 'NOT_PROCESSED', 'NOT_STAGED'
];

function codeFor(message: ChatMessage, customerId: string): EvidenceCode {
  const staged = message.staged;
  if (!staged) return 'NOT_STAGED';
  if (!staged.processed || staged.classification === null) return 'NOT_PROCESSED';
  if (staged.escalated) return staged.resolved ? 'REVIEWED_NOT_APPLIED' : 'IN_REVIEW_QUEUE';
  if (staged.classification === 'NEW_ORDER' && staged.matchedOrderId) return 'LOGGED_AS_NEW_ORDER';
  if (staged.matchedCustomerId && staged.matchedCustomerId.toLowerCase() === customerId.toLowerCase()) {
    return 'APPLIED_TO_CUSTOMER';
  }
  if (staged.matchedCustomerId) return 'APPLIED_ELSEWHERE';
  return 'TREATED_AS_NOTE';
}

/**
 * What the chat says about one mismatched row. Instructions arrive before the
 * delivery, so the window is the `lookbackDays` up to and including `date`.
 */
export function evidenceFor(
  chats: ChatMessage[],
  customer: CustomerRef,
  date: string,
  lookbackDays = 10
): Evidence {
  const from = addDays(date, -lookbackDays);
  const messages = chats.filter(message =>
    message.date >= from && message.date <= date && mentionsCustomer(message.text, customer));
  if (messages.length === 0) return { code: 'NO_CHAT', messages };
  const codes = new Set(messages.map(message => codeFor(message, customer.id)));
  return { code: PRECEDENCE.find(code => codes.has(code)) ?? 'NO_CHAT', messages };
}

/** Row similarity for one date: 2·common / (team rows + bot rows), i.e. F1 over customer IDs. */
export function rowSimilarity(teamRows: number, botRows: number, common: number): number {
  return teamRows + botRows === 0 ? 1 : (2 * common) / (teamRows + botRows);
}
