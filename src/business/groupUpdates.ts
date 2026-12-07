import { BusinessDb } from './db';
import { Instruction, isNewOrder, parseTargetDate } from './instructions';
import { applyInstruction, currentSubscription, CustomerRecord, effectiveDate, upcomingDeliveries } from './actions';
import { addDays, todayIST } from './dates';
import { planNextCycle } from './renewal';
import { appendRemark } from './remarks';
import { generateOneOffOrderId } from '../utils/ids';
import { OllamaClient } from '../llm/ollama';
import logger from '../utils/logger';
import { parseFollowUpList } from './deliveryFollowUps';
import { assistedReviewEnabled, stageDeliveryProposals } from './preparation';

/**
 * Ingestion for the staff-only "Updates" WhatsApp group. Messages there are
 * third-person staff shorthand ("Hold Neeraj Rathore is payment not received"),
 * so this has its own parser rather than the first-person customer parser in
 * instructions.ts. Messages that resolve to a known customer reuse the
 * Instruction/applyInstruction pipeline. Shorthand never produces a payment or
 * cancellation action: those land as a plain note.
 *
 * Messages are staged on arrival (insertGroupMessage) and classified only by the
 * nightly job (processGroupMessages), so the output is a same-day summary.
 */

type GroupClassification = 'NEW_ORDER' | 'CUSTOMER_UPDATE' | 'NOTE' | 'UNCLEAR';

export interface EscalatedItem {
  text: string;
  reason: string;
}

export interface GroupProcessResult {
  processed: number;
  oneOffOrders: number;
  customerUpdates: number;
  notes: number;
  escalated: EscalatedItem[];
}

interface GroupMessageRow {
  id: number;
  received_at: string;
  message_text: string;
  external_message_id: string;
  reply_to_external_id: string;
}

const LLM_PROMPT = `Staff post short-hand updates in a flower-delivery ops WhatsApp group.
Extract only the existing customer's name when it is clearly present. Do not
infer or recommend any action. Reply ONLY with JSON:
{"name":"full name or null"}`;

export interface GroupMessageMetadata {
  externalMessageId?: string;
  replyToExternalId?: string;
}

