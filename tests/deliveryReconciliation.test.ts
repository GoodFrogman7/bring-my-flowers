import { describe, it, expect } from 'vitest';
import { openDb } from '../src/business/db';
import { insertGroupMessage, processGroupMessages } from '../src/business/groupUpdates';
import { deliveryFollowUps, parseFollowUpList } from '../src/business/deliveryFollowUps';
import { GroupAssistant } from '../src/business/groupAssistant';
import { writeDelSheetDetailed } from '../src/business/delSheet';
import { enableAssistedReview, decideProposal, preparationSnapshot } from '../src/business/preparation';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as XLSX from 'xlsx';

describe('delivery reconciliation regressions', () => {
  it('applies HDTNP only after human confirmation without holding collection-only or ambiguous customers', async () => {
    const db = openDb(':memory:');
    db.exec(`INSERT INTO customers (id,name) VALUES ('1','Himabindu Kanchan'),('2','Gagan Ahluwalia'),('3','Priya'),('4','Priya'),('5','Hardik Shah');
      INSERT INTO subscriptions (customer_id) VALUES ('1'),('2'),('3'),('4'),('5');
      INSERT INTO cycles (subscription_id,payment_status,collect) VALUES (1,'PENDING',1450);`);
    insertGroupMessage(db, 'staff', '*HDTNP*\nHimabindu Kanchan\nGagan Ahluwalia- ask and send\nPriya\n\nEnsure collection\nHardik Shah', '2026-10-14T16:32:05Z');
    enableAssistedReview(db);
    const result = await processGroupMessages(db, '2026-10-14');
    expect(db.prepare("SELECT customer_id FROM subscriptions WHERE status='HOLD'").all()).toEqual([]);
    const proposals = preparationSnapshot(db, '2026-10-14').proposals;
    expect(proposals[1].action).toBe('REVIEW');
    expect(proposals[2].customer_id).toBe('');
    decideProposal(db, proposals[0].id, { decision: 'APPLY', reason: 'Pooja confirmed customer and hold today' }, '2026-10-14');
    expect(db.prepare("SELECT customer_id FROM subscriptions WHERE status='HOLD'").all()).toEqual([{ customer_id: '1' }]);
    expect(result.escalated).toHaveLength(1);
    expect(db.prepare('SELECT payment_status,collect FROM cycles').get()).toEqual({ payment_status: 'PENDING', collect: 1450 });
    expect((await processGroupMessages(db, '2026-10-14')).processed).toBe(0);
    db.close();
  });
  it('never auto-applies HDTNP in legacy intake mode', async () => {
    const db = openDb(':memory:');
    try {
      db.exec("INSERT INTO customers(id,name) VALUES('1','Himabindu Kanchan'); INSERT INTO subscriptions(customer_id) VALUES('1');");
      insertGroupMessage(db, 'staff', 'HDTNP\nHimabindu Kanchan', '2026-10-14T16:00:00Z');
      const result = await processGroupMessages(db, '2026-10-14');
      expect(result.escalated).toHaveLength(1);
      expect(db.prepare('SELECT status FROM subscriptions').get()).toEqual({ status: 'ACTIVE' });
    } finally { db.close(); }
  });
  it('refreshes an existing local sheet after a late follow-up and preserves the previous file', async () => {
    const db = openDb(':memory:');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmf-followups-'));
    try {
      const file = path.join(dir, 'del-sheet-2026-10-15.xlsx');
      writeDelSheetDetailed(db, '2026-10-15', file);
      const original = fs.readFileSync(file);
      let sends = 0;
      const assistant = new GroupAssistant({ db, delSheetDir: dir, groupJid: 'test', today: () => '2026-10-14',
        sender: { sendMessage: async () => { sends++; return true; } } });
      await assistant.handle('staff', 'Ensure collection\nHardik Shah- cash', { receivedAt: '2026-10-14T17:00:00Z' });
      const wb = XLSX.readFile(file);
      expect(XLSX.utils.sheet_to_csv(wb.Sheets['Staff follow-ups'])).toContain('Hardik Shah- cash');
      const archive = path.join(dir, 'sheet-history');
      expect(fs.readFileSync(path.join(archive, fs.readdirSync(archive)[0]))).toEqual(original);
      expect(sends).toBe(0);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('anchors tomorrow to the message date when the queue runs after midnight', async () => {
    const db = openDb(':memory:');
    insertGroupMessage(db, 'staff', 'Send tomorrow to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies', '2026-10-13T16:00:00Z');
    await processGroupMessages(db, '2026-10-14');
    expect(db.prepare('SELECT delivery_date FROM one_time_orders').get()).toEqual({ delivery_date: '2026-10-14' });
    db.close();
  });

  it('does not replay a message delivered again by WhatsApp', async () => {
    const db = openDb(':memory:');
    const id = insertGroupMessage(db, 'staff', 'hello', '2026-10-13T16:00:00Z', { externalMessageId: 'unique' });
    await processGroupMessages(db, '2026-10-13');
    expect(insertGroupMessage(db, 'staff', 'hello', '2026-10-13T16:00:00Z', { externalMessageId: 'unique' })).toBe(id);
    expect((await processGroupMessages(db, '2026-10-14')).processed).toBe(0);
    db.close();
  });

  it('applies an explicit lowercase skip duration to the whole delivery tail', async () => {
    const db = openDb(':memory:');
    db.exec(`INSERT INTO customers (id,name) VALUES ('1','Mili Sodhi');
      INSERT INTO subscriptions (id,customer_id) VALUES (1,'1');
      INSERT INTO cycles (id,subscription_id) VALUES (1,1);
      INSERT INTO deliveries (cycle_id,seq,planned_date) VALUES (1,1,'2026-10-14'),(1,2,'2026-10-21');`);
    insertGroupMessage(db, 'staff', 'Skip 1 week for mili sodhi', '2026-10-13T16:00:00Z');
    const result = await processGroupMessages(db, '2026-10-14');
    expect(result.customerUpdates).toBe(1);
    expect(db.prepare('SELECT changed_date FROM deliveries ORDER BY seq').all()).toEqual([
      { changed_date: '2026-10-21' }, { changed_date: '2026-10-28' }
    ]);
    db.close();
  });

  it('preserves each follow-up and flags ambiguous names without changing payments', () => {
    const db = openDb(':memory:');
    db.exec(`INSERT INTO customers (id,name) VALUES ('1','Hardik Shah'),('2','Priya'),('3','Priya');`);
    insertGroupMessage(db, 'staff', '*HDTNP*\n- ⁠Hardik Shah\n\nEnsure collection\nPriya- no delivery if no payment', '2026-10-13T16:00:00Z');
    const rows = deliveryFollowUps(db, '2026-10-14');
    expect(rows).toHaveLength(2);
    expect(rows[0].customerId).toBe('1');
    expect(rows[1].customerId).toBe('');
    expect(rows[1].matchStatus).toContain('Ambiguous');
    expect(deliveryFollowUps(db, '2026-10-15')).toEqual([]);
    expect(parseFollowUpList('Ensure collection\nDeepali Gupta- bouquet ka cash zaroor se lena hai')[0].instruction).toContain('bouquet');
    db.close();
  });

  it('reviews quoted instructions spanning different IST dates', async () => {
    const db = openDb(':memory:');
    insertGroupMessage(db, 'staff', 'Send tomorrow to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies', '2026-10-13T17:00:00Z', { externalMessageId: 'parent' });
    insertGroupMessage(db, 'staff', 'Before 10', '2026-10-13T20:00:00Z', { replyToExternalId: 'parent' });
    expect((await processGroupMessages(db, '2026-10-14')).escalated[0].reason).toContain('spans business dates');
    expect(db.prepare('SELECT count(*) n FROM one_time_orders').get()).toEqual({ n: 0 });
    db.close();
  });
});
