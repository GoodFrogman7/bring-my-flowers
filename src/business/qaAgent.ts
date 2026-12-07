import { BusinessDb } from './db';
import { ChatMessage, ChatResult, LLMProvider } from '../llm/provider';
import { executeQaTool, qaToolDefinitions, QaToolContext } from './qaTools';
import logger from '../utils/logger';
import { runLocalTool, validateLocalToolCall } from './localToolResults';

/**
 * Owner Q&A over the business datastore: a cloud LLM with read-only tools.
 * The owner requires every prompt to be refined before it is acted on, so two
 * steps run in order:
 *
 *   1. REFINE: rewrite the short WhatsApp-style question into an explicit,
 *      detailed query (which figures? which date? which ranking?).
 *   2. ANSWER: a tool-calling loop where the model runs read-only queries and
 *      composes a reply.
 *
 * Failures throw. GroupAssistant can still answer common questions with local tools.
 */

const MAX_TOOL_ROUNDS = 6;

const REFINE_SYSTEM = `You rewrite short, informal questions from a flower-subscription
business owner (Gurgaon, India) into one explicit, detailed analytical question.
Spell out exactly what to compute or look up: the metric, the date ("today" or
"tomorrow" is fine), any ranking or limit, and the entities involved. Keep the
owner's intent — never add requests they did not make. Reply with ONLY the
rewritten question, nothing else.`;

const ANSWER_SYSTEM = `You are the ops assistant for Bring My Flowers, a flower-subscription
business in Gurgaon. Answer the owner's question by calling the read-only data
tools — never guess or invent numbers, names, or dates. Call as many tools as
needed, then reply in WhatsApp-style plain text: brief (under 120 words),
concrete figures with ₹ for money, dates as "15 Jul". If the data genuinely
cannot answer, say what is missing. Today's date is provided in the question
context. You cannot change any data; if asked to modify something, explain the
change must go through the Updates group or the review dashboard.`;

export interface QaAgentDeps {
  provider: LLMProvider;
  db: BusinessDb;
  today: string;
}

/** Returns the refined question, or the original when refinement fails or looks wrong. */
export async function refineQuestion(provider: LLMProvider, question: string, today: string): Promise<string> {
  try {
    const result = await provider.chat(REFINE_SYSTEM, [
      { role: 'user', content: `Today is ${today}. Owner's question: "${question}"` }
    ], []);
    const refined = result.text.trim();
    // A refusal, apology, or runaway rewrite is worse than the original.
    if (refined.length >= 10 && refined.length <= 600) return refined;
  } catch (error) {
    logger.warn({ error }, 'Question refinement failed — using the original question');
  }
  return question;
}

/** Refines the question, then runs the tool-calling answer loop. Throws when the provider fails. */
export async function answerQuestion(deps: QaAgentDeps, question: string): Promise<string> {
  const { provider, db, today } = deps;
  const refined = await refineQuestion(provider, question, today);
  const tools = qaToolDefinitions();

  const messages: ChatMessage[] = [{
    role: 'user',
    content: `Today is ${today}.\nOriginal question: "${question}"\nRefined question: "${refined}"`
  }];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await provider.chat(ANSWER_SYSTEM, messages, tools);
    if (result.toolCalls.length === 0) return textOrThrow(result, 'Provider returned an empty answer');

    messages.push({ role: 'assistant', content: result.text, toolCalls: result.toolCalls });
    for (const call of result.toolCalls) {
      const output = executeQaTool({ db, today }, call.name, call.input);
      logger.info({ tool: call.name, input: call.input }, 'Q&A tool call');
      messages.push({ role: 'tool', toolCallId: call.id, content: output });
    }
  }

  // Round budget spent: force a text answer with no tools on offer.
  const final = await provider.chat(ANSWER_SYSTEM, [
    ...messages,
    { role: 'user', content: 'Answer now with the information gathered so far.' }
  ], []);
  return textOrThrow(final, 'Provider did not produce a final answer');
}

function textOrThrow(result: ChatResult, emptyMessage: string): string {
  const text = result.text.trim();
  if (!text) throw new Error(emptyMessage);
  return text;
}