/** Stage a message as it arrives. Nothing is parsed here. */
export function insertGroupMessage(
  db: BusinessDb,
  participant: string,
  text: string,
  receivedAt: string,
  metadata: GroupMessageMetadata = {}
): number {
  if (metadata.externalMessageId) {
    const existing = db.prepare('SELECT id FROM group_messages WHERE external_message_id=? LIMIT 1')
      .get(metadata.externalMessageId) as { id: number } | undefined;
    if (existing) return existing.id;
  }
  const result = db.prepare(`
    INSERT INTO group_messages
      (participant, message_text, received_at, external_message_id, reply_to_external_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    participant,
    text,
    receivedAt,
    metadata.externalMessageId ?? '',
    metadata.replyToExternalId ?? ''
  );
  return result.lastInsertRowid as number;
}

const LABELLED_PHONE = /(?:ph(?:one)?|mob(?:ile)?|number|contact)\.?\s*(?:no\.?)?\s*[-:]?\s*(?:\+?91[\t -]*)?([6-9](?:[\t -]*\d){9})\b/i;
const BARE_MOBILE = /(?:\+?91[\t -]*)?([6-9](?:[\t -]*\d){9})\b/;

function firstPhoneIn(lines: string[], pattern: RegExp): string | null {
  for (const line of lines) {
    const match = line.match(pattern);
    if (match) return match[1].replace(/\D/g, '');
  }
  return null;
}

/** Recipient mobile found in message text. WhatsApp mention IDs are excluded. */
export function extractPhone(text: string): string | null {
  const lines = text.replace(/@\d{10,}/g, '').split(/\r?\n/);
  // A labelled number on any line beats a bare number on an earlier line.
  return firstPhoneIn(lines, LABELLED_PHONE) ?? firstPhoneIn(lines, BARE_MOBILE);
}

const ORDER_NAME_PATTERNS = [
  /recipient'?s\s+name\s*[:\-]?\s*([^\n,]+)/i,
  /need\s+to\s+send\s+to\s*(?:\r?\n\s*)?([^\n,+]+)/i,
  /\bto\b\s*(?:\r?\n\s*)?([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){0,2})(?=\s*(?:,|\+|\r?\n|$))/i,
  /\bto\b\s+([A-Z][a-zA-Z.'-]+)\s+(?:heritage|office)\b/i
];

/** Best-effort recipient name from the formats staff use in Updates. */
function extractOrderName(text: string): string {
  for (const pattern of ORDER_NAME_PATTERNS) {
    const match = text.match(pattern);
    if (match) return match[1].trim();
  }
  return '';
}

function extractTimeSlot(text: string): string {
  if (/\b(immediately|asap|right away)\b/i.test(text)) return 'Immediately';
  const range = text.match(/\bbetween\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+(?:to|and|-)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i);
  if (range) return `${range[1].trim()} - ${range[2].trim()}`;
  const match = text.match(/\b(before|after|by|at)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i);
  if (match) return `${match[1][0].toUpperCase()}${match[1].slice(1).toLowerCase()} ${match[2].trim()}`;
  if (/\btomorrow\s+morning\b/i.test(text)) return 'Morning';
  return '';
}

const AMOUNT_PATTERNS = [
  /\bamount\s*[:\-]?\s*(?:rs\.?|₹)?\s*(\d{2,6})\b/i,
  /\b(?:paytm|gpay|google\s*pay|phonepe|upi)\s+(?:done|paid|sent)?\s*(?:rs\.?|₹)?\s*(\d{2,6})\b/i,
  /\b(?:bouquet|basket|arrangement)\s*(?:of|for)?\s*(?:rs\.?|₹)?\s*(\d{2,6})\s*\/?-\b/i
];

function extractAmount(text: string): number {
  for (const pattern of AMOUNT_PATTERNS) {
    const match = text.match(pattern);
    if (match) return Number(match[1]);
  }
  return 0;
}

type OneOffPaymentStatus = 'COMPLETED' | 'PENDING' | 'COMPLIMENTARY';

function extractPaymentStatus(text: string): OneOffPaymentStatus {
  if (/\b(?:do not ask for payment|complimentary|no payment)\b/i.test(text)) return 'COMPLIMENTARY';
  if (/\b(?:paytm|gpay|google\s*pay|phonepe|upi)\b[\s\S]{0,25}\b(?:done|paid|sent|transferred)\b/i.test(text) ||
      /\b(?:done|paid|sent|transferred)\b[\s\S]{0,25}\b(?:paytm|gpay|google\s*pay|phonepe|upi)\b/i.test(text)) {
    return 'COMPLETED';
  }
  return 'PENDING';
}

const ADDRESS_HINT = /\b(?:sector|sec[- ]?\d|road|estate|enclave|heights|tower|floor|office|gurugram|gurgaon|phase|palm|wellington|emaar|dlf|near)\b|(?:^|\s)[A-Z]?\d+[/-]\d+/i;

function extractAddress(text: string): string {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const labelledIndex = lines.findIndex(line => /^address\s*[:\-]/i.test(line));
  if (labelledIndex >= 0) {
    const first = lines[labelledIndex].replace(/^address\s*[:\-]\s*/i, '');
    return [first, ...lines.slice(labelledIndex + 1)]
      .filter(Boolean)
      .filter(line => !/^(?:message|today delivery|bouquet|amount|contact|ph(?:one)?|mob)/i.test(line))
      .slice(0, 3)
      .join(', ');
  }
  return lines
    .filter(line =>
      ADDRESS_HINT.test(line) &&
      !/\b(?:flower|lil(?:y|ies)|rose|carnation|daisy|bouquet|basket|amount|paytm|gpay)\b/i.test(line))
    .slice(0, 3)
    .join(', ');
}

function hasProductDetails(text: string): boolean {
  return /\b(?:bouquet|basket|arrangement|mala|flower|flowers|rose|roses|lil(?:y|ies)|carnation|daisy|rajni|rajnigandha|gypso|limonium|bop|lotus|oriental)\b/i.test(text) &&
    (/\b\d{1,3}\b/.test(text) || /\b(?:bouquet|basket|arrangement|mala)\b/i.test(text));
}

function looksLikeSubscriptionStart(text: string): boolean {
  return /\b(?:start|begin)\b[\s\S]{0,35}\b(?:subscription|plan|package|delight|bliss|joy|felicity|corporate)\b/i.test(text);
}

function looksLikeOneOffOrder(text: string): boolean {
  return isNewOrder(text.toLowerCase()) ||
    (/\b(?:send|deliver)\b/i.test(text) && hasProductDetails(text)) ||
    (/\bfrom\b[\s\S]{0,80}\bto\b/i.test(text) && hasProductDetails(text));
}

export interface ParsedOneOffOrder {
  customerName: string;
  phone: string;
  address: string;
  zone: string;
  date: string;
  timeSlot: string;
  amount: number;
  description: string;
  paymentStatus: OneOffPaymentStatus;
  missing: string[];
}

/** Parse and validate a one-off order without mutating the database. */
export function parseOneOffOrder(text: string, today: string): ParsedOneOffOrder {
  const customerName = extractOrderName(text);
  const phone = extractPhone(text) ?? '';
  const address = extractAddress(text);
  const date = parseTargetDate(text.toLowerCase(), today) ?? '';
  const missing: string[] = [];
  if (!customerName) missing.push('recipient name');
  if (!phone) missing.push('recipient phone');
  if (!address || address.length < 12 || !/\d/.test(address)) missing.push('delivery address');
  if (!date) missing.push('delivery date');
  if (!hasProductDetails(text)) missing.push('product details');
  return {
    customerName,
    phone,
    address,
    zone: '',
    date,
    timeSlot: extractTimeSlot(text),
    amount: extractAmount(text),
    description: text.trim(),
    paymentStatus: extractPaymentStatus(text),
    missing
  };
}

type GroupInstruction = Extract<Instruction, { type: 'HOLD_INDEFINITE' | 'SKIP' | 'RESUME' | 'RENEW' }>;

const VERB_ACTIONS: Record<string, GroupInstruction> = {
  hold: { type: 'HOLD_INDEFINITE' },
  skip: { type: 'SKIP', weeks: 1 },
  resume: { type: 'RESUME' }
};

/**
 * "Hold Neeraj Rathore is payment not received" → verb 'hold', name 'Neeraj
 * Rathore', rest. The verb is case-insensitive but the name must stay
 * case-sensitive: an `i` flag would let `[A-Z]` swallow the lowercase rest of
 * the sentence.
 */
export function matchVerbFirst(text: string): { verb: string; name: string; rest: string } | null {
  const verbMatch = text.match(/^(hold|skip|resume|restrict)\b\s+(.*)$/i);
  if (!verbMatch) return null;
  const nameMatch = verbMatch[2].match(/^((?:[A-Z][\w.]*\s*){1,4})(.*)$/);
  if (!nameMatch) return null;
  return { verb: verbMatch[1].toLowerCase(), name: nameMatch[1].trim(), rest: nameMatch[2].trim() };
}

/** "Hardik Shah- pls ensure collection..." → name 'Hardik Shah', rest 'pls ensure collection...'. */
function matchNameFirst(text: string): { name: string; rest: string } | null {
  const match = text.match(/^((?:[A-Z][\w.]+\s+){0,3}[A-Z][\w.]+)\s*[-–,]\s*(.+)$/s);
  if (!match) return null;
  return { name: match[1].trim(), rest: match[2].trim() };
}

export function findCustomersByName(db: BusinessDb, name: string): CustomerRecord[] {
  return db.prepare(`
    SELECT id, name, phones, address, zone FROM customers WHERE name LIKE ? LIMIT 5
  `).all(`%${name}%`) as CustomerRecord[];
}

interface ClassifyOutcome {
  classification: GroupClassification;
  matchedCustomerId: string | null;
  matchedOrderId: string | null;
  actionTaken: string;
  escalated: boolean;
  escalationReason?: string;
}

type ProposedMutation =
  | { kind: 'NONE' }
  | { kind: 'CREATE_ORDER'; id: string; order: ParsedOneOffOrder }
  | { kind: 'APPLY_INSTRUCTION'; customer: CustomerRecord; instruction: GroupInstruction }
  | { kind: 'APPEND_NOTE'; customer: CustomerRecord; note: string };

/** What processing a message would do. Decided first, written only by applyProposal. */
interface ClassifyProposal extends Omit<ClassifyOutcome, 'actionTaken'> {
  mutation: ProposedMutation;
}

function proposeInstruction(customer: CustomerRecord, instruction: GroupInstruction): ClassifyProposal {
  return {
    classification: 'CUSTOMER_UPDATE',
    matchedCustomerId: customer.id,
    matchedOrderId: null,
    escalated: false,
    mutation: { kind: 'APPLY_INSTRUCTION', customer, instruction }
  };
}

function proposeCustomerUpdate(customer: CustomerRecord, verb: string | null, rest: string): ClassifyProposal {
  const instruction = verb ? VERB_ACTIONS[verb] : undefined;
  if (instruction) return proposeInstruction(customer, instruction);
  const note = rest || 'Group update (no further detail)';
  return {
    classification: 'NOTE',
    matchedCustomerId: customer.id,
    matchedOrderId: null,
    escalated: false,
    mutation: { kind: 'APPEND_NOTE', customer, note: note.slice(0, 150) }
  };
}

function unclear(reason: string): ClassifyProposal {
  return {
    classification: 'UNCLEAR',
    matchedCustomerId: null,
    matchedOrderId: null,
    escalated: true,
    escalationReason: reason,
    mutation: { kind: 'NONE' }
  };
}

function uniqueCustomerProposal(
  db: BusinessDb,
  name: string,
  build: (customer: CustomerRecord) => ClassifyProposal
): ClassifyProposal {
  const candidates = findCustomersByName(db, name);
  if (candidates.length !== 1) {
    return unclear(candidates.length === 0
      ? `No customer matching "${name}"`
      : `${candidates.length} customers matching "${name}" — ambiguous`);
  }
  return build(candidates[0]);
}

/** The legacy verb actions cannot represent date ranges or deferred starts.
 * Recognize those constraints before a name match can discard the remainder.
 * This is a review guard, not a date parser: never infer a year or an end date. */
function hasScheduleDateQualifier(text: string, verb: string): boolean {
  const details = verb === 'hold'
    ? text.replace(/\b(?:till|until)\s+(?:further notice|further update|i (?:say|tell you))\b/gi, '')
    : text;
  return /\b(?:till|until|through|from|starting|between|before|after|by|on|upto|up to)\b/i.test(details)
    || /\b(?:today|tomorrow|tonight|yesterday|aaj|kal|parso|later|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|weekend)\b/i.test(details)
    || /\b(?:this|next|coming|following|last)\s+(?:week|month|year|delivery)\b/i.test(details)
    || /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an|ek)\s*[- ]?\s*(?:days?|weeks?|months?|years?|din|hafta|hafte)\b/i.test(details)
    || /\b(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?)\b/.test(details)
    || /\b(?:\d{1,2}(?:st|nd|rd|th)?\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})\b/i.test(details);
}

async function classifyMessage(
  db: BusinessDb,
  text: string,
  today: string,
  ollama?: OllamaClient
): Promise<ClassifyProposal> {
  if (parseFollowUpList(text).length) {
    return unclear('Staff follow-up list requires human review. HDTNP means hold did not pay; confirm each customer and effective date in Prepare sheet before applying a hold.');
  }
  const skip = text.trim().match(/^skip\s+(one|two|three|four|[1-9])\s+weeks?\s+for\s+([\p{L} .'’-]+)$/iu);
  const scheduleVerb = text.trim().match(/^(hold|skip|resume)\b/i)?.[1].toLowerCase();
  // The exact supported skip form represents its duration. Any extra temporal
  // qualifier, including one accidentally swallowed as part of the name, does not.
  if (scheduleVerb && hasScheduleDateQualifier(skip ? skip[2] : text, scheduleVerb)) {
    return unclear(`Dated or finite ${scheduleVerb} requires manual confirmation of the start, end, effective date and duration; no schedule change is proposed. Message business date: ${today}. Preserve and review the full original instruction`);
  }
  if (skip) {
    const weeks = ({ one: 1, two: 2, three: 3, four: 4 } as Record<string, number>)[skip[1].toLowerCase()] ?? Number(skip[1]);
    return uniqueCustomerProposal(db, skip[2].trim(), customer => proposeInstruction(customer, { type: 'SKIP', weeks }));
  }
  if (looksLikeSubscriptionStart(text)) {
    return unclear('Subscription start/change requires manual confirmation');
  }

  if (looksLikeOneOffOrder(text)) {
    const order = parseOneOffOrder(text, today);
    if (order.missing.length > 0) {
      return unclear(`Incomplete order — missing ${order.missing.join(', ')}`);
    }
    const id = generateOneOffOrderId();
    return {
      classification: 'NEW_ORDER',
      matchedCustomerId: null,
      matchedOrderId: id,
      escalated: false,
      mutation: { kind: 'CREATE_ORDER', id, order }
    };
  }

  const actionTokens = [
    /\b(?:hold|skip|resume)\b/i.test(text),
    /\brenew\b/i.test(text),
    /\b(?:restrict|no\s+\w+)\b/i.test(text)
  ].filter(Boolean).length;
  if (actionTokens > 1) {
    return unclear('Combined instructions require manual confirmation');
  }

  const renewMatch = text.match(/^renew\s+((?:[A-Z][\w.]*\s*){1,4})$/i);
  if (renewMatch) {
    return uniqueCustomerProposal(db, renewMatch[1].trim(), customer =>
      proposeInstruction(customer, { type: 'RENEW' }));
  }

  const verbMatch = matchVerbFirst(text);
  const nameMatch = verbMatch ? null : matchNameFirst(text);
  const name = verbMatch?.name || nameMatch?.name || '';
  const verb = verbMatch?.verb ?? null;
  const rest = verbMatch?.rest ?? nameMatch?.rest ?? '';

  if (!name && ollama) {
    // The LLM may only suggest a name for a human to review; it never resolves a customer.
    try {
      const response = await ollama.generate(`Message: "${text}"\n\nExtract and return JSON only:`, LLM_PROMPT, { json: true });
      const parsed = JSON.parse(response.match(/\{[\s\S]*\}/)?.[0] ?? '{}') as { name?: string };
      if (parsed.name) {
        const candidates = findCustomersByName(db, parsed.name);
        const suffix = candidates.length === 1 ? ` (possible customer #${candidates[0].id})` : '';
        return unclear(`LLM-suggested name requires manual review${suffix}`);
      }
    } catch (error) {
      logger.warn({ error, text }, 'Group-update LLM classification failed');
    }
  }

  if (!name) {
    return unclear('No deterministic customer, complete order, or recognizable action found');
  }

  return uniqueCustomerProposal(db, name, customer => proposeCustomerUpdate(customer, verb, rest));
}

