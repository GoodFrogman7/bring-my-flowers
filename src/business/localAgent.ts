import { LocalOllama, LocalOllamaError } from '../llm/localOllama';
import { addDays, weekdayOf } from './dates';
import { previewGroupUpdate } from './groupUpdates';
import { runLocalTool, validateLocalToolCall } from './localToolResults';
import { MAX_HISTORY_CHARS, MAX_HISTORY_QUESTIONS, MAX_QUESTION_CHARS } from './ownerChatLimits';
import { qaToolDefinitions, QaToolContext } from './qaTools';
import {ownerConversation} from './ownerConversation';

export interface OwnerAnswer {
  answer: string;
  mode: string;
  sources?: string[];
  draft?: string;
  warnings?: string[];
  dataAsOf?: string;
}

interface Lookup {
  name: string;
  input: Record<string, unknown>;
}
type Plan = { action: 'lookup'; calls: Lookup[] } | { action: 'preview' | 'unsupported' | 'clarify'; reason?: string };

function isBusinessTermQuestion(question: string): boolean {
  // Match a whole definition question, never a customer list or a second request.
  const text = question.trim().replace(/[ \t]+/g, ' ').replace(/^(?:please|pls|plz) /i, '');
  return /^(?:what does HDTNP (?:mean|stand for)|what is HDTNP|(?:define|explain) HDTNP|(?:meaning|definition|full form) of HDTNP|HDTNP(?: (?:meaning|definition|full form|ka matlab(?: kya hai)?))?)[?!.]*$/i.test(text);
}

/** Owner-confirmed terminology comes from the editable handbook, even offline. */
export function answerBusinessTermQuestion(context: QaToolContext, question: string): OwnerAnswer | null {
  if (!isBusinessTermQuestion(question)) return null;
  const result = runLocalTool(context, 'get_shop_policy', { topic: 'holds' });
  return { mode: 'local-tools', answer: result.answer, sources: [result.source] };
}

/** Explicit staff commands always enter the existing read-only preview parser.
 * Policy questions stay on the lookup path; this never authorizes a write. */
export function isStaffInstruction(question: string): boolean {
  if (isBusinessTermQuestion(question)) return false;
  const text = question.trim().replace(/^(?:please|pls|plz)\s+/i, '');
  if (/^(?:hold|resume|skip|renewal|cancellation)\s+(?:policy|policies|rules?|procedure|meaning)\b/i.test(text)) return false;
  return /^(?:hold|resume|skip|reschedule|renew|cancel|pause|stop|mark)\s+\S/i.test(text)
    || /^HDTNP(?:\s|:)/i.test(text);
}

const MAX_LOOKUPS = 3;
const tools = qaToolDefinitions();
const format = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'calls'],
  properties: {
    action: { enum: ['lookup', 'preview', 'clarify', 'unsupported'] },
    calls: {
      type: 'array', maxItems: MAX_LOOKUPS,
      items: {
        oneOf: tools.map(tool => ({
          type: 'object', additionalProperties: false, required: ['name', 'input'],
          properties: {
            name: { const: tool.name },
            input: { ...tool.parameters, additionalProperties: false }
          }
        }))
      }
    }
  }
};

