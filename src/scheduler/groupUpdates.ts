import * as cron from 'node-cron';
import { BusinessDb } from '../business/db';
import { MessageSender } from '../bot/messageSender';
import { OllamaClient } from '../llm/ollama';
import { processGroupMessages, formatGroupSummary } from '../business/groupUpdates';
import { writeDelSheetDetailed } from '../business/delSheet';
import { GROUP_POSTING_PAUSED } from '../bot/groupSilence';
import { autoRenewDueSubscriptions, flagDormantForReview } from '../business/renewal';
import { todayIST, addDays, BUSINESS_TZ, cronFor } from '../business/dates';
import { envFlag } from '../utils/config';
import logger from '../utils/logger';
import { assistedReviewEnabled } from '../business/preparation';

export interface GroupUpdatesOptions {
  db: BusinessDb;
  /** Optional: dashboard-first mode has no outbound messaging transport. */
  sender?: MessageSender;
  /** Optional: only the Baileys Updates-group adapter needs a group JID. */
  groupJid?: string;
  ollama?: OllamaClient;
  /** Where the delivery .xlsx is written. Defaults to ./data. */
  delSheetDir?: string;
  /** HH:mm IST — after the day's group chatter, before staff pull tomorrow's sheet. */
  processTime?: string;
  /** Owner numbers for personal sheet DMs. Only used when OWNER_SHEET_DM=1. */
  ownerDm?: string[];
  /** Overrides GROUP_POSTING_PAUSED (tests). */
  groupPostingPaused?: boolean;
  /** Business date as YYYY-MM-DD. Defaults to today in IST. */
  today?: () => string;
}

export interface BusinessOpsRunResult {
  processed: number;
  oneOffOrders: number;
  customerUpdates: number;
  notes: number;
  escalated: Array<{ text: string; reason: string }>;
  autoRenewed: number;
  autoRenewFlagged: number;
  tomorrow: string;
  sheetRows: number;
  sheetPath: string;
}

/** Personal sheet DMs are off unless OWNER_SHEET_DM is explicitly enabled. */
export function ownerSheetDmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return envFlag(env.OWNER_SHEET_DM);
}

/**
 * Whether the nightly .xlsx is posted to the Updates group. Never while group
 * posting is paused; otherwise on by default, and GROUP_SHEET_SEND=0 turns it off.
 */
export function groupSheetSendEnabled(
  env: NodeJS.ProcessEnv = process.env,
  paused: boolean = GROUP_POSTING_PAUSED
): boolean {
  if (paused) return false;
  return env.GROUP_SHEET_SEND === undefined || envFlag(env.GROUP_SHEET_SEND);
}

/**
 * Nightly auto-summary text in the Updates group. Never while group posting is
 * paused; otherwise off unless GROUP_NIGHTLY_SUMMARY=1.
 */
export function groupNightlySummaryEnabled(
  env: NodeJS.ProcessEnv = process.env,
  paused: boolean = GROUP_POSTING_PAUSED
): boolean {
  return !paused && envFlag(env.GROUP_NIGHTLY_SUMMARY);
}

/**
 * Nightly business job: apply staged staff messages, regenerate tomorrow's
 * delivery sheet on disk for the owner dashboard, and optionally post the
 * .xlsx to the Updates group. On-demand "Bot, send sheet" is answered live by
 * GroupAssistant instead.
 */
export class GroupUpdatesScheduler {
  private job: cron.ScheduledTask | null = null;
  private today: () => string;

  constructor(private options: GroupUpdatesOptions) {
    this.today = options.today ?? todayIST;
  }

  start(): void {
    const processTime = this.options.processTime || '21:30';
    this.job = cron.schedule(cronFor(processTime), async () => {
      logger.info('Group-updates processing triggered');
      await this.runOnce();
    }, { timezone: BUSINESS_TZ });
    logger.info({ processTime, timezone: BUSINESS_TZ }, 'Group updates scheduler started');
  }

  stop(): void {
    this.job?.stop();
    this.job = null;
    logger.info('Group updates scheduler stopped');
  }

  async runOnce(): Promise<BusinessOpsRunResult> {
    const { db, sender, groupJid, ollama, delSheetDir, ownerDm } = this.options;
    const paused = this.options.groupPostingPaused ?? GROUP_POSTING_PAUSED;
    const assisted = assistedReviewEnabled(db);
    const groupSheetSend = !assisted && Boolean(sender && groupJid) && groupSheetSendEnabled(process.env, paused);
    const groupSummary = !assisted && Boolean(sender && groupJid) && groupNightlySummaryEnabled(process.env, paused);
    const today = this.today();
    const tomorrow = addDays(today, 1);

    const result = await processGroupMessages(db, today, ollama);

    // Customers almost never text "renew", so due subscriptions are extended
    // here. Without this they silently drop off the sheet when a cycle ends.
    const renewal = assisted ? { renewed: [], flagged: [] } : autoRenewDueSubscriptions(db, today);
    if (renewal.flagged.length > 0) {
      const newlyFlagged = flagDormantForReview(db, renewal.flagged, new Date().toISOString());
      logger.warn(
        { flagged: renewal.flagged.length, newlyFlagged },
        'Subscriptions dormant beyond the auto-renew window — surfaced on the dashboard Review queue'
      );
    }

    const outPath = `${delSheetDir ?? './data'}/del-sheet-${tomorrow}.xlsx`;
    const sheet = writeDelSheetDetailed(db, tomorrow, outPath);

    const caption = `${assisted ? 'DRAFT — review required. ' : ''}Delivery sheet for ${tomorrow} — ${sheet.rows} rows, ${sheet.autoAssigned} auto-assigned` +
      (sheet.manual.length > 0 ? `, ${sheet.manual.length} manual (see Procurement tab)` : '');

    if (sender && groupJid && groupSummary) {
      await sender.sendMessage(groupJid, formatGroupSummary(result, today));
    }

    if (sender && groupJid && groupSheetSend) {
      if (sender.sendDocument) {
        const sent = await sender.sendDocument(groupJid, outPath, caption);
        if (!sent) await sender.sendMessage(groupJid, `${caption}\n(file send failed — saved at ${outPath})`);
      } else {
        await sender.sendMessage(groupJid, `${caption}\n→ ${outPath}`);
      }
    }

    const dmOwners = !assisted && sender && ownerSheetDmEnabled() ? (ownerDm ?? []) : [];
    if (sender?.sendDocument) {
      for (const owner of dmOwners) {
        const sent = await sender.sendDocument(owner, outPath, caption);
        if (!sent) logger.error({ owner, outPath }, 'Failed to DM nightly sheet to owner');
      }
    }

    logger.info({
      ...result,
      escalated: result.escalated.length,
      autoRenewed: renewal.renewed.length,
      autoRenewFlagged: renewal.flagged.length,
      sheetRows: sheet.rows,
      sheetPath: outPath,
      groupSheetSend,
      groupNightlySummary: groupSummary,
      ownerDm: dmOwners.length
    }, 'Group updates run complete (sheet on disk for dashboard)');

    return {
      ...result,
      autoRenewed: renewal.renewed.length,
      autoRenewFlagged: renewal.flagged.length,
      tomorrow,
      sheetRows: sheet.rows,
      sheetPath: outPath
    };
  }
}