function previewInstruction(db: BusinessDb, customer: CustomerRecord, instruction: GroupInstruction, today: string): string {
  const label = `${customer.name} (#${customer.id})`;
  if (instruction.type === 'RENEW') {
    const plan = planNextCycle(db, customer.id, today);
    if (!plan.ok) return `This would record a renewal request for ${label} for staff follow-up. ${plan.message}`;
    const { subscription, dates } = plan;
    return `This would renew ${label} for ${dates.length} deliveries starting ${dates[0]}. The subscription would become active with ₹${subscription.pack_amount.toLocaleString('en-IN')} pending.`;
  }
  const subscription = currentSubscription(db, customer.id);
  if (!subscription) return `${label} has no active or held subscription to update.`;
  switch (instruction.type) {
    case 'HOLD_INDEFINITE':
      return `This would put the subscription for ${label} on hold indefinitely, until staff resume deliveries.`;
    case 'RESUME':
      return `This would resume the subscription for ${label} and reschedule any past-due planned deliveries.`;
    case 'SKIP': {
      const upcoming = upcomingDeliveries(db, subscription.id, today);
      if (!upcoming.length) return `${label} has no upcoming planned deliveries to shift.`;
      const first = effectiveDate(upcoming[0]);
      const shifted = addDays(first, 7 * instruction.weeks);
      const weeks = instruction.weeks === 1 ? '1 week' : `${instruction.weeks} weeks`;
      return `This would shift ${upcoming.length} upcoming ${upcoming.length === 1 ? 'delivery' : 'deliveries'} for ${label} by ${weeks}. The next delivery would move from ${first} to ${shifted}.`;
    }
  }
}

