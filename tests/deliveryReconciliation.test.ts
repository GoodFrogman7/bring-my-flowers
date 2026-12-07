import { describe, it, expect } from 'vitest';
import { openDb } from '../src/business/db';
import { insertGroupMessage, processGroupMessages } from '../src/business/groupUpdates';
import { deliveryFollowUps, parseFollowUpList, requiresDispatchReview } from '../src/business/deliveryFollowUps';
import { GroupAssistant } from '../src/business/groupAssistant';
import { writeDelSheetDetailed } from '../src/business/delSheet';
import { enableAssistedReview, decideProposal, preparationSnapshot, stageDeliveryProposals, finalizeSheet } from '../src/business/preparation';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as XLSX from 'xlsx';

describe('delivery reconciliation regressions', () => {
  it('keeps inline dispatch conditions pending, including spelling variants and old NOTE proposals', () => {
    const db = openDb(':memory:');
    try {
      db.exec("INSERT INTO customers(id,name) VALUES ('1','Mira Petal'); INSERT INTO subscriptions(customer_id) VALUES ('1'); INSERT INTO cycles(subscription_id,payment_status,collect) VALUES (1,'PENDING',700);");
      const conditions = ['no delivery if no payment', 'no delivery of no payemnt', 'no delivery if no collection',
        'call owner if unpaid', 'chk with me before sending', 'payment before flower handover', 'ask and send'];
      for (const condition of conditions) {
        insertGroupMessage(db, 'staff', `Ensure collection\nMira Petal- ${condition}`, '2026-12-02T07:25:00Z');
      }
      insertGroupMessage(db, 'staff', 'Pls speak to me before sending\nMira Petal', '2026-12-02T07:25:00Z');
      stageDeliveryProposals(db, '2026-12-02');
      const draft = preparationSnapshot(db, '2026-12-02');
      expect(draft.proposals).toHaveLength(conditions.length + 1);
      expect(draft.proposals.every(p => p.action === 'REVIEW')).toBe(true);
      expect(draft.proposals.every(p => p.requiresDispatchReview === true)).toBe(true);
      expect(draft.proposals.every(p => p.quoted_text === null)).toBe(true);
      for (const proposal of draft.proposals) {
        expect(() => decideProposal(db, proposal.id, { decision: 'APPLY', action: 'NOTE', note: 'Collect cash', reason: 'Checked' }, draft.date)).toThrow('delivery condition');
      }
      // Existing proposals from older builds cannot bypass the source guard.
      db.prepare("UPDATE delivery_proposals SET action='NOTE', note='Collect cash' WHERE id=?").run(draft.proposals[0].id);
      expect(() => decideProposal(db, draft.proposals[0].id, { decision: 'APPLY', reason: 'Checked' }, draft.date)).toThrow('delivery condition');
      const pending = preparationSnapshot(db, draft.date);
      expect(pending.pending).toBe(conditions.length + 1);
      expect(() => finalizeSheet(db, pending.date, pending.token)).toThrow('pending');
      expect(db.prepare('SELECT status FROM subscriptions').get()).toEqual({ status: 'ACTIVE' });
      expect(db.prepare('SELECT payment_status,collect FROM cycles').get()).toEqual({ payment_status: 'PENDING', collect: 700 });
      expect(db.prepare('SELECT count(*) n FROM delivery_notes').get()).toEqual({ n: 0 });
      // An explicit human resolution retains its evidence/reason in the audit.
      decideProposal(db, draft.proposals[0].id, { decision: 'IGNORE', reason: 'Owner confirmed this instruction was superseded; reviewed source record.' }, draft.date);
      expect(db.prepare('SELECT decision_reason FROM delivery_proposals WHERE id=?').get(draft.proposals[0].id)).toEqual({ decision_reason: 'Owner confirmed this instruction was superseded; reviewed source record.' });
    } finally { db.close(); }
  });

  it('keeps ordinary collection reminders distinct from dispatch conditions', () => {
    for (const note of ['Cash collection: Mira Petal', 'Ensure collection: Mira Petal- cash',
      'Mira Petal- 700 for flowers sent last week', 'Mira Petal- cash collection on arrival']) {
      expect(requiresDispatchReview(note)).toBe(false);
    }
  });

  it('does not allow an unpaid HDTNP hold to be cleared as a collection note', () => {
    const db = openDb(':memory:');
    try {
      db.exec("INSERT INTO customers(id,name) VALUES ('1','Mira Petal'); INSERT INTO subscriptions(customer_id) VALUES ('1');");
      insertGroupMessage(db, 'staff', 'HDTNP\nMira Petal', '2026-12-02T07:25:00Z');
      stageDeliveryProposals(db, '2026-12-02');
      const proposal = preparationSnapshot(db, '2026-12-02').proposals[0];
      expect(proposal).toMatchObject({ action: 'HOLD', requiresDispatchReview: true });
      expect(() => decideProposal(db, proposal.id, { decision: 'APPLY', action: 'NOTE', note: 'Collect cash', reason: 'Checked' }, '2026-12-02')).toThrow('delivery condition');
      expect(db.prepare('SELECT status FROM subscriptions').get()).toEqual({ status: 'ACTIVE' });
      decideProposal(db, proposal.id, { decision: 'APPLY', reason: 'Staff confirmed an ongoing unpaid hold today' }, '2026-12-02');
      expect(db.prepare('SELECT status FROM subscriptions').get()).toEqual({ status: 'HOLD' });
    } finally { db.close(); }
  });

  it('separates collection, hold, cash and conditional-handover sections without holding later names', () => {
    const db = openDb(':memory:');
    try {
      const names = ['Mira Petal', 'Noor Fern', 'Ravi Bloom', 'Tara Willow', 'Ira Blossom', 'Asha Meadow'];
      for (const [index, name] of names.entries()) {
        db.prepare('INSERT INTO customers(id,name) VALUES (?,?)').run(String(index + 1), name);
        db.prepare('INSERT INTO subscriptions(customer_id) VALUES (?)').run(String(index + 1));
        db.prepare("INSERT INTO cycles(subscription_id,payment_status,collect) VALUES (?,'PENDING',100)").run(index + 1);
      }
      const lines = [
        'Collection only', '', 'Mira Petal', '', 'Noor Fern', '', '',
        'HDTNP', '', 'Ravi Bloom', '', '',
        'Cash collection', '', 'Tara Willow', '', 'Ira Blossom', '', 'Tara Willow', '', '',
        'Please take payment before fower handover', '', 'Asha Meadow'
      ];
      const messageId = insertGroupMessage(db, 'staff', lines.join('\n'), '2026-12-02T07:25:00Z');
      const before = db.prepare('SELECT customer_id,status FROM subscriptions ORDER BY id').all();
      const payments = db.prepare('SELECT payment_status,collect FROM cycles ORDER BY id').all();
      enableAssistedReview(db);
      stageDeliveryProposals(db, '2026-12-02');
      const draft = preparationSnapshot(db, '2026-12-02');
      expect(draft.proposals.map(p => ({ line: p.line_number, action: p.action, source: p.source_text }))).toEqual([
        { line: 2, action: 'NOTE', source: 'Collection only: Mira Petal' },
        { line: 4, action: 'NOTE', source: 'Collection only: Noor Fern' },
        { line: 9, action: 'HOLD', source: 'HDTNP: Ravi Bloom' },
        { line: 14, action: 'NOTE', source: 'Cash collection: Tara Willow' },
        { line: 16, action: 'NOTE', source: 'Cash collection: Ira Blossom' },
        { line: 18, action: 'NOTE', source: 'Cash collection: Tara Willow' },
        { line: 21, action: 'REVIEW', source: 'Please take payment before fower handover' },
        { line: 23, action: 'REVIEW', source: 'Asha Meadow' }
      ]);
      expect(db.prepare('SELECT customer_id,status FROM subscriptions ORDER BY id').all()).toEqual(before);
      expect(db.prepare('SELECT payment_status,collect FROM cycles ORDER BY id').all()).toEqual(payments);
      // Confirming the ordinary instructions still cannot finalize the sheet
      // while the conditional handover's original lines remain unresolved.
      for (const proposal of draft.proposals.filter(p => p.action !== 'REVIEW')) {
        decideProposal(db, proposal.id, { decision: 'APPLY', reason: 'Synthetic staff confirmation' }, '2026-12-02');
      }
      const reviewed = preparationSnapshot(db, '2026-12-02');
      expect(reviewed.pending).toBe(2);
      expect(() => finalizeSheet(db, reviewed.date, reviewed.token)).toThrow('pending');
      expect(db.prepare("SELECT customer_id FROM subscriptions WHERE status='HOLD'").all()).toEqual([{ customer_id: '3' }]);
      expect(db.prepare('SELECT payment_status,collect FROM cycles ORDER BY id').all()).toEqual(payments);
      // A repeated import keeps each physical line, including the duplicate cash
      // collection name, and does not add or reapply any proposals.
      db.prepare('UPDATE group_messages SET processed_at=NULL WHERE id=?').run(messageId);
      stageDeliveryProposals(db, '2026-12-02');
      expect(preparationSnapshot(db, '2026-12-02').proposals).toHaveLength(8);
    } finally { db.close(); }
  });

  it('recognizes only whole collection headings and keeps physical source positions', () => {
    const rows = parseFollowUpList('*Collection only:*\n\n- Mira Petal\n*HDTNP :*\nRavi Bloom\nCash collection:\nNoor Fern- 700 for flowers sent last week');
    expect(rows.map(row => ({ section: row.section, name: row.name, line: row.lineNumber, header: row.sectionLineNumber }))).toEqual([
      { section: 'Collection only', name: 'Mira Petal', line: 2, header: 0 },
      { section: 'HDTNP', name: 'Ravi Bloom', line: 4, header: 3 },
      { section: 'Cash collection', name: 'Noor Fern', line: 6, header: 5 }
    ]);
    expect(rows[2].instruction).toBe('Noor Fern- 700 for flowers sent last week');
    // A customer line mentioning collection is not itself a heading.
    expect(parseFollowUpList('Ensure collection\nMira Petal- cash collection on arrival')).toHaveLength(1);
  });

  it('does not carry an HDTNP section across conditional or unknown headings', () => {
    for (const boundary of ['Please take payment before fower handover', 'Please take payment before flower handover',
      'Payment before handover', 'Driver notes:', '*Other arrangements*', '- ⁠*Other arrangements*', '_Other arrangements_', '\n\nUnrecognized arrangements']) {
      const lines = ['HDTNP', 'Mira Petal', boundary, 'Noor Fern', 'Cash collection', 'Ravi Bloom'].join('\n');
      const parsed = parseFollowUpList(lines);
      expect(parsed.map(row => ({ section: row.section, name: row.name }))).toEqual([
        { section: 'HDTNP', name: 'Mira Petal' },
        { section: 'Cash collection', name: 'Ravi Bloom' }
      ]);
    }
  });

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
    insertGroupMessage(db, 'staff', 'Send tomorrow to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies\nAmount 700', '2026-10-13T16:00:00Z');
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
    insertGroupMessage(db, 'staff', 'Send tomorrow to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies\nAmount 700', '2026-10-13T17:00:00Z', { externalMessageId: 'parent' });
    insertGroupMessage(db, 'staff', 'Before 10', '2026-10-13T20:00:00Z', { replyToExternalId: 'parent' });
    expect((await processGroupMessages(db, '2026-10-14')).escalated[0].reason).toContain('spans business dates');
    expect(db.prepare('SELECT count(*) n FROM one_time_orders').get()).toEqual({ n: 0 });
    db.close();
  });
});
