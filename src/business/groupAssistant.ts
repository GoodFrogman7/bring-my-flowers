import { BusinessDb } from './db';
import { MessageSender } from '../bot/messageSender';
import { OllamaClient } from '../llm/ollama';
import {
  insertGroupMessage,
  GroupMessageMetadata,
  processGroupMessages,
  formatGroupSummary,
  extractPhone,
  matchVerbFirst,
  findCustomersByName,
  previewGroupUpdate
} from './groupUpdates';
import { DelSheetRow, dueRows, writeDelSheetDetailed } from './delSheet';
import { GROUP_POSTING_PAUSED } from '../bot/groupSilence';
import { buildProcurement, loadFlowers } from './assignment';
import { renewalsDue } from './paymentRun';
import { todayIST, addDays } from './dates';
import { LLMProvider } from '../llm/provider';
import { LocalOllama, LocalOllamaError } from '../llm/localOllama';
import { answerBusinessTermQuestion, answerEvidenceQuestion, answerLocalQuestion, isStaffInstruction, OwnerAnswer } from './localAgent';
import { getSourceFreshness } from './deliveryEvidence';
import { answerQuestion, answerWithLocalToolDetails } from './qaAgent';
import logger from '../utils/logger';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { parseFollowUpList } from './deliveryFollowUps';
import { assistedReviewEnabled } from './preparation';

/**
 * Live layer over the "Updates" group, on top of the nightly ingestion:
 *
 *   "Bot, <question>"  → answered immediately from the datastore
 *   "Bot, send sheet"  → pending updates applied, sheet sent to the group
 *   operational update → staged for the nightly run
 *   ordinary message   → staged silently, so the bot keeps up without replying
 *
 * Routing is deterministic and biased toward staging: a message is only
 * intercepted when staff explicitly invokes the bot. Staff shorthand ("Hold
 * Neeraj?", anything with a phone number) always wins, because a missed update
 * is worse than an unanswered question. Staged messages still get the nightly
 * escalation safety net.
 */

export type GroupRoute =
  | { kind: 'UPDATE' }
  | { kind: 'QUESTION' }
  | { kind: 'SHEET_REQUEST'; date: string };

const SHEET_ASK = /\b(?:send|share|give|show|get|need|want|make|bana|bhej\w*|chahiye)\b[\s\S]{0,40}?\b(?:del(?:ivery)?\s*)?sheet\b|\bsheet\b\s*(?:please|pls|plz|now|today|tomorrow|aaj|kal)\b|^\s*(?:del(?:ivery)?\s*)?sheet\b[\s\S]{0,30}$/i;

const BOT_CALL = /^(?:@?bot|flower\s*bot|bmf(?:\s*bot)?)\b[\s,:-]*/i;