/** Use the same proposal as standalone staff intake. Only the Overview intake can stage the draft. */
export async function previewGroupUpdate(db: BusinessDb, text: string, today: string): Promise<{
  answer: string; mode: string; draft?: string;
}> {
  if (!text.trim()) return { answer: 'Enter the staff update you want to preview.', mode: 'preview' };
  const proposal = await classifyMessage(db, text.trim(), today);
  const mutation = proposal.mutation;
  let answer: string;
  switch (mutation.kind) {
    case 'NONE':
      answer = `This update would go to Review. ${proposal.escalationReason}.`;
      break;
    case 'APPLY_INSTRUCTION':
      answer = previewInstruction(db, mutation.customer, mutation.instruction, today);
      break;
    case 'APPEND_NOTE': {
      const { customer, note } = mutation;
      answer = `This would save “${note}” as a remark for ${customer.name} (#${customer.id}).`;
      if (/\b(paid|payment|cash|upi|paytm|gpay|transferred)\b/i.test(note)) {
        answer += ' A staff member must verify the payment separately to update the balance.';
      }
      break;
    }
    case 'CREATE_ORDER': {
      const { order } = mutation;
      const when = [order.date, order.timeSlot].filter(Boolean).join(', ');
      answer = `This would create a one-time order for ${order.customerName} on ${when}.\n${order.address}\nPhone ${order.phone}\nThe order would record ₹${order.amount.toLocaleString('en-IN')} with payment marked ${order.paymentStatus.toLowerCase()}.`;
      if (order.paymentStatus === 'COMPLETED') answer += ' Check the payment receipt before applying this status.';
      break;
    }
  }
  return { answer, mode: 'preview', draft: text };
}