function namedCustomerQuery(subject: string): Record<string, unknown> | null {
  const owed = subject.match(/^(?:how much (?:does )?|does )(.+?) owes?(?: us)?$/);
  if (owed) return { name: owed[1], field: 'balance' };

  const fields: Record<string, string> = {
    'next delivery': 'next_delivery', balance: 'balance', 'outstanding balance': 'balance', debt: 'balance',
    address: 'address', restrictions: 'restrictions', 'flower restrictions': 'restrictions',
    subscription: 'subscription', 'subscription status': 'subscription'
  };
  const possessive = subject.match(/^(?:(?:what|when|where) (?:is|are) |(?:what|when|where)'s )?(.+?)'s (.+)$/);
  if (possessive && Object.prototype.hasOwnProperty.call(fields, possessive[2])) {
    return { name: possessive[1], field: fields[possessive[2]] };
  }
  const schedule = subject.match(/^when (?:is|will) (.+?) (?:getting|get|receive) (?:his |her |their |the )?(?:next )?delivery$/) ??
    subject.match(/^(?:when is (?:the )?)?next delivery for (.+)$/);
  if (schedule) return { name: schedule[1], field: 'next_delivery' };
  const profile = subject.match(/^(?:(?:find|look up|lookup) (?:customer )?|(?:show |tell me about )?(?:customer|subscriber) )(.+)$/) ??
    subject.match(/^(#(?:[\w-]+))$/);
  return profile ? { name: profile[1] } : null;
}

/** Offline phrases cover single-day sheets and current ledger lookups. Match the whole
 * question so an unrecognised filter cannot silently turn into a shop-wide total. */
export function answerWithLocalToolDetails(
  context: QaToolContext, question: string
): { answer: string; source?: string } | null {
  const q = question.trim().toLowerCase().replace(/^(?:@?bot|flower bot|bmf)\b[\s,:-]*/, '')
    .replace(/[?!.]+$/, '').replace(/’/g, "'").replace(/\b(today|tomorrow|yesterday)'s\b/g, '$1').trim();
  const datePattern = /\b(?:today|tomorrow|yesterday|aaj|kal|\d{4}-\d{2}-\d{2})\b/g;
  const dates = q.match(datePattern) ?? [];
  const scopeHint = { answer: 'For the delivery sheet, give one date and optionally an exact zone. For pending balances, ask for the current amount or a customer name.' };
  if (dates.length > 1) return scopeHint;
  const kalPast = /\b(?:was|were|did|tha|thi|th[ei]n)\b/.test(q);
  // "Kal" can mean yesterday or tomorrow. Only the supported whole-question
  // forms below may use it; absent a clear tense, ask instead of guessing.
  if (dates[0] === 'kal' && !kalPast && !/\bhain?\b/.test(q)) return scopeHint;
  const date = dates[0] === 'aaj' ? 'today' : dates[0] === 'kal' ? (kalPast ? 'yesterday' : 'tomorrow') : dates[0];
  let subject = q.replace(datePattern, '').replace(/\s+/g, ' ').trim().replace(/\s+(?:on|for)$/, '');
  const zoneMetric = /\b(?:delivery|deliveries|orders?|collections?|collect|payments?|balances?|debtors?|pending|owing|owes?|revenue|sales)\b/.test(subject);
  const zoneMatch = zoneMetric && subject.match(/\s+(?:in|from|for(?= (?:zone|sector|dlf|phase)\b)) (?:the )?(.+)$/);
  const zone = zoneMatch ? zoneMatch[1].trim() : undefined;
  if (zone && /\b(?:yesterday|past|since|until|between|week|month|year|morning|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(zone)) return scopeHint;
  if (zoneMatch) subject = subject.slice(0, zoneMatch.index);
  subject = subject.replace(/\s+(?:on|for)$/, '').trim();

  const lookup = (name: string, input: Record<string, unknown> = {}) => {
    try {
      validateLocalToolCall(name, input);
    } catch (error) {
      return { answer: (error as Error).message + '.' };
    }
    return runLocalTool(context, name, input);
  };
  const dateArgs = date ? { date } : {};
  const zoneArgs = zone ? { zone } : {};

  const customer = namedCustomerQuery(subject);
  if (customer && !zone && (!date || date === 'today')) return lookup('find_customer', customer);

  const listSubject = subject
    .replace(/^(?:show (?:me )?(?:the )?|list (?:the )?|any |what (?:are|is) (?:the )?|which )/, '')
    .replace(/\s+summary$/, '');
  const rank = listSubject.match(/^top (\d+) debtors?$/);
  const highest = /^(?:who owes (?:us |me )?(?:the )?most(?: money)?|who(?: is|'s) (?:our |the )?(?:largest|biggest|top) debtor)$/.test(subject);
  const collection = /^(?:who owes(?: us| me)?|debtors?|(?:pending|outstanding) (?:payments?|collections?|balances?)|(?:how much is |total )(?:pending|outstanding))$/.test(listSubject);
  if ((collection || highest || rank) && (!date || date === 'today')) {
    const limit = rank ? Number(rank[1]) : highest ? 1 : 5;
    return lookup('get_pending_collections', { ...zoneArgs, limit });
  }

  const sheetQuestions = [
    /^(?:(?:how many|which|what are|show(?: me)?|list|count) (?:the |our |all )?)?(?:deliveries|orders)(?: (?:are |were |are we )?(?:due|scheduled|planned|going out))?$/,
    /^kitn[ei] (?:deliveries|orders) (?:hai|hain|tha|thi|th[ei]n)$/,
    /^(?:total |expected )?(?:order |delivery )?(?:amount|revenue|sales)$/,
    /^(?:how much (?:do|will|should) we (?:need to )?collect|who is on (?:the )?delivery sheet|kitne orders hai)$/
  ];
  if (sheetQuestions.some(pattern => pattern.test(subject))) {
    return lookup('get_deliveries', { ...dateArgs, ...zoneArgs });
  }
  if (!zone && /^(?:what (?:flowers |bunches )?(?:do|should) (?:i|we) (?:need to )?buy|what (?:flowers )?to buy|(?:show (?:me )?(?:the )?)?(?:procurement|buying list|shopping list|to buy))$/.test(subject)) {
    return lookup('get_procurement', dateArgs);
  }
  if (!zone && (!date || date === 'today')) {
    const pack = subject.match(/^(?:what(?:'s| is) in (?:the )?|what flowers are in (?:the )?)(.+?) (?:pack|package)$/) ??
      subject.match(/^(?:pack recipe for|show (?:the )?recipe for) (.+)$/);
    if (pack) return lookup('get_pack_recipe', { name: pack[1] });
    const policy = subject.match(/^(?:what(?:'s| is| are) (?:the |our )?)?(replacement|hold|flower selection|payment reminder|subscription) (?:policy|rules?)$/);
    if (policy) {
      const topics: Record<string, string> = { replacement: 'replacement', hold: 'holds', 'flower selection': 'flower_selection',
        'payment reminder': 'payment_reminders', subscription: 'subscriptions' };
      return lookup('get_shop_policy', { topic: topics[policy[1]] });
    }
    if (/^(?:(?:which|any|show|list|how many) )?(?:subscriptions (?:are |need )?)?renewals?(?: (?:are )?(?:due|waiting))?$/.test(subject) ||
        subject === 'which subscriptions are due for renewal') return lookup('get_renewals_due');
    if (/^(?:(?:show|list|open) (?:the )?)?(?:review(?: queue)?|what needs (?:review|attention)|what needs manual review)$/.test(subject)) return lookup('get_review_queue');
    if (/^(?:(?:show|give)(?: me)? (?:a |the )?)?(?:business |daily |shop )?(?:summary|overview|status)$/.test(subject)) return lookup('get_business_overview');
  }
  if ((zone || dates.length || /\b(?:week|month|year|zone|sector|between|since|until|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(q)) &&
      /\b(?:delivery|deliveries|orders|balances?|payments?|revenue|sales|collections?|renewals?)\b/.test(q)) {
    return scopeHint;
  }
  return null;
}

export function answerWithLocalTools(context: QaToolContext, question: string): string | null {
  return answerWithLocalToolDetails(context, question)?.answer ?? null;
}
