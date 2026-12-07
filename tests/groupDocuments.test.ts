import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, BusinessDb } from '../src/business/db';
import { retainGroupDocument } from '../src/business/groupDocuments';
import { IncomingGroupDocument, WhatsAppBot } from '../src/bot/whatsapp';
import { finalizeSheet, preparationSnapshot } from '../src/business/preparation';
import { processGroupMessages } from '../src/business/groupUpdates';

const GROUP = '120363000000000001@g.us';
let db: BusinessDb;
beforeEach(() => { db = openDb(':memory:', {dataMigrations:false}); });
afterEach(() => { db.close(); });

function document(overrides: Partial<IncomingGroupDocument> = {}): IncomingGroupDocument {
  return {groupJid:GROUP,externalMessageId:'document-1',participant:'staff@s.whatsapp.net',fromMe:false,
    receivedAt:'2026-12-07T06:30:00.000Z',timestampSource:'message_timestamp',replyToExternalId:'earlier-plan',
    filename:'7th Dec revised.xlsx',mimetype:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    declaredSizeBytes:'98111',declaredSha256:'a'.repeat(64),caption:'Hold Alice',...overrides};
}

describe('document metadata intake', () => {
  it('retains one review obligation, never interprets the caption, and blocks finalization', async () => {
    db.prepare("INSERT INTO customers(id,name) VALUES('1','Alice')").run();
    db.prepare("INSERT INTO subscriptions(customer_id,package_name,pack_amount,frequency,day,status) VALUES('1','Bliss',1450,'WEEKLY','Monday','ACTIVE')").run();
    const id=retainGroupDocument(db,document());
    expect(db.prepare('SELECT * FROM group_documents').get()).toMatchObject({message_id:id,filename:'7th Dec revised.xlsx',reply_to_external_id:'earlier-plan',declared_size_bytes:'98111'});
    expect(db.prepare('SELECT processed_at FROM group_messages WHERE id=?').get(id)).toHaveProperty('processed_at',expect.any(String));
    expect(db.prepare('SELECT escalated,resolved_at FROM group_update_log WHERE message_id=?').get(id)).toEqual({escalated:1,resolved_at:null});
    await processGroupMessages(db,'2026-12-07');
    expect(db.prepare('SELECT status FROM subscriptions').get()).toEqual({status:'ACTIVE'});
    expect(db.prepare('SELECT COUNT(*) n FROM one_time_orders').get()).toEqual({n:0});
    const snapshot=preparationSnapshot(db,'2026-12-07');
    expect(snapshot).toMatchObject({unprocessed:0,pending:0,legacyReviews:1});
    expect(()=>finalizeSheet(db,'2026-12-07',snapshot.token)).toThrow('Resolve legacy review items');
  });

  it('deduplicates group/message retries without overwriting first metadata, but keeps separate IDs and groups', () => {
    const id=retainGroupDocument(db,document());
    expect(retainGroupDocument(db,document({filename:'changed.xlsx',caption:'Resume Alice'}))).toBe(id);
    expect(db.prepare('SELECT filename,caption FROM group_documents WHERE message_id=?').get(id)).toEqual({filename:'7th Dec revised.xlsx',caption:'Hold Alice'});
    retainGroupDocument(db,document({externalMessageId:'document-2'}));
    retainGroupDocument(db,document({groupJid:'120363000000000002@g.us'}));
    expect(db.prepare('SELECT COUNT(*) n FROM group_documents').get()).toEqual({n:3});
    expect(db.prepare('SELECT COUNT(*) n FROM group_update_log').get()).toEqual({n:3});
  });

  it('keeps unidentified notifications as separate review items and rolls back a failed metadata insert', () => {
    retainGroupDocument(db,document({externalMessageId:''}));
    retainGroupDocument(db,document({externalMessageId:''}));
    expect(db.prepare('SELECT COUNT(*) n FROM group_documents').get()).toEqual({n:2});
    db.exec("CREATE TRIGGER reject_document BEFORE INSERT ON group_documents BEGIN SELECT RAISE(ABORT,'reject'); END;");
    expect(()=>retainGroupDocument(db,document())).toThrow('reject');
    expect(db.prepare('SELECT COUNT(*) n FROM group_messages').get()).toEqual({n:2});
  });
});