function sheetDate(text: string, today: string): string {
  const explicit = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (explicit) return explicit[1];
  if (/\b(?:today|aaj|todays|today's)\b/i.test(text)) return today;
  // The del sheet is prepared for the next morning's run, so default to tomorrow.
  return addDays(today, 1);
}

/** Deterministic router. Only an explicit Bot / Flower Bot / BMF prefix can trigger a reply. */
export function routeGroupMessage(text: string, today: string): GroupRoute {
  const original = text.trim();
  const invoked = BOT_CALL.test(original);
  const body = original.replace(BOT_CALL, '').trim();

  // Staff shorthand outranks Q&A: a phone number means a new order, and a
  // leading hold/skip/resume/restrict verb means a schedule instruction, even
  // when phrased with a question mark ("Hold Neeraj?").
  if (extractPhone(body) || matchVerbFirst(body)) return { kind: 'UPDATE' };
  if (!invoked) return { kind: 'UPDATE' };
  if (SHEET_ASK.test(body)) return { kind: 'SHEET_REQUEST', date: sheetDate(body, today) };
  return { kind: 'QUESTION' };
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'you', 'today', 'tomorrow', 'delivery', 'deliveries',
  'sheet', 'flower', 'flowers', 'stock', 'pending', 'payment', 'payments', 'going',
  'out', 'what', 'how', 'many', 'much', 'when', 'who', 'which', 'where', 'status',
  'order', 'orders', 'customer', 'customers', 'database', 'about', 'any', 'have',
  'has', 'does', 'kitne', 'kitna', 'kya', 'kab', 'aaj', 'kal', 'hai', 'bot'
]);

interface NamedCustomerContext {
  header: string;
  lines: string[];
}

/** Profile blocks for customers whose name appears in the question, capped at three. */
function namedCustomerContext(db: BusinessDb, question: string, today: string): NamedCustomerContext[] {
  const words = [...new Set(
    (question.match(/[A-Za-z]{3,}/g) ?? []).filter(word => !STOPWORDS.has(word.toLowerCase()))
  )];
  const seen = new Set<string>();
  const blocks: NamedCustomerContext[] = [];

  for (const word of words) {
    const candidates = findCustomersByName(db, word);
    // A word matching more than 3 customers is a common token, not a name.
    if (candidates.length === 0 || candidates.length > 3) continue;
    for (const customer of candidates) {
      if (seen.has(customer.id) || blocks.length >= 3) continue;
      seen.add(customer.id);
      const subscription = db.prepare(`
        SELECT package_name, pack_amount, frequency, day, time_slot, status
        FROM subscriptions WHERE customer_id = ? ORDER BY id DESC LIMIT 1
      `).get(customer.id) as { package_name: string; pack_amount: number; frequency: string; day: string; time_slot: string; status: string } | undefined;
      const nextDelivery = db.prepare(`
        SELECT COALESCE(NULLIF(d.changed_date,''), d.planned_date) AS date FROM deliveries d
        JOIN cycles cy ON d.cycle_id = cy.id JOIN subscriptions s ON cy.subscription_id = s.id
        WHERE s.customer_id = ? AND d.status = 'PLANNED' AND date >= ? ORDER BY date LIMIT 1
      `).get(customer.id, today) as { date: string } | undefined;
      const owed = db.prepare(`
        SELECT COALESCE(SUM(cy.collect), 0) AS owed FROM cycles cy
        JOIN subscriptions s ON cy.subscription_id = s.id
        WHERE s.customer_id = ? AND cy.payment_status = 'PENDING' AND cy.collect > 0
      `).get(customer.id) as { owed: number };
      const lines = [
        `address: ${customer.address} (${customer.zone})`,
        subscription
          ? `subscription: ${subscription.package_name} ₹${subscription.pack_amount} ${subscription.frequency} ${subscription.day} ${subscription.time_slot} — ${subscription.status}`
          : 'subscription: none',
        `next delivery: ${nextDelivery?.date ?? 'none planned'}`,
        owed.owed > 0 ? `amount owed: ₹${owed.owed}` : 'amount owed: ₹0'
      ];
      blocks.push({ header: `#${customer.id} ${customer.name}`, lines });
    }
  }
  return blocks;
}

function pendingCollectionsTotal(db: BusinessDb): number {
  return (db.prepare(`
    SELECT COALESCE(SUM(cy.collect), 0) AS total FROM cycles cy
    JOIN subscriptions s ON cy.subscription_id = s.id
    WHERE cy.payment_status = 'PENDING' AND cy.collect > 0 AND s.status = 'ACTIVE'
  `).get() as { total: number }).total;
}

/** "Zone A: 3, Zone B: 1" */
function zoneCounts(rows: DelSheetRow[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const zone = row.zone || '?';
    counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }
  return [...counts].map(([zone, count]) => `${zone}: ${count}`).join(', ');
}

/** Legacy plain-text report. Owner chat uses individually scoped lookups. */
export function buildBusinessSnapshot(db: BusinessDb, question: string, today: string): string {
  const tomorrow = addDays(today, 1);
  const deliveriesToday = dueRows(db, today);
  const deliveriesTomorrow = dueRows(db, tomorrow);
  const sections: string[] = [`today: ${today} · tomorrow: ${tomorrow}`];

  for (const [label, date, rows] of [
    ['TODAY', today, deliveriesToday],
    ['TOMORROW', tomorrow, deliveriesTomorrow]
  ] as const) {
    const list = rows.slice(0, 30).map(row =>
      `#${row.id} ${row.name} (${row.zone}${row.timeSlot ? ', ' + row.timeSlot : ''}) ${row.packageName}${row.collect !== '' ? ` — collect ₹${row.collect}` : ''}`
    ).join('\n');
    sections.push(
      `DELIVERIES ${label} (${date}): ${rows.length} total — zones: ${zoneCounts(rows) || 'none'}` +
      (list ? `\n${list}` : '') +
      (rows.length > 30 ? `\n…and ${rows.length - 30} more` : '')
    );
  }

  const procurement = buildProcurement(deliveriesTomorrow.map(row => row.assigned), loadFlowers(db));
  if (procurement.length > 0) {
    sections.push(
      'TO BUY for tomorrow (auto-assigned rows only):\n' +
      procurement.map(line => `${line.flower}: ${line.sticksNeeded} sticks → ${line.bunchesToBuy} bunches, ~₹${line.estimatedCost}`).join('\n') +
      `\nTotal est. ₹${procurement.reduce((sum, line) => sum + line.estimatedCost, 0)}`
    );
  }

  const pending = db.prepare(`
    SELECT c.id, c.name, cy.collect FROM cycles cy
    JOIN subscriptions s ON cy.subscription_id = s.id
    JOIN customers c ON s.customer_id = c.id
    WHERE cy.payment_status = 'PENDING' AND cy.collect > 0 AND s.status = 'ACTIVE'
    ORDER BY cy.collect DESC LIMIT 10
  `).all() as Array<{ id: string; name: string; collect: number }>;
  sections.push(
    `PENDING COLLECTIONS: ₹${pendingCollectionsTotal(db)} total` +
    (pending.length ? `, top: ${pending.map(row => `#${row.id} ${row.name} ₹${row.collect}`).join(', ')}` : '')
  );

  const renewals = renewalsDue(db, today);
  sections.push(`RENEWALS DUE: ${renewals.length}` +
    (renewals.length ? ` — ${renewals.slice(0, 10).map(renewal => `#${renewal.customerId} ${renewal.name}`).join(', ')}` : ''));

  const staged = (db.prepare(`SELECT COUNT(*) AS n FROM group_messages WHERE processed_at IS NULL`).get() as { n: number }).n;
  sections.push(`UNPROCESSED GROUP UPDATES (apply at the nightly run or on "send sheet"): ${staged}`);

  for (const block of namedCustomerContext(db, question, today)) {
    sections.push(`CUSTOMER ${block.header}\n${block.lines.join('\n')}`);
  }

  return sections.join('\n\n');
}

/** Legacy text formatter retained for callers of the original group assistant. */
export function fallbackAnswer(db: BusinessDb, question: string, today: string): string {
  const q = question.toLowerCase();
  const tomorrow = addDays(today, 1);
  const date = /\b(tomorrow|kal)\b/.test(q) ? tomorrow : today;

  // A named customer beats every generic pattern: "when is Sarika's next
  // delivery?" must not get the whole day's counts.
  const named = namedCustomerContext(db, question, today);
  if (named.length > 0 && named.length <= 2) {
    return named.map(block => `👤 ${block.header}\n${block.lines.join('\n')}`).join('\n\n');
  }

  if (/deliver|going out|orders?\b|route|kitn/.test(q)) {
    const rows = dueRows(db, date);
    if (rows.length === 0) return `No deliveries due ${date}.`;
    return `📋 ${rows.length} deliveries due ${date} — ${zoneCounts(rows)}. Say "send sheet" for the full sheet.`;
  }
  if (/stock|to buy|procure|bunch|flower/.test(q)) {
    const procurement = buildProcurement(dueRows(db, tomorrow).map(row => row.assigned), loadFlowers(db));
    if (procurement.length === 0) return `Nothing auto-assigned to buy for ${tomorrow} yet — say "send sheet" and check the Procurement tab.`;
    return `🛒 To buy for ${tomorrow}:\n` +
      procurement.map(line => `${line.flower}: ${line.bunchesToBuy} bunches (~₹${line.estimatedCost})`).join('\n');
  }
  if (/pending|collect|payment|due amount|paisa|money/.test(q)) {
    return `💰 ₹${pendingCollectionsTotal(db)} pending collection across active subscriptions.`;
  }
  if (/renew/.test(q)) {
    return `🔁 ${renewalsDue(db, today).length} renewals due.`;
  }
  return `🤖 I couldn't work that one out. Try asking about deliveries, stock, pending payments or renewals — or say "send sheet" for the delivery sheet.`;
}

export interface GroupAssistantOptions {
  db: BusinessDb;
  sender: MessageSender;
  groupJid: string;
  ollama?: OllamaClient;
  localModel?: LocalOllama;
  /** Cloud LLM. When set, questions are refined and answered with read-only tools. */
  provider?: LLMProvider;
  delSheetDir?: string;
  today?: () => string;
  /** Overrides GROUP_POSTING_PAUSED (tests). */
  groupPostingPaused?: boolean;
}

export class GroupAssistant {
  private busy = false;
  private readonly today: () => string;

  constructor(private readonly options: GroupAssistantOptions) {
    this.today = options.today ?? todayIST;
  }

  async handle(
    participant: string,
    text: string,
    metadata: GroupMessageMetadata & { receivedAt?: string } = {}
  ): Promise<void> {
    const { db, sender, groupJid } = this.options;
    const today = this.today();
    const route = routeGroupMessage(text, today);

    if (route.kind === 'UPDATE') {
      // Strip the Bot prefix so the nightly classifier sees the bare instruction.
      insertGroupMessage(
        db,
        participant,
        text.trim().replace(BOT_CALL, '').trim(),
        metadata.receivedAt ?? new Date().toISOString(),
        metadata
      );
      // Refresh existing local drafts after late follow-ups; preserve every
      // previous workbook and keep WhatsApp's silent-listener behavior intact.
      if (parseFollowUpList(text).length && this.options.delSheetDir) {
        for (const date of [today, addDays(today, 1)]) {
          const file = path.join(this.options.delSheetDir, `del-sheet-${date}.xlsx`);
          if (!fs.existsSync(file)) continue;
          try {
            const archive = path.join(this.options.delSheetDir, 'sheet-history');
            fs.mkdirSync(archive, { recursive: true });
            fs.copyFileSync(file, path.join(archive, `${path.basename(file, '.xlsx')}-${Date.now()}-${randomUUID()}.xlsx`), fs.constants.COPYFILE_EXCL);
            writeDelSheetDetailed(db, date, file);
          } catch (error) {
            logger.error({ error, file }, 'Follow-up saved, but local sheet refresh failed');
          }
        }
      }
      return;
    }

    if (this.options.groupPostingPaused ?? GROUP_POSTING_PAUSED) {
      // Silent listener: keep the call for the record, never reply. Marked
      // processed so it doesn't land in Review; the owner console answers instead.
      const receivedAt = metadata.receivedAt ?? new Date().toISOString();
      const id = insertGroupMessage(db, participant, text.trim(), receivedAt, metadata);
      db.prepare(`UPDATE group_messages SET processed_at = ? WHERE id = ?`).run(receivedAt, id);
      logger.info({ participant, route: route.kind }, 'Group bot call stored without reply: group posting is paused');
      return;
    }

    try {
      if (route.kind === 'SHEET_REQUEST') {
        await this.sendSheet(route.date, today);
      } else {
        await sender.sendMessage(groupJid, await this.answer(text, today));
      }
    } catch (error) {
      logger.error({ error, participant, text }, 'Group assistant failed');
      await sender.sendMessage(groupJid, '⚠️ Something went wrong handling that — please try again.');
    }
  }

  async answer(question: string, today: string): Promise<string> {
    return (await this.answerDetailed(question, today)).answer;
  }

  async answerDetailed(question: string, today: string, history: readonly string[] = []): Promise<OwnerAnswer> {
    const result = await this.answerDetailedRaw(question, today, history);
    if (!result.sources?.length || result.draft !== undefined) return result;
    const freshness = getSourceFreshness(this.options.db, today);
    const warnings = [...new Set([...(result.warnings ?? []), ...freshness.warnings])];
    const visible = freshness.warnings.filter(warning => !warning.startsWith('Source dates describe'));
    const sourceStatus = `Source status as of ${today}: latest chat ${freshness.groupMessages.latestReceivedAt ?? 'unavailable'}; feedback/log ${freshness.deliveryLog.latestDate ?? 'unavailable'}.`;
    return { ...result, dataAsOf: today, warnings,
      answer: `${result.answer}\n\n${sourceStatus}${visible.length ? '\n' + visible.join('\n') : ''}\nStored-source dates do not prove complete synchronization.` };
  }

  private async answerDetailedRaw(question: string, today: string, history: readonly string[] = []): Promise<OwnerAnswer> {
    const { db, localModel, provider } = this.options;
    const preview = /^\s*preview\s*:[ \t]?([\s\S]*)$/i.exec(question);
    if (preview) {
      if (!preview[1].trim()) return { mode: 'preview', answer: 'Paste the original staff update after “Preview:”.' };
      return previewGroupUpdate(db, preview[1], today);
    }

    const term = answerBusinessTermQuestion({ db, today }, question);
    if (term) return term;
    const evidence = answerEvidenceQuestion({ db, today }, question, history);
    if (evidence) return evidence;

    if (isStaffInstruction(question)) return previewGroupUpdate(db, question, today);

    let mode = 'local-tools';
    if (localModel) {
      try {
        return await answerLocalQuestion(localModel, { db, today }, question, history);
      } catch (error) {
        // The inference service can be installed or restarted while the dashboard is running.
        if (!(error instanceof LocalOllamaError)) throw error;
        logger.warn({ reason: error.kind }, 'Local agent could not complete this lookup');
        mode = `local-tools (Ollama fallback: ${error.kind})`;
      }
    } else if (provider) {
      try {
        return { answer: await answerQuestion({ provider, db, today }, question), mode: `cloud (${provider.name})` };
      } catch (error) {
        logger.warn({ provider: provider.name }, 'Cloud Q&A failed — falling back to local answering');
      }
    }

    const local = answerWithLocalToolDetails({ db, today }, question);
    return {
      answer: local?.answer ?? 'I couldn’t resolve that question with the available lookups. Try asking who owes the most or how many deliveries are due tomorrow.',
      mode,
      ...(local?.source ? { sources: [local.source] } : {})
    };
  }

  /**
   * Applies everything staged so far, then generates and sends the sheet, so an
   * afternoon "send sheet" reflects the morning's group chatter, the same as the
   * nightly run would. Escalations surface immediately because the nightly
   * summary will not re-report messages processed here.
   */
  private async sendSheet(date: string, today: string): Promise<void> {
    const { db, sender, groupJid, ollama, delSheetDir } = this.options;
    if (this.busy) {
      await sender.sendMessage(groupJid, '⏳ Already preparing a sheet — one moment.');
      return;
    }
    this.busy = true;
    try {
      const result = await processGroupMessages(db, today, ollama);
      const outPath = `${delSheetDir ?? './data'}/del-sheet-${date}.xlsx`;
      const sheet = writeDelSheetDetailed(db, date, outPath);

      if (result.processed > 0) {
        await sender.sendMessage(groupJid, formatGroupSummary(result, today));
      }

      const caption = `${assistedReviewEnabled(db) ? 'DRAFT — review required. ' : ''}📋 Delivery sheet for ${date} — ${sheet.rows} rows, ${sheet.autoAssigned} auto-assigned` +
        (sheet.manual.length > 0 ? `, ${sheet.manual.length} manual (see Procurement tab)` : '');
      if (sender.sendDocument) {
        const sent = await sender.sendDocument(groupJid, outPath, caption);
        if (!sent) await sender.sendMessage(groupJid, `${caption}\n(⚠️ file send failed — it is saved at ${outPath})`);
      } else {
        await sender.sendMessage(groupJid, `${caption}\n→ ${outPath}`);
      }
    } finally {
      this.busy = false;
    }
  }
}