const system = `Plan a business lookup for the Bring My Flowers owner in Gurgaon. Read English, Hindi and Hinglish.
Return one JSON object with action and calls. Plan only the CURRENT question. Use previous questions only to resolve a follow-up.
- lookup: select one to three tools and the exact arguments needed to answer the whole question. If the owner asks two questions, include both lookups.
- preview: the owner is asking to change a record or prepare a staff update. The app will preview their original words.
- clarify: a needed name, date or metric is ambiguous or missing.
- unsupported: these tools cannot answer the request. Examples include profit margins, weather, forecasts, refunds and totals over a month. Never substitute delivery revenue for profit.
For preview, clarify and unsupported return an empty calls array. Never invent a customer, zone, package, filter or date.
An individual balance or next delivery needs find_customer. Who owes the most needs get_pending_collections with limit 1. A staff review queue is different from a pending collection. Questions about general shop rules (holds, replacements or payment reminders) use get_shop_policy. A particular pack's composition uses get_pack_recipe.
Actual completed/delivered questions and Pooja's final sheet require get_delivery_evidence with an explicit date. Never substitute get_deliveries for completion evidence. Data age and synchronization questions use get_source_freshness.
Each call has a name and an input object. Use only the arguments listed for that tool.
Dates use the provided India business date. Use today, tomorrow, yesterday or YYYY-MM-DD. In a future delivery question "kal" means tomorrow.
Examples:
"kal kitni deliveries hain?" -> {"action":"lookup","calls":[{"name":"get_deliveries","input":{"date":"tomorrow"}}]}
"how much does Riya owe?" -> {"action":"lookup","calls":[{"name":"find_customer","input":{"name":"Riya","field":"balance"}}]}
"what flowers do we need to buy?" -> {"action":"lookup","calls":[{"name":"get_procurement","input":{}}]}
"what is our replacement policy?" -> {"action":"lookup","calls":[{"name":"get_shop_policy","input":{"topic":"replacement"}}]}
"who owes the most and what needs review?" -> {"action":"lookup","calls":[{"name":"get_pending_collections","input":{"limit":1}},{"name":"get_review_queue","input":{}}]}
"what was our net profit?" -> {"action":"unsupported","calls":[]}
Read-only tools:
${tools.map(tool => `${tool.name}: ${tool.description} Arguments: ${JSON.stringify(tool.parameters.properties)}`).join('\n')}`;

const clarify = 'Which customer, date or figure should I look up? You can ask about a customer’s balance or deliveries on a specific day.';
const unsupported = 'That question goes beyond the available shop records. I can check deliveries, customer accounts, pending collections, procurement, pack recipes, shop policies, renewals and items in Review.';
const unsupportedMetric = /\b(?:profits?|margins?|net income|weather|payroll|mausam|munafa)\b|मौसम|मुनाफ़?ा/i;
const reportingPeriod = /\b(?:(?:last|this|next|previous|current|past|whole|entire)\s+(?:\d+\s+)?(?:week|month|quarter|year)s?|(?:last|next|past)\s+(?:\d+|seven|ten|thirty)\s+days|(?:week|month|year)[ -]to[ -]date|(?:monthly|annual|quarterly)\s+(?:total|revenue|report))\b/i;
const months = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const namedDate = new RegExp(`\\b(?:${months}\\s+\\d{1,2}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${months})\\b`, 'i');
const wholeMonth = new RegExp(`\\b(?:in|during|throughout|for|last|next)\\s+${months}\\b`, 'i');
const physicalStock = /\b(?:in stock|on hand|stock (?:levels?|count|left|available)|current inventory|leftover stock)\b/i;
const receipt = /\b(?:(?:did we|have we)\s+(?:actually\s+)?(?:receive[d]?|collect(?:ed)?)|actually (?:received|paid|collected)|(?:payments?|cash|money|amount)\b.{0,35}\b(?:received|collected|deposited)|last payment|when did .{1,35} pay)\b/i;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(): never {
  throw new LocalOllamaError('invalid', 'Ollama returned a plan outside the supported schema.');
}