describe('Baileys document wire path', () => {
  function harness() {
    const bot=new WhatsAppBot('unused-session',5000,10,GROUP);
    const text=vi.fn(async()=>{});const documents=vi.fn(async(d:IncomingGroupDocument)=>{retainGroupDocument(db,d);});
    const send=vi.fn();bot.onGroupMessage(text);bot.onGroupDocument(documents);
    Object.assign(bot,{sock:{sendMessage:send},connected:true});
    const receive=(message:unknown)=>(bot as unknown as {handleIncomingMessage(m:unknown):Promise<void>}).handleIncomingMessage(message);
    return {receive,text,documents,send};
  }
  function wire(overrides:Record<string,unknown>={}) {
    return {key:{remoteJid:GROUP,id:'wire-doc',participant:'staff@s.whatsapp.net',fromMe:false},messageTimestamp:1796625000,
      message:{documentMessage:{fileName:'plan.xlsx',mimetype:'application/xlsx',fileLength:123,
        fileSha256:Buffer.alloc(32,7),caption:'Hold Alice',contextInfo:{stanzaId:'older'},
        url:'https://example.invalid/private',mediaKey:Buffer.alloc(32,9)}},...overrides};
  }

  it('captures direct documents without routing caption to text handlers or sending/downloading media', async () => {
    const h=harness();await h.receive(wire());await h.receive(wire());
    expect(h.text).not.toHaveBeenCalled();expect(h.send).not.toHaveBeenCalled();
    const row=db.prepare('SELECT * FROM group_documents').get() as Record<string,unknown>;
    expect(row).toMatchObject({filename:'plan.xlsx',declared_size_bytes:'123',declared_sha256:'07'.repeat(32),caption:'Hold Alice',reply_to_external_id:'older'});
    expect(JSON.stringify(row)).not.toMatch(/private|mediaKey|example\.invalid/);
    expect(db.prepare('SELECT COUNT(*) n FROM group_documents').get()).toEqual({n:1});
  });

  it('handles caption/ephemeral wrappers and own posted documents while retaining timestamp provenance', async () => {
    const h=harness();const original=wire();
    await h.receive(wire({key:{remoteJid:GROUP,id:'own',fromMe:true},messageTimestamp:0,
      message:{ephemeralMessage:{message:{documentWithCaptionMessage:{message:original.message}}}}}));
    expect(h.documents).toHaveBeenCalledOnce();
    expect(db.prepare('SELECT from_me,timestamp_source FROM group_documents').get()).toEqual({from_me:1,timestamp_source:'capture_time_fallback'});
    expect(db.prepare('SELECT COUNT(*) n FROM group_messages').get()).toEqual({n:0});
    expect(db.prepare('SELECT COUNT(*) n FROM group_update_log').get()).toEqual({n:0});
    expect(preparationSnapshot(db,'2026-12-07')).toMatchObject({legacyReviews:0,unprocessed:0,pending:0});
    expect(h.text).not.toHaveBeenCalled();expect(h.send).not.toHaveBeenCalled();
  });

  it('ignores documents outside the allowlisted group and preserves ordinary text delivery', async () => {
    const h=harness();
    await h.receive(wire({key:{remoteJid:'different@g.us',id:'other'}}));
    await h.receive(wire({key:{remoteJid:'private@s.whatsapp.net',id:'private'}}));
    expect(h.documents).not.toHaveBeenCalled();
    await h.receive(wire({message:{conversation:'Hold Alice'}}));
    expect(h.text).toHaveBeenCalledOnce();expect(h.send).not.toHaveBeenCalled();
  });
});