function applyProposal(db: BusinessDb, proposal: ClassifyProposal, today: string): ClassifyOutcome {
  let actionTaken = '';
  switch (proposal.mutation.kind) {
    case 'CREATE_ORDER': {
      const { id, order } = proposal.mutation;
      db.prepare(`
        INSERT INTO one_time_orders
          (id, customer_name, phone, address, zone, date, delivery_date, time_slot, amount, description, payment_status, remarks)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')
      `).run(
        id, order.customerName, order.phone, order.address, order.zone, today, order.date,
        order.timeSlot, order.amount, order.description, order.paymentStatus
      );
      actionTaken = `One-off order ${id} created for ${order.date}`;
      break;
    }
    case 'APPLY_INSTRUCTION': {
      const { customer, instruction } = proposal.mutation;
      const result = applyInstruction(db, customer, instruction, today);
      actionTaken = `${instruction.type} applied — ${result.reply}`;
      break;
    }
    case 'APPEND_NOTE': {
      const { customer, note } = proposal.mutation;
      appendRemark(db, customer.id, `Group note: ${note}`, today);
      actionTaken = `Note appended: ${note}`;
      break;
    }
    case 'NONE':
      break;
  }
  return { ...proposal, actionTaken };
}

interface WorkItem {
  /** One thread of messages, in id order. The last one is the primary. */
  rows: GroupMessageRow[];
  text: string;
  forceReviewReason?: string;
}