function fold(value: string): string {
  return (value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ');
}

function mentions(words: string, term: string): boolean {
  const phrase = fold(term);
  return !!phrase && (' ' + words + ' ').includes(' ' + phrase + ' ');
}

/** Resolve unambiguous literal dates ourselves, including weekdays the model might miscalculate. */
function mentionedDates(question: string, today: string): Set<string> {
  const dates = new Set(question.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []);
  const text = question.replace(/\bday (after tomorrow|before yesterday)\b/gi, (_, phrase: string) => {
    dates.add(addDays(today, phrase.toLowerCase() === 'after tomorrow' ? 2 : -2));
    return '';
  });
  if (/\b(today|aaj)\b|आज/i.test(text)) dates.add(today);
  if (/\btomorrow\b/i.test(text)) dates.add(addDays(today, 1));
  if (/\byesterday\b/i.test(text)) dates.add(addDays(today, -1));
  if (/\bkal\b|कल/i.test(text)) {
    const past = /\b(was|were|did|tha|thi|th[ei]n|hua|hui)\b|था|थी|थे|हुआ|हुई/i.test(text);
    dates.add(addDays(today, past ? -1 : 1));
  }
  // A shop question can mention money and sunflowers. Match complete day names.
  const weekdays = /\b(?:(last|next|this)\s+)?(mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi;
  for (const match of text.matchAll(weekdays)) {
    const index = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(match[2].slice(0, 3).toLowerCase());
    let offset = (index - weekdayOf(today) + 7) % 7;
    if (match[1]?.toLowerCase() === 'last') offset -= 7;
    if (match[1]?.toLowerCase() === 'next' && !offset) offset = 7;
    dates.add(addDays(today, offset));
  }
  return dates;
}

function parsePlan(raw: unknown, question: string, history: readonly string[]): Plan {
  if (!record(raw) || Object.keys(raw).length !== 2 || !Array.isArray(raw.calls)) return invalid();
  if (raw.action !== 'lookup') {
    if (raw.calls.length !== 0 ||
        (raw.action !== 'preview' && raw.action !== 'clarify' && raw.action !== 'unsupported')) return invalid();
    return { action: raw.action };
  }
  if (raw.calls.length < 1 || raw.calls.length > MAX_LOOKUPS) return invalid();

  const ownerWords = [question, ...history].map(fold);
  const calls: Lookup[] = [];
  for (const call of raw.calls) {
    if (!record(call) || Object.keys(call).length !== 2 || typeof call.name !== 'string' || !record(call.input)) {
      return invalid();
    }
    const tool = tools.find(candidate => candidate.name === call.name);
    if (!tool) return invalid();
    const input = { ...call.input };
    const fields = Object.keys(tool.parameters.properties ?? {});
    if (Object.keys(input).some(key => !fields.includes(key))) return { action: 'unsupported' };
    if (typeof input.name === 'string' && !ownerWords.some(text => mentions(text, String(input.name)))) return { action: 'clarify' };
    // A small model can copy the shop's city from the system prompt as a zone.
    // Discard that guess. scopeLookup resolves zones that the owner actually named.
    if (typeof input.zone === 'string' && !ownerWords.some(text => mentions(text, String(input.zone)))) delete input.zone;
    calls.push({ name: tool.name, input });
  }
  return { action: 'lookup', calls };
}

/** A date-only follow-up repeats the last subject in this tab. This also
 * gives small models a complete question without having to infer the ellipsis. */
function contextualQuestion(question: string, history: readonly string[], today: string): string {
  const shortDate = /^(?:(?:and|aur|what about|how about|same|for|on|instead)\s+)*(?:today|tomorrow|yesterday|aaj|kal|आज|कल|\d{4}-\d\d-\d\d)[\s?!.]*$/i;
  if (!shortDate.test(question.trim())) return question;
  const prior = [...history].reverse().find(q => !shortDate.test(q.trim()));
  const dates = mentionedDates(question, today);
  if (!prior || dates.size !== 1) return question;
  const subject = prior.replace(/\b(?:today|tomorrow|yesterday|aaj|kal|\d{4}-\d\d-\d\d)\b|आज|कल/gi, '')
    .replace(/[?.!\s]+$/, '');
  return `${subject} on ${[...dates][0]}?`;
}

/** High-risk evidence intents are resolved before inference or sheet-count fallbacks. */
export function answerEvidenceQuestion(context: QaToolContext, question: string, history: readonly string[] = []): OwnerAnswer | null {
  const current = contextualQuestion(question, history.slice(-MAX_HISTORY_QUESTIONS), context.today);
  if (/^\s*(?:preview\s*:|mark\b|set\b|record\b|update\b|change\b|confirm\b|complete\b|deliver\b|send\b|hold\b|resume\b|skip\b)/i.test(current)) return null;
  if (unsupportedMetric.test(current)) return null;
  if (receipt.test(current) && (/\b(?:money|cash|amount|payments?|receipts?)\b/i.test(current) || /\bhow much (?:did|have) we\b/i.test(current))) {
    return { mode: 'local-tools', answer: 'That amount needs verified payment receipts. I cannot determine actual money received or collected from outstanding balances or amounts due on delivery sheets.' };
  }
  const freshness = /\b(?:source freshness|data freshness|last sync(?:ed)?|latest (?:stored )?chat|stale (?:data|records)|how (?:current|fresh|old) (?:is|are) (?:the |our )?(?:data|records))\b/i.test(current);
  const completion = /\b(?:delivered|completed (?:deliveries|delivery|orders?)|actual (?:deliveries|delivery|delivery records)|actually\b.{0,25}\b(?:deliver\w*|sent|received)|delivery (?:outcomes?|completion|proof)|proof of delivery|(?:did|have|has|was|were)\b.{0,30}\bdeliver(?:ed)?|deliver(?:y|ies)\b.{0,40}\b(?:done|completed|gone out|hui|hua|ho gayi)|received (?:flowers|delivery))\b/i.test(current);
  const finalSheet = /\b(?:(?:pooja|puja)\b.{0,60}\b(?:sheet|final)|final (?:delivery )?sheet|(?:sheet|sheets)\b.{0,60}\b(?:pooja|puja|final)|delivery discrepanc\w*|reconcil\w*)\b/i.test(current);
  if (!freshness && !completion && !finalSheet) return null;
  if (receipt.test(current) && !completion && !finalSheet) return null;
  let input: Record<string, unknown> = {};
  if (!freshness || completion || finalSheet) {
    const dates = mentionedDates(current, context.today);
    const ambiguousKal = /\bkal\b|कल/i.test(current) && !/\b(?:was|were|did|tha|thi|th[ei]n|hua|hui|will|tomorrow|yesterday)\b|था|थी|थे|हुआ|हुई/i.test(current);
    if (dates.size !== 1 || ambiguousKal || reportingPeriod.test(current) || (wholeMonth.test(current) && !namedDate.test(current))) {
      return { mode: 'local-evidence', answer: 'Which single delivery date should I inspect? Please give YYYY-MM-DD, today, or yesterday. I cannot infer completed deliveries or Pooja’s final sheet from scheduled counts.' };
    }
    input = { date: [...dates][0] };
    try { validateLocalToolCall('get_delivery_evidence', input); }
    catch { return { mode: 'local-evidence', answer: 'Please give one real delivery date as YYYY-MM-DD. I have not substituted today or queried a different date.' }; }
  }
  const result = runLocalTool(context, Object.keys(input).length ? 'get_delivery_evidence' : 'get_source_freshness', input);
  return { mode: 'local-evidence', answer: result.answer,
    sources: [result.source, ...(result.sources ?? [])], warnings: result.warnings, dataAsOf: context.today };
}

function namedBalance(question: string): Lookup | undefined {
  const named = question.match(/\bhow much (?:does|did) (.+?) (?:owe|have outstanding)\b/i)
    ?? question.match(/\b(?:balance|amount owed) (?:of|for) ([\p{L}\p{M}\d][\p{L}\p{M}\d .#'-]{0,99})[?!.]*$/iu)
    ?? question.match(/^(?:(?:what is|what[’']s|show(?: me)?|check)\s+)?([\p{L}\p{M}\d .#'-]+?)[’']s\s+(?:balance|debt|outstanding)\b/iu);
  if (named && !/\b(zone|sector|all customers|everyone|shop|business|she|he|they|we|you|her|him)\b/i.test(named[1])) {
    return { name: 'find_customer', input: { name: named[1].trim(), field: 'balance' } };
  }
}

function policyTopic(question: string): string | undefined {
  if (/\breplac(?:e|ement)\w*\b/i.test(question)) return 'replacement';
  if (/\b(?:hold|skip|pause)\w*\b/i.test(question)) return 'holds';
  if (/\b(?:remind\w*|chase)\b/i.test(question)) return 'payment_reminders';
  if (/\b(?:selection|restrictions?|allerg\w*|pick|choose)\b/i.test(question)) return 'flower_selection';
  if (/\bsubscriptions?\b/i.test(question)) return 'subscriptions';
}

/** For a compound request, these explicit intents let us detect or fill a
 * dropped clause, without adding a second model turn or guessing a new entity. */
function explicitLookup(clause: string): Lookup | undefined {
  if (isBusinessTermQuestion(clause)) return { name: 'get_shop_policy', input: { topic: 'holds' } };
  const customer = namedBalance(clause);
  if (customer) return customer;
  const topic = policyTopic(clause);
  if (topic && /\b(policy|rules?|notice|how do|how can|what is our|when do)\b/i.test(clause)) {
    return { name: 'get_shop_policy', input: { topic } };
  }
  if (/\b(?:buy|procurement|shopping list|kharidna|kharidne)\b/i.test(clause)) return { name: 'get_procurement', input: {} };
  if (/\b(?:owes?|owing|debtors?|dues|pending collections?)\b/i.test(clause)) {
    const top = clause.match(/\btop (\d+)\b/i);
    const limit = top ? Number(top[1]) : /\b(?:most|largest|highest|biggest)\b/i.test(clause) ? 1 : undefined;
    return { name: 'get_pending_collections', input: limit ? { limit } : {} };
  }
  if (/\b(?:deliveries|delivery (?:count|sheet)|orders due)\b/i.test(clause)) return { name: 'get_deliveries', input: {} };
  if (/\breview\b/i.test(clause)) return { name: 'get_review_queue', input: {} };
  if (/\brenewals?\b/i.test(clause)) return { name: 'get_renewals_due', input: {} };
}

/** Verify that the proposed report can actually express the requested scope.
 * In particular, the current ledger, a daily forecast and a receipt have different meanings. */
function scopeLookup(plan: Extract<Plan, { action: 'lookup' }>, question: string, context: QaToolContext, history: readonly string[]): Plan {
  const calls = plan.calls;
  if (calls.length === 1 && calls[0].name === 'get_business_overview' && !/\b(?:overview|summary)\b/i.test(question)) {
    const specific = explicitLookup(question);
    if (specific) calls[0] = specific;
  }
  const topic = policyTopic(question);
  if (topic) for (const call of calls) {
    if (call.name === 'get_shop_policy') call.input.topic = topic;
  }
  const dates = mentionedDates(question, context.today);
  const reports = calls.filter(call => !['get_shop_policy', 'get_pack_recipe'].includes(call.name));
  if (reports.length && physicalStock.test(question)) {
    return { action: 'unsupported', reason: 'This lookup needs a physical stock count. The procurement sheet records quantities to buy.' };
  }
  if (reports.length && receipt.test(question)) {
    return { action: 'unsupported', reason: 'That amount needs verified payment receipts. The available lookups cover outstanding balances and amounts due on delivery sheets.' };
  }
  const dateRange = dates.size > 1 && /\b(?:from\b.+?\b(?:to|through|until)|between\b.+?\band)\b/i.test(question) && !/\b(?:compare|difference)\b/i.test(question);
  if (reports.length && (reportingPeriod.test(question) || dateRange || (wholeMonth.test(question) && !namedDate.test(question)))) {
    return { action: 'unsupported', reason: 'That reporting period needs a historical report. I can look up individual delivery sheets by date or check current account balances.' };
  }
  const account = calls.some(call => call.name === 'get_pending_collections' || call.name === 'find_customer');
  if (account && [...dates].some(date => date !== context.today) &&
      /\b(?:owed|owe|owing|outstanding|balance|pending|unpaid|baaki)\b/i.test(question)) {
    return { action: 'unsupported', reason: 'The customer ledger lookup shows the current outstanding balance. A balance for that date needs a dated ledger history.' };
  }
  const customer = namedBalance(question);
  if (customer && calls.every(call => ['get_pending_collections', 'get_business_overview'].includes(call.name))) {
    return { action: 'lookup', calls: [customer] };
  }

  // The overview includes the two days' counts but not their scoped sheet
  // rows or collections. A delivery-date comparison needs one sheet per day.
  if (dates.size > 1 && /\b(?:deliveries|delivery|orders?)\b/i.test(question) &&
      calls.every(call => ['get_deliveries', 'get_business_overview'].includes(call.name))) {
    for (const call of calls) if (call.name === 'get_business_overview') call.name = 'get_deliveries';
  }
  const zoned = calls.filter(call => ['get_deliveries', 'get_pending_collections'].includes(call.name));
  if (zoned.length) {
    const rows = context.db.prepare("SELECT zone FROM customers WHERE zone <> '' UNION SELECT zone FROM one_time_orders WHERE zone <> ''").all() as { zone: string }[];
    const words = fold(question);
    const matches = [...new Map(rows.map(row => [fold(row.zone), row.zone])).values()].filter(zone => mentions(words, zone));
    const zones = matches.filter(zone => !matches.some(other => fold(other) !== fold(zone) && mentions(fold(other), zone)));
    if (zones.length === 1) {
      for (const call of zoned) call.input.zone = zones[0];
    } else if (zones.length > 1 && !zones.every(zone => zoned.some(call => typeof call.input.zone === 'string' && fold(call.input.zone) === fold(zone)))) {
      return { action: 'clarify', reason: 'Please request each delivery zone individually so its figures can be identified.' };
    } else if (!zones.length && (/\b(?:in|within|from|for)\s+(?:the\s+)?(?:zone|sector|phase)\s+[\w-]+/i.test(question) ||
               /\b(?:in|within|from)\s+[A-Z][\p{L}\w-]+/u.test(question)) &&
               zoned.some(call => !call.input.zone)) {
      return { action: 'clarify', reason: 'Which zone name appears in the customer register? I need it to limit this lookup.' };
    }
  }
  const dated = calls.filter(call => ['get_deliveries', 'get_procurement', 'get_delivery_evidence'].includes(call.name));
  if (dated.length && !dates.size) {
    if (dated.some(call => call.name === 'get_delivery_evidence')) return { action: 'clarify', reason: 'Which single delivery date should I inspect? Please enter YYYY-MM-DD.' };
    // A fresh question gets the tool's documented default. A date can carry
    // across a follow-up, but a date invented by the model cannot enter a query.
    const datePhrase = /\b(?:\d+(?:st|nd|rd|th)|in (?:\d+|two|three) days|parso[n]?)\b|\d[/-]\d|परसों/i;
    if (!namedDate.test(question) && !datePhrase.test(question)) {
      const prior = /^(?:and|aur|what about|how about|same)\b|\b(?:then|that day|that date)\b/i.test(question)
        ? history[history.length - 1] : undefined;
      const previousDates = prior ? mentionedDates(prior, context.today) : new Set<string>();
      if (previousDates.size > 1) return { action: 'clarify', reason: 'Which of those dates should I use for this lookup?' };
      for (const call of dated) {
        if (previousDates.size === 1) call.input.date = [...previousDates][0];
        else delete call.input.date;
      }
    } else if (dated.some(call => !call.input.date)) {
      return { action: 'clarify', reason: 'Which delivery date should I use? Please enter it as YYYY-MM-DD.' };
    }
  } else if (dates.size === 1) {
    for (const call of dated) call.input.date = [...dates][0];
  }
  if (dates.size > 1 && calls.every(call => call.name === calls[0].name && ['get_deliveries', 'get_procurement'].includes(call.name))) {
    if (dates.size > MAX_LOOKUPS) return { action: 'unsupported', reason: 'I can compare up to three delivery dates in one lookup.' };
    const sameFilters = calls.every(call => call.input.zone === calls[0].input.zone && call.input.limit === calls[0].input.limit);
    if (sameFilters) return { action: 'lookup', calls: [...dates].sort().map(date => ({
      name: calls[0].name, input: { ...calls[0].input, date }
    })) };
  }
  return plan;
}

function groundLookups(plan: Extract<Plan, { action: 'lookup' }>, question: string, context: QaToolContext, history: readonly string[]): Plan {
  const clauses = question.split(/\s+(?:and|aur|और)\s+(?=(?:what|who|how|which|when|where|kitn\w*|kaun)\b)/i);
  if (clauses.length === 1) return scopeLookup(plan, question, context, history);
  const split = { action: 'clarify' as const, reason: 'Please ask each part separately so I can look up every figure you requested.' };
  if (clauses.length > MAX_LOOKUPS) return split;
  const remaining = [...plan.calls];
  const wanted = clauses.map(explicitLookup);
  const assigned = wanted.map(expected => {
    if (!expected) return undefined;
    const index = remaining.findIndex(call => call.name === expected.name);
    const match = index < 0 ? undefined : remaining.splice(index, 1)[0];
    return { name: expected.name, input: { ...match?.input, ...expected.input } };
  });
  const calls: Lookup[] = [];
  for (const [index, clause] of clauses.entries()) {
    const call = assigned[index] ?? remaining.shift();
    if (!call) return split;
    const result = scopeLookup({ action: 'lookup', calls: [call] }, clause, context, history);
    if (result.action !== 'lookup') return result;
    calls.push(...result.calls);
  }
  return calls.length <= MAX_LOOKUPS ? { action: 'lookup', calls } : split;
}

export async function answerLocalQuestion(
  model: Pick<LocalOllama, 'plan'>,
  context: QaToolContext,
  question: string,
  history: readonly string[] = []
): Promise<OwnerAnswer> {
  if (!question.trim() || question.length > MAX_QUESTION_CHARS) throw new Error('Invalid question length.');
  const term = answerBusinessTermQuestion(context, question);
  if (term) return term;
  if (isStaffInstruction(question)) return previewGroupUpdate(context.db, question, context.today);
  if (unsupportedMetric.test(question)) return { mode: 'local-tools', answer: unsupported };
  const evidence = answerEvidenceQuestion(context, question, history);
  if (evidence) return evidence;
  const direct=ownerConversation(context,question,history);
  if (direct) return direct;
  const previousQuestions = history.slice(-MAX_HISTORY_QUESTIONS).map(q => q.slice(0, MAX_HISTORY_CHARS));
  const lookupQuestion = contextualQuestion(question, previousQuestions, context.today);
  const prompt = JSON.stringify({ todayIST: context.today, previousQuestions, currentQuestion: lookupQuestion });
  const suggested = parsePlan(await model.plan(system, prompt, format), lookupQuestion, previousQuestions);
  const plan = suggested.action === 'lookup' ? groundLookups(suggested, lookupQuestion, context, previousQuestions) : suggested;
  if (plan.action === 'preview') {
    return { ...await previewGroupUpdate(context.db, question, context.today), mode: 'ollama' };
  }
  if (plan.action !== 'lookup') return { mode: 'ollama', answer: plan.reason ?? (plan.action === 'clarify' ? clarify : unsupported) };

  // Records stay in SQLite and the renderer. The model never writes the figures
  // shown to the owner or receives customer rows as subsequent instructions.
  // Validate the final calls after resolving dates from the owner's own words.
  // A small model can copy the date label "todayIST" instead of its value.
  try {
    for (const call of plan.calls) validateLocalToolCall(call.name, call.input);
  } catch {
    return { mode: 'ollama', answer: clarify };
  }
  const results = plan.calls.map(call => runLocalTool(context, call.name, call.input));
  return {
    mode: 'ollama',
    answer: results.map(result => result.answer).join('\n\n'),
    sources: [...new Set(results.flatMap(result => [result.source, ...(result.sources ?? [])]))],
    ...(results.some(result => result.warnings?.length) ? { warnings: [...new Set(results.flatMap(result => result.warnings ?? []))], dataAsOf: context.today } : {})
  };
}
