import { sheetWarnings } from './sheetWarnings';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { BusinessDb } from './db';
import { applyInstruction, CustomerRecord } from './actions';
import { parseFollowUpList, exactFollowUpCustomers, deliveryFollowUps, requiresDispatchReview } from './deliveryFollowUps';
import { loadFlowers } from './assignment';
import { dueRows, writeDelSheetDetailed } from './delSheet';
import { Instruction, hasScheduleDateQualifier } from './instructions';
import { operationSnapshot } from './assistedOperations';
import { appendReviewedChangeSheets } from './reviewedChangeSheets';

export function validDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000') ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error('Choose a valid date');
  return value;
}
export function assistedReviewEnabled(db: BusinessDb): boolean {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workflow_settings'").get()) return false;
  return Boolean(db.prepare("SELECT 1 FROM workflow_settings WHERE key='assisted_review' AND value='1'").get());
}
export function enableAssistedReview(db: BusinessDb): void {
  db.prepare("INSERT OR REPLACE INTO workflow_settings(key,value) VALUES ('assisted_review','1')").run();
}

/** Intake never mutates business records. Each source line has one durable
 * proposal, even after retries, quoted replies, or a sheet revision. */
export function stageDeliveryProposals(db: BusinessDb, date: string): number {
  validDate(date);
  return db.transaction(() => {
    const messages = db.prepare('SELECT * FROM group_messages WHERE processed_at IS NULL ORDER BY received_at,id').all() as Array<{ id: number; message_text: string; received_at: string; reply_to_external_id: string }>;
    for (const message of messages) {
      const lines = message.message_text.split(/\r?\n/);
      const list = parseFollowUpList(message.message_text);
      const consumed = new Set<number>();
      const entries: Array<{ text: string; name: string; action: string; weeks: number; lineNumber: number }> = [];
      // Quoted instructions require reviewing every source line in its original context.
      // Headers count as consumed only when a parsed entry actually belongs to them.
      if (!message.reply_to_external_id) {
        for (const entry of list) {
          consumed.add(entry.lineNumber);
          consumed.add(entry.sectionLineNumber);
          entries.push({ text: `${entry.section}: ${entry.instruction}`, name: entry.name,
            action: /^hdtnp$/i.test(entry.section) ? (entry.name === entry.instruction ? 'HOLD' : 'REVIEW')
              : requiresDispatchReview(`${entry.section}: ${entry.instruction}`) ? 'REVIEW' : 'NOTE',
            weeks: 1, lineNumber: entry.lineNumber });
        }
      }
      // A recognized list must never hide surrounding instructions or an empty section.
      lines.forEach((line, lineNumber) => {
        if (line.trim() && !consumed.has(lineNumber)) entries.push({ text: line, name: '', action: 'REVIEW', weeks: 1, lineNumber });
      });
      entries.sort((a, b) => a.lineNumber - b.lineNumber);
      if (!list.length && entries.length === 1 && !message.reply_to_external_id) {
        const simple = message.message_text.trim().match(/^(hold|resume)\s+([\p{L} .'’-]+)$/iu);
        const skip = message.message_text.trim().match(/^skip\s+(one|two|three|four|[1-9])\s+weeks?\s+for\s+([\p{L} .'’-]+)$/iu);
        if (simple) Object.assign(entries[0], { name: simple[2], action: simple[1].toUpperCase() });
        if (skip) Object.assign(entries[0], { name: skip[2], action: 'SKIP', weeks: ({one:1,two:2,three:3,four:4} as Record<string,number>)[skip[1].toLowerCase()] ?? Number(skip[1]) });
      }
      entries.forEach(entry => {
        const matches = entry.name ? exactFollowUpCustomers(db, entry.name) : [];
        db.prepare(`INSERT OR IGNORE INTO delivery_proposals(message_id,line_number,source_text,customer_id,suggested_name,action,effective_date,weeks,note)
          VALUES (?,?,?,?,?,?,?,?,?)`).run(message.id, entry.lineNumber, entry.text, matches.length === 1 ? matches[0].id : '', entry.name,
            message.reply_to_external_id ? 'REVIEW' : entry.action, date, entry.weeks, entry.action === 'NOTE' ? entry.text : '');
      });
      db.prepare("UPDATE group_messages SET processed_at=? WHERE id=?").run(new Date().toISOString(), message.id);
      db.prepare(`INSERT INTO group_update_log(message_id,classification,action_taken,escalated,escalation_reason,created_at)
        VALUES (?,'UNCLEAR','Staged for assisted review',1,'Review individual proposals in Prepare sheet',?)`).run(message.id,new Date().toISOString());
    }
    return messages.length;
  })();
}

export interface ProposalDecision {
  decision: 'APPLY' | 'IGNORE'; customerId?: string; action?: string;
  effectiveDate?: string; weeks?: number; note?: string; reason?: string;
}

function unrepresentedScheduleDates(text: string): boolean {
  const statementNeedsReview = (statement: string): boolean => {
    const verb = statement.match(/\b(hold|hdtnp|skip|resume|restart|start|no delivery|do not send|don'?t send)\b/i)?.[1].toLowerCase();
    if (!verb) return false;
    const skip = statement.trim().match(/^skip\s+(one|two|three|four|[1-9])\s+weeks?\s+for\s+([\p{L} .'’-]+)$/iu);
    return hasScheduleDateQualifier(skip ? skip[2] : statement, verb === 'hdtnp' ? 'hold' : verb);
  };
  const list = parseFollowUpList(text);
  // Preserve list section scope: "Today timing" for another customer is not a
  // finite constraint on every HDTNP entry. Each entry retains its own heading.
  if (list.length) {
    const lines = text.split(/\r?\n/);
    if (list.some(entry => statementNeedsReview(`${entry.section}: ${entry.instruction}`)) || lines.some(statementNeedsReview)) return true;
    const hasScheduleList = list.some(entry => /\b(?:hdtnp|hold|skip|resume)\b/i.test(`${entry.section}: ${entry.instruction}`));
    const consumed = new Set(list.flatMap(entry => [entry.lineNumber, entry.sectionLineNumber]));
    // A detached date after a paragraph break still constrains the message.
    // It must not become a separate NOTE that releases an undated hold.
    // Payment-before-handover headings already have their own mandatory
    // dispatch review; "before" there is not a date for the preceding hold list.
    return hasScheduleList && lines.some((line, index) => !consumed.has(index)
      && !requiresDispatchReview(line) && hasScheduleDateQualifier(line, 'hold'));
  }
  return statementNeedsReview(text);
}

export function decideProposal(db: BusinessDb, id: number, input: ProposalDecision, today: string): void {
  validDate(today);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Choose a valid proposal');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Choose Confirm or Ignore');
  db.transaction(() => {
    const proposal = db.prepare(`SELECT p.*,m.message_text AS original_message_text,
      (SELECT message_text FROM group_messages parent WHERE m.reply_to_external_id<>'' AND parent.external_message_id=m.reply_to_external_id LIMIT 1) AS quoted_text
      FROM delivery_proposals p JOIN group_messages m ON m.id=p.message_id WHERE p.id=?`).get(id) as any;
    if (!proposal || proposal.status !== 'PENDING') throw new Error('This item has already been handled or no longer exists. Refresh the page.');
    if (!['APPLY','IGNORE'].includes(input.decision)) throw new Error('Choose Confirm or Ignore');
    const reason = String(input.reason ?? '').trim();
    if (!reason || reason.length > 1000) throw new Error('Add a short decision reason of at most 1,000 characters');
    const date = validDate(input.effectiveDate ?? proposal.effective_date);
    const action = input.action ?? proposal.action;
    const customerId = input.customerId ?? proposal.customer_id;
    const note = String(input.note ?? proposal.note).trim();
    const weeks = Number(input.weeks ?? proposal.weeks);
    let before: unknown = null;
    let result: unknown = null;
    if (input.decision === 'APPLY') {
      // Editing the proposed action/note must not erase a date or interval in
      // the original message, its quoted instruction, or a proposal from an older build.
      if ([proposal.source_text, proposal.original_message_text, proposal.quoted_text, note]
        .some(source => typeof source === 'string' && unrepresentedScheduleDates(source))) {
        throw new Error('This dated or finite schedule instruction cannot be represented by these confirmation actions. For a bounded hold, use the dated-hold tool with the verified subscription and inclusive start/end dates. Keep this item pending until the instruction is resolved, then Ignore with the saved operation ID or other checked resolution in the reason. Deferred restarts and past corrections need separate reconciliation.');
      }
      const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(customerId) as CustomerRecord | undefined;
      if (!customer) throw new Error('Select a customer');
      if (!['HOLD','RESUME','SKIP','RESCHEDULE','NOTE'].includes(action)) throw new Error('Choose a supported action; incomplete orders must be handled separately');
      before = { customer, subscriptions: db.prepare('SELECT * FROM subscriptions WHERE customer_id=?').all(customerId) };
      if (action === 'NOTE') {
        // Also protect proposals staged by older builds. Changing the action or
        // note text must not erase the condition preserved in the source.
        if (requiresDispatchReview(proposal.source_text) || requiresDispatchReview(note)) {
          throw new Error('Resolve the delivery condition explicitly; it cannot be confirmed as an ordinary note. Confirm the appropriate schedule action, or Ignore with a reason explaining the evidence and resolution.');
        }
        if (!note || note.length > 2000) throw new Error('Add a delivery instruction of at most 2,000 characters');
        db.prepare('INSERT INTO delivery_notes(proposal_id,customer_id,date,note) VALUES(?,?,?,?)').run(id,customerId,date,note);
        result = { note, date };
      } else {
        const subscriptions = db.prepare("SELECT id FROM subscriptions WHERE customer_id=? AND status IN ('ACTIVE','HOLD')").all(customerId) as Array<{id:number}>;
        if (subscriptions.length !== 1) throw new Error('Expected one active/held subscription. Resolve the customer record first.');
        if (date < today) throw new Error('Past-date schedule corrections require separate reconciliation');
        if (['HOLD','RESUME'].includes(action) && date !== today) throw new Error('Hold and resume take effect today. Set the effective date to today.');
        if (action === 'SKIP' && (!Number.isInteger(weeks) || weeks < 1 || weeks > 12)) throw new Error('Skip duration must be 1–12 weeks');
        const deliveries = db.prepare(`SELECT d.* FROM deliveries d JOIN cycles c ON c.id=d.cycle_id WHERE c.subscription_id=? ORDER BY d.id`).all(subscriptions[0].id) as any[];
        before = { ...(before as object), deliveries };
        if (['SKIP','RESCHEDULE'].includes(action) && !deliveries.some(d => d.status === 'PLANNED' && (d.changed_date || d.planned_date) >= (action === 'SKIP' ? date : today))) throw new Error('No upcoming planned delivery to change');
        const instruction: Instruction = action === 'HOLD' ? {type:'HOLD_INDEFINITE'} : action === 'RESUME' ? {type:'RESUME'} : action === 'SKIP' ? {type:'SKIP',weeks} : {type:'RESCHEDULE_NEXT',date};
        result = applyInstruction(db,customer,instruction,action === 'SKIP' ? date : today);
      }
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE delivery_proposals SET status=?,customer_id=?,action=?,effective_date=?,weeks=?,note=?,decision_reason=?,decided_at=? WHERE id=?`)
      .run(input.decision === 'APPLY' ? 'APPLIED' : 'IGNORED',customerId,action,date,weeks,note,reason,now,id);
    db.prepare(`INSERT INTO group_corrections(message_id,correction_type,target_id,before_json,after_json,reason,created_at) VALUES (?,'PROPOSAL_DECISION',?,?,?,?,?)`)
      .run(proposal.message_id,customerId,JSON.stringify({proposal,before}),JSON.stringify({decision:input.decision,action,date,result}),reason,now);
    if (!db.prepare("SELECT 1 FROM delivery_proposals WHERE message_id=? AND status='PENDING'").get(proposal.message_id)) {
      db.prepare('UPDATE group_update_log SET resolved_at=? WHERE message_id=? AND resolved_at IS NULL').run(now,proposal.message_id);
    }
  })();
}

export function preparationSnapshot(db: BusinessDb, date: string) {
  validDate(date);
  const rows = dueRows(db,date);
  const blockers = sheetWarnings(db,date,rows);
  // Earlier unresolved instructions can still affect this date; don't hide them.
  const proposals = db.prepare(`SELECT p.*,m.message_text,m.received_at,m.reply_to_external_id,
    (SELECT message_text FROM group_messages parent WHERE m.reply_to_external_id<>'' AND parent.external_message_id=m.reply_to_external_id LIMIT 1) quoted_text
    FROM delivery_proposals p JOIN group_messages m ON m.id=p.message_id WHERE p.effective_date<=? ORDER BY p.id`).all(date) as any[];
  for (const proposal of proposals) proposal.requiresDispatchReview = requiresDispatchReview(proposal.source_text) || requiresDispatchReview(proposal.note);
  const pending = proposals.filter(p => p.status === 'PENDING').length;
  const unprocessed = db.prepare('SELECT id,message_text,received_at FROM group_messages WHERE processed_at IS NULL ORDER BY id').all();
  // Old escalations have no per-line proposals. They remain review obligations;
  // an unknown effective date must not hide them from a later dispatch plan.
  const legacyReviewItems = db.prepare(`SELECT l.id,l.message_id,l.escalation_reason FROM group_update_log l
    WHERE l.escalated=1 AND (l.resolved_at IS NULL OR trim(l.resolved_at)='')
      AND NOT EXISTS (SELECT 1 FROM delivery_proposals p WHERE p.message_id=l.message_id)
    ORDER BY l.id`).all();
  // Workbook procurement and verbatim follow-up tabs also belong to the reviewed version.
  const flowers = loadFlowers(db).sort((a, b) => a.name.localeCompare(b.name));
  const followUps = deliveryFollowUps(db, date);
  // Future intervals and no-row changes are still part of what was reviewed.
  // Hash the complete ledger, not the paginated recent-history display.
  const operations = operationSnapshot(db);
  const token = crypto.createHash('sha256').update(JSON.stringify({date,rows,blockers,proposals,unprocessed,legacyReviewItems,flowers,followUps,operations})).digest('hex');
  const versions = db.prepare('SELECT id,version,created_at,input_token FROM sheet_versions WHERE date=? ORDER BY version DESC').all(date);
  return {date,rows,blockers,proposals,pending,unprocessed:unprocessed.length,legacyReviews:legacyReviewItems.length,token,versions};
}

export function finalizeSheet(db: BusinessDb, date: string, expectedToken: string): number {
  return db.transaction(() => {
    const snapshot = preparationSnapshot(db,date);
    if (snapshot.token !== expectedToken) throw new Error('The draft changed. Refresh and review it before finalizing.');
    if (snapshot.pending || snapshot.unprocessed) throw new Error('Review all pending instructions before finalizing');
    if (snapshot.legacyReviews) throw new Error('Resolve legacy review items in the owner console Review queue before finalizing');
    if (snapshot.blockers.length) throw new Error('Correct the draft before finalizing. ' + snapshot.blockers[0]);
    const existing = db.prepare('SELECT id FROM sheet_versions WHERE date=? AND input_token=?').get(date,expectedToken) as {id:number}|undefined;
    if (existing) return existing.id;
    const version = (db.prepare('SELECT coalesce(max(version),0)+1 n FROM sheet_versions WHERE date=?').get(date) as {n:number}).n;
    const temp = fs.mkdtempSync(path.join(os.tmpdir(),'bmf-final-'));
    try {
      const file = path.join(temp,'sheet.xlsx');
      writeDelSheetDetailed(db,date,file);
      const wb = XLSX.readFile(file);
      const statusSheet = XLSX.utils.aoa_to_sheet([
        ['FINAL delivery plan',date],['Version',version],['Confirmed at',new Date().toISOString()],
        ['This is a dispatch plan, not confirmation of delivery or payment.'],
        ['Later changes require a new reviewed version.']
      ]);
      if (wb.Sheets.Status) wb.Sheets.Status = statusSheet;
      else XLSX.utils.book_append_sheet(wb,statusSheet,'Status');
      appendReviewedChangeSheets(db,wb);
      const bytes = XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
      return Number(db.prepare('INSERT INTO sheet_versions(date,version,created_at,input_token,rows_json,workbook) VALUES(?,?,?,?,?,?)')
        .run(date,version,new Date().toISOString(),expectedToken,JSON.stringify(snapshot.rows),bytes).lastInsertRowid);
    } finally { fs.rmSync(temp,{recursive:true,force:true}); }
  })();
}