/**
 * Groups pending messages into work items. A reply chain is classified as one
 * message, quoting the thread it belongs to.
 */
function buildWorkItems(pending: GroupMessageRow[]): WorkItem[] {
  const byExternalId = new Map(
    pending.filter(row => row.external_message_id).map(row => [row.external_message_id, row])
  );
  const children = new Map<string, GroupMessageRow[]>();
  for (const row of pending) {
    const parent = row.reply_to_external_id;
    if (!parent || !byExternalId.has(parent)) continue;
    const replies = children.get(parent) ?? [];
    replies.push(row);
    children.set(parent, replies);
  }

  const visited = new Set<number>();
  const collectThread = (row: GroupMessageRow, thread: GroupMessageRow[]): void => {
    if (visited.has(row.id)) return;
    visited.add(row.id);
    thread.push(row);
    for (const child of children.get(row.external_message_id) ?? []) collectThread(child, thread);
  };

  const items: WorkItem[] = [];
  // Roots are messages that do not reply to a pending message. A reply to an
  // already-processed message is also a root, but it always goes to a human.
  for (const row of pending) {
    if (row.reply_to_external_id && byExternalId.has(row.reply_to_external_id)) continue;
    const thread: GroupMessageRow[] = [];
    collectThread(row, thread);
    thread.sort((a, b) => a.id - b.id);
    items.push({
      rows: thread,
      text: thread.map(part => part.message_text).join('\n'),
      forceReviewReason: row.reply_to_external_id
        ? 'Reply references an already-processed message — manual confirmation required'
        : undefined
    });
  }
  // A reply cycle (A replies to B, B replies to A) never reaches a root. Process each row alone.
  for (const row of pending) {
    if (!visited.has(row.id)) items.push({ rows: [row], text: row.message_text });
  }
  return items;
}

