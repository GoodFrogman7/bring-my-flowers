import { randomUUID } from 'crypto';
import type { IncomingGroupDocument } from '../bot/whatsapp';
import { BusinessDb } from './db';

/**
 * Preserve a document notification as evidence requiring manual review. Declared
 * hashes/lengths are sender metadata, not verification of downloaded bytes.
 * Captions cannot enter customer/order parsers through this path.
 */
export function retainGroupDocument(db: BusinessDb, document: IncomingGroupDocument): number | null {
  if (!document.groupJid.endsWith('@g.us')) throw new Error('Document intake requires a group JID');
  if (!Number.isFinite(Date.parse(document.receivedAt))) throw new Error('Document timestamp is invalid');
  return db.transaction(() => {
    // Real Baileys records have message IDs. If one is missing, retain a separate
    // review item and explicitly mark it unidentified rather than silently drop
    // or incorrectly deduplicate distinct documents with similar metadata.
    const key = document.externalMessageId || `unidentified:${randomUUID()}`;
    if (document.externalMessageId) {
      const existing = db.prepare('SELECT message_id FROM group_documents WHERE group_jid=? AND document_key=?')
        .get(document.groupJid, key) as { message_id: number | null } | undefined;
      if (existing) return existing.message_id;
    }
    const capturedAt = new Date().toISOString();
    const text = [
      '[Document notification — manual review required; file not downloaded or imported]',
      `Filename: ${document.filename || '(missing)'}`,
      `MIME: ${document.mimetype || '(missing)'}`,
      `Declared size: ${document.declaredSizeBytes || '(unknown)'} bytes`,
      `Declared SHA-256: ${document.declaredSha256 || '(unknown; bytes unverified)'}`,
      `Source: ${document.fromMe ? 'own posted document' : 'group participant document'}`,
      `Timestamp source: ${document.timestampSource}`,
      ...(!document.externalMessageId ? ['Message ID missing; this item cannot be reliably deduplicated.'] : []),
      ...(document.caption ? ['Unreviewed caption:', document.caption] : [])
    ].join('\n');
    // Mark consumed by metadata intake, but leave an unresolved review obligation.
    // The regular nightly parser must not interpret the caption as instructions.
    // Own documents are provenance only: creating an incoming review obligation
    // for each bot-generated final sheet would create a finalize/review loop.
    const messageId = document.fromMe ? null : Number(db.prepare(`INSERT INTO group_messages
      (participant,message_text,received_at,external_message_id,reply_to_external_id,processed_at)
      VALUES(?,?,?,?,?,?)`).run(document.participant,text,document.receivedAt,
        document.externalMessageId,document.replyToExternalId,capturedAt).lastInsertRowid);
    db.prepare(`INSERT INTO group_documents
      (message_id,group_jid,document_key,external_message_id,participant,from_me,received_at,timestamp_source,
       reply_to_external_id,filename,mimetype,declared_size_bytes,declared_sha256,caption,captured_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(messageId,document.groupJid,key,document.externalMessageId,
        document.participant,document.fromMe?1:0,document.receivedAt,document.timestampSource,
        document.replyToExternalId,document.filename,document.mimetype,document.declaredSizeBytes,
        document.declaredSha256,document.caption,capturedAt);
    if (messageId !== null) db.prepare(`INSERT INTO group_update_log
      (message_id,classification,action_taken,escalated,escalation_reason,created_at)
      VALUES(?,'UNCLEAR','Document metadata retained; no download, import or customer change',1,?,?)`)
      .run(messageId,'Inspect the original document and confirm its date, author and revision before resolving. Filename/caption does not prove final approval, payment or delivery.',capturedAt);
    return messageId;
  })();
}