const TRANSACTION_FAILED_OUTCOME: ClassifyOutcome = {
  classification: 'UNCLEAR',
  matchedCustomerId: null,
  matchedOrderId: null,
  actionTaken: '',
  escalated: true,
  escalationReason: 'Transaction failed — no changes applied'
};

/** Process every unprocessed group message: classify, apply, audit, mark done. */
export async function processGroupMessages(db: BusinessDb, today: string, ollama?: OllamaClient): Promise<GroupProcessResult> {
  if (assistedReviewEnabled(db)) {
    const processed = stageDeliveryProposals(db, today);
    return { processed, oneOffOrders: 0, customerUpdates: 0, notes: 0,
      escalated: processed ? [{ text: `${processed} messages staged`, reason: 'Confirm individual changes in Prepare sheet' }] : [] };
  }
  const pending = db.prepare(`
    SELECT id, message_text, received_at, external_message_id, reply_to_external_id
    FROM group_messages WHERE processed_at IS NULL ORDER BY received_at,id
  `).all() as GroupMessageRow[];

  const insertLog = db.prepare(`
    INSERT INTO group_update_log
      (message_id, classification, matched_customer_id, matched_order_id, action_taken, escalated, escalation_reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const markProcessed = db.prepare(`UPDATE group_messages SET processed_at = ? WHERE id = ?`);
  /** One audit row per message, each marked processed. Runs inside the caller's transaction. */
  const audit = (rows: GroupMessageRow[], outcomeFor: (row: GroupMessageRow) => ClassifyOutcome): void => {
    for (const row of rows) {
      const outcome = outcomeFor(row);
      insertLog.run(
        row.id, outcome.classification, outcome.matchedCustomerId, outcome.matchedOrderId,
        outcome.actionTaken, outcome.escalated ? 1 : 0, outcome.escalationReason ?? '', today
      );
      markProcessed.run(today, row.id);
    }
  };

  const result: GroupProcessResult = { processed: 0, oneOffOrders: 0, customerUpdates: 0, notes: 0, escalated: [] };

  for (const item of buildWorkItems(pending)) {
    const primary = item.rows[item.rows.length - 1];
    const dates = item.rows.map(row => {
      const sent = new Date(row.received_at);
      return Number.isNaN(sent.getTime()) ? today : todayIST(sent);
    });
    const messageDate = dates[0];
    if (new Set(dates).size > 1) item.forceReviewReason = 'Quoted thread spans business dates — confirm which date each instruction refers to';
    let proposal: ClassifyProposal;
    try {
      proposal = item.forceReviewReason
        ? unclear(item.forceReviewReason)
        : await classifyMessage(db, item.text, messageDate, ollama);
    } catch (error) {
      logger.error({ error, messageId: primary.id }, 'Group-update classification failed');
      proposal = unclear('Classification error — see logs');
    }

    let outcome: ClassifyOutcome;
    try {
      outcome = db.transaction(() => {
        const applied = applyProposal(db, proposal, messageDate);
        audit(item.rows, row => row.id === primary.id
          ? applied
          : { ...applied, actionTaken: `Merged into quoted thread ending at message ${primary.id}` });
        return applied;
      })();
    } catch (error) {
      logger.error({ error, messageId: primary.id }, 'Group-update transaction failed');
      outcome = TRANSACTION_FAILED_OUTCOME;
      db.transaction(() => audit(item.rows, () => TRANSACTION_FAILED_OUTCOME))();
    }

    result.processed += item.rows.length;
    if (outcome.classification === 'NEW_ORDER') result.oneOffOrders++;
    if (outcome.classification === 'CUSTOMER_UPDATE') result.customerUpdates++;
    if (outcome.classification === 'NOTE') result.notes++;
    if (outcome.escalated) {
      result.escalated.push({ text: item.text.slice(0, 200), reason: outcome.escalationReason || 'Unclear' });
    }
  }

  return result;
}

const MAX_LISTED_ESCALATIONS = 15;

/** Plain-text summary posted back to the group so staff can cross-check against the Master sheet. */
export function formatGroupSummary(result: GroupProcessResult, date: string): string {
  if (result.processed === 0) return `🌸 Updates check for ${date}: no new messages to process.`;
  const lines = [
    `🌸 Updates processed for ${date}: ${result.processed} message(s)`,
    `🆕 ${result.oneOffOrders} new order(s), 🔁 ${result.customerUpdates} subscription update(s), 📝 ${result.notes} note(s)`
  ];
  if (result.escalated.length > 0) {
    lines.push(`⚠️ ${result.escalated.length} need manual review:`);
    for (const item of result.escalated.slice(0, MAX_LISTED_ESCALATIONS)) {
      lines.push(`• "${item.text}" — ${item.reason}`);
    }
    if (result.escalated.length > MAX_LISTED_ESCALATIONS) {
      lines.push(`…and ${result.escalated.length - MAX_LISTED_ESCALATIONS} more`);
    }
  }
  return lines.join('\n');
}
