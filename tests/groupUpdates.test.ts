import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from 'vitest';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openDb, BusinessDb } from '../src/business/db';
import {
  extractPhone,
  formatGroupSummary,
  insertGroupMessage,
  parseOneOffOrder,
  previewGroupUpdate,
  processGroupMessages
} from '../src/business/groupUpdates';
import { dueRows } from '../src/business/delSheet';
import { GroupUpdatesScheduler, ownerSheetDmEnabled, groupSheetSendEnabled } from '../src/scheduler/groupUpdates';
import { FakeSender } from './helpers';

const SHEET_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bmf-sheets-'));
const OWNER_DM = '+919717173327';

const TODAY = '2026-07-06'; // Monday
const TOMORROW = '2026-07-07';

let db: BusinessDb;

function seedCustomers() {
  db.prepare(`INSERT INTO customers (id, name, phones, address, zone) VALUES ('100', 'Neeraj Rathore', '9876543210', 'H-1, Test Society', 'Zone A')`).run();
  db.prepare(`INSERT INTO subscriptions (id, customer_id, package_name, pack_amount, frequency, day, status)
              VALUES (1, '100', 'Bliss', 1450, 'WEEKLY', 'Monday', 'ACTIVE')`).run();

  db.prepare(`INSERT INTO customers (id, name, phones, address, zone) VALUES ('101', 'Hardik Shah', '9123456780', 'H-2, Test Society', 'Zone B')`).run();
  db.prepare(`INSERT INTO subscriptions (id, customer_id, package_name, pack_amount, frequency, day, status)
              VALUES (2, '101', 'Joy', 2200, 'WEEKLY', 'Tuesday', 'ACTIVE')`).run();

  // Two customers sharing a name — forces an ambiguous match
  db.prepare(`INSERT INTO customers (id, name, phones, address, zone) VALUES ('102', 'Priya Singh', '9000000001', 'A-1', 'Zone A')`).run();
  db.prepare(`INSERT INTO customers (id, name, phones, address, zone) VALUES ('103', 'Priya Verma', '9000000002', 'A-2', 'Zone A')`).run();
}

function statusOf(customerId: string): string {
  return (db.prepare(`SELECT status FROM subscriptions WHERE customer_id = ?`).get(customerId) as { status: string }).status;
}

function count(sql: string): number {
  return (db.prepare(sql).get() as { n: number }).n;
}

beforeEach(() => {
  db = openDb(':memory:');
  seedCustomers();
});

afterAll(() => {
  fs.rmSync(SHEET_DIR, { recursive: true, force: true });
});

describe('previewGroupUpdate', () => {
  it('preserves a finite hold draft for review instead of proposing an indefinite hold', async () => {
    db.pragma('query_only = ON');
    const draft = '  Hold Neeraj Rathore for 1 week  ';
    const preview = await previewGroupUpdate(db, draft, TODAY);
    expect(preview).toMatchObject({ mode: 'preview', draft });
    expect(preview.answer).toMatch(/Review.*finite hold.*start, end, effective date and duration/);
    expect(preview.answer).not.toMatch(/hold indefinitely|would put the subscription/);
    expect(statusOf('100')).toBe('ACTIVE');
    expect(count('SELECT COUNT(*) AS n FROM group_messages')).toBe(0);
  });

  it.each([
    'Hold Neeraj Rathore till 21 Nov',
    'Hold Neeraj Rathore Till November',
    'Hold Neeraj Rathore today',
    'Hold Neeraj Rathore from 22 Dec to 5 Jan',
    'Hold Neeraj Rathore 2026-12-22 to 2027-01-05',
    'Skip Neeraj Rathore for two weeks',
    'Skip Neeraj Rathore tomorrow',
    'Skip one week for Neeraj Rathore from Friday',
    'Resume Neeraj Rathore from 22 Nov',
    'Resume Neeraj Rathore Friday',
    'Resume Neeraj Rathore tomorrow on 12/9/26',
  ])('keeps unsupported schedule qualifiers in review: %s', async draft => {
    db.pragma('query_only = ON');
    const before = count('SELECT total_changes() AS n');
    const preview = await previewGroupUpdate(db, draft, TODAY);
    expect(preview).toMatchObject({ mode: 'preview', draft });
    expect(preview.answer).toMatch(/Review.*manual confirmation/);
    expect(preview.answer).toContain(`Message business date: ${TODAY}`);
    expect(count('SELECT total_changes() AS n')).toBe(before);
    expect(statusOf('100')).toBe('ACTIVE');
  });

  it('preserves bare hold/resume and an explicit indefinite hold', async () => {
    db.pragma('query_only = ON');
    expect((await previewGroupUpdate(db, 'Hold Neeraj Rathore', TODAY)).answer).toMatch(/hold indefinitely/);
    expect((await previewGroupUpdate(db, 'Hold Neeraj Rathore till further notice', TODAY)).answer).toMatch(/hold indefinitely/);
    expect((await previewGroupUpdate(db, 'Resume Neeraj Rathore', TODAY)).answer).toMatch(/would resume the subscription/);
    expect(statusOf('100')).toBe('ACTIVE');
  });

  it('uses the effective planned date for a skip and reports a remaining-cycle renewal as a request', async () => {
    db.exec(`INSERT INTO cycles (id, subscription_id) VALUES (5, 1);
             INSERT INTO deliveries (cycle_id, planned_date, changed_date)
             VALUES (5, '2026-07-05', '2026-07-08');`);
    db.pragma('query_only = ON');
    const skip = await previewGroupUpdate(db, 'Skip Neeraj Rathore', TODAY);
    expect(skip.answer).toContain('2026-07-08 to 2026-07-15');
    const renew = await previewGroupUpdate(db, 'Renew Neeraj Rathore', TODAY);
    expect(renew.answer).toMatch(/renewal request.*still has 1 planned/i);
  });

  it('previews a new cycle using the same dates and amount as the renewal engine', async () => {
    db.pragma('query_only = ON');
    const renew = await previewGroupUpdate(db, 'Renew Hardik Shah', TODAY);
    expect(renew.answer).toMatch(/4 deliveries starting 2026-07-07.*₹2,200 pending/);
    expect(count('SELECT COUNT(*) AS n FROM cycles')).toBe(0);
  });

  it('identifies ambiguous names and distinguishes a payment remark from payment verification', async () => {
    db.pragma('query_only = ON');
    expect((await previewGroupUpdate(db, 'Hold Priya', TODAY)).answer).toMatch(/Review.*ambiguous/);
    const note = await previewGroupUpdate(db, 'Hardik Shah - paid 1500 by UPI', TODAY);
    expect(note.answer).toMatch(/remark for Hardik Shah \(#101\)/);
    expect(note.answer).toMatch(/verify the payment/);
  });

  it('shows the proposed one-time order and payment flag without creating an order', async () => {
    const draft = 'Send tomorrow by 10 am to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies\nPaytm paid 700';
    db.pragma('query_only = ON');
    const result = await previewGroupUpdate(db, draft, TODAY);
    expect(result.draft).toBe(draft);
    expect(result.answer).toContain('Chandrima on 2026-07-07, By 10 am');
    expect(result.answer).toMatch(/₹700.*completed/);
    expect(result.answer).toMatch(/check the payment receipt/i);
    expect(count('SELECT COUNT(*) AS n FROM one_time_orders')).toBe(0);
  });
});

describe('processGroupMessages', () => {
  it('parses a complete multiline order without crossing phone lines', () => {
    const text = `From Faisal Khan today
Immediately
To
Saif Khan, P-604, Emaar Enclave, Sector-66
Ph - 9892055569
10 mix oriental
15 shaded purple carnations
Gypso, limonium and greens
Bouquet in simple Korean wrap
Do not ask for payment`;
    const order = parseOneOffOrder(text, TODAY);

    expect(order.missing).toEqual(expect.arrayContaining([
      expect.stringContaining('order amount'), expect.stringContaining('payment/collection instruction')
    ]));
    expect(order.phone).toBe('9892055569');
    expect(order.customerName).toBe('Saif Khan');
    expect(order.date).toBe(TODAY);
    expect(order.timeSlot).toBe('Immediately');
    expect(order.address).toContain('Emaar Enclave');
    expect(order.paymentStatus).toBe('PENDING');
  });

  it('never treats a WhatsApp mention ID as a phone', () => {
    expect(extractPhone('@161847957311493\nSend after 5')).toBeNull();
  });

  it('creates a one-off order for a new-order message with a phone number', async () => {
    insertGroupMessage(
      db,
      '919999999999',
      'Send tomorrow morning by 10 positively to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies\nAmount 700',
      '2026-07-06T10:00:00.000Z'
    );
    const result = await processGroupMessages(db, TODAY);

    expect(result.processed).toBe(1);
    expect(result.oneOffOrders).toBe(1);
    expect(result.escalated).toEqual([]);

    const order = db.prepare(`SELECT * FROM one_time_orders`).get() as { id: string; customer_name: string; phone: string; date: string; delivery_date: string };
    expect(order.id).toMatch(/^GU-/);
    expect(order.customer_name).toBe('Chandrima');
    expect(order.phone).toBe('9888877766');
    expect(order.date).toBe(TODAY);
    expect(order.delivery_date).toBe(TOMORROW);

    const rows = dueRows(db, TOMORROW);
    expect(rows.some(r => r.name === 'Chandrima')).toBe(true);
  });

  it('is idempotent when the same staged message is processed twice', async () => {
    insertGroupMessage(
      db,
      'staff',
      'Send today to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies\nAmount 700',
      '2026-07-06T10:00:00.000Z'
    );

    await processGroupMessages(db, TODAY);
    const second = await processGroupMessages(db, TODAY);

    expect(second.processed).toBe(0);
    expect(count(`SELECT COUNT(*) AS n FROM one_time_orders`)).toBe(1);
    expect(count(`SELECT COUNT(*) AS n FROM group_update_log`)).toBe(1);
  });

  it('rolls back a failed action and records it for review', async () => {
    db.exec(`
      CREATE TRIGGER reject_test_order
      BEFORE INSERT ON one_time_orders
      BEGIN
        SELECT RAISE(ABORT, 'simulated action failure');
      END;
    `);
    insertGroupMessage(
      db,
      'staff',
      'Send today to Chandrima +919888877766\nH-9 Sector 10\n2 oriental lilies\nAmount 700',
      '2026-07-06T10:00:00.000Z'
    );

    const result = await processGroupMessages(db, TODAY);

    expect(result.escalated[0].reason).toMatch(/transaction failed/i);
    expect(count(`SELECT COUNT(*) AS n FROM one_time_orders`)).toBe(0);
    expect((db.prepare(`SELECT processed_at FROM group_messages`).get() as { processed_at: string }).processed_at).toBe(TODAY);
    expect((db.prepare(`SELECT classification FROM group_update_log`).get() as { classification: string }).classification).toBe('UNCLEAR');
  });

  it('applies HOLD_INDEFINITE for an unambiguous named customer instruction', async () => {
    insertGroupMessage(db, '919999999999', 'Hold Neeraj Rathore is payment not received', '2026-07-06T10:00:00.000Z');
    const result = await processGroupMessages(db, TODAY);

    expect(result.customerUpdates).toBe(1);
    expect(result.escalated).toEqual([]);
    expect(statusOf('100')).toBe('HOLD');

    const log = db.prepare(`SELECT * FROM group_update_log`).get() as { classification: string; matched_customer_id: string };
    expect(log.classification).toBe('CUSTOMER_UPDATE');
    expect(log.matched_customer_id).toBe('100');
  });

  it('retains finite and deferred instructions in the audit without changing schedules or invoking the model', async () => {
    db.exec(`UPDATE subscriptions SET status='HOLD' WHERE customer_id='101';
      INSERT INTO cycles (id,subscription_id) VALUES (5,1),(6,2);
      INSERT INTO deliveries (cycle_id,planned_date,changed_date) VALUES (5,'2026-11-02',''),(6,'2026-11-03','');`);
    const drafts = ['Hold Neeraj Rathore till 21 Nov', 'Hold Neeraj Rathore from 22 Dec to 5 Jan',
      'Resume Hardik Shah from 22 Nov', 'Skip Neeraj Rathore for two weeks'];
    for (const draft of drafts) insertGroupMessage(db, 'fixture-staff', draft, '2026-10-31T10:00:00.000Z');
    const before = db.prepare('SELECT * FROM deliveries ORDER BY id').all();
    const generate = vi.fn(async () => { throw new Error('Unsupported dates must not reach a model'); });
    const result = await processGroupMessages(db, '2026-12-07', { generate } as any);
    expect(result).toMatchObject({ processed: drafts.length, customerUpdates: 0, oneOffOrders: 0, notes: 0 });
    expect(result.escalated).toHaveLength(drafts.length);
    for (const escalation of result.escalated) expect(escalation.reason).toContain('Message business date: 2026-10-31');
    expect(generate).not.toHaveBeenCalled();
    expect(statusOf('100')).toBe('ACTIVE');
    expect(statusOf('101')).toBe('HOLD');
    expect(db.prepare('SELECT * FROM deliveries ORDER BY id').all()).toEqual(before);
    expect(db.prepare('SELECT message_text FROM group_messages ORDER BY id').all()).toEqual(drafts.map(message_text => ({ message_text })));
    expect(db.prepare('SELECT classification,escalated,action_taken FROM group_update_log').all())
      .toEqual(drafts.map(() => ({ classification: 'UNCLEAR', escalated: 1, action_taken: '' })));
  });

  it('keeps the exact supported week skip anchored to the message business date', async () => {
    db.exec(`INSERT INTO cycles (id,subscription_id) VALUES (5,1);
      INSERT INTO deliveries (cycle_id,planned_date,changed_date) VALUES (5,'2026-07-06','2026-07-07');`);
    insertGroupMessage(db, 'fixture-staff', 'Skip two weeks for Neeraj Rathore', '2026-07-06T10:00:00.000Z');
    const result = await processGroupMessages(db, '2026-07-20');
    expect(result).toMatchObject({ customerUpdates: 1, escalated: [] });
    expect(db.prepare('SELECT planned_date,changed_date FROM deliveries').get())
      .toEqual({ planned_date: '2026-07-06', changed_date: '2026-07-21' });
  });

  it('does not resume subscriptions for bouquet instructions', async () => {
    db.prepare(`INSERT INTO customers (id, name, phones, address, zone) VALUES ('104', 'Asha Esther', '', 'A-1', 'Zone A')`).run();
    db.prepare(`INSERT INTO subscriptions (id, customer_id, package_name, pack_amount, frequency, day, status)
                VALUES (104, '104', 'Joy', 1950, 'WEEKLY', 'Monday', 'HOLD')`).run();
    insertGroupMessage(db, 'staff', 'Send some extra flowers to Asha Esther next', '2026-07-06T10:00:00.000Z');

    const result = await processGroupMessages(db, TODAY);

    expect(result.escalated).toHaveLength(1);
    expect(result.customerUpdates).toBe(0);
    expect((db.prepare(`SELECT status FROM subscriptions WHERE id = 104`).get() as { status: string }).status).toBe('HOLD');
  });

  it('quarantines subscription starts even when they contain a phone', async () => {
    insertGroupMessage(db, 'staff', 'Samia\nStart with Joy from Saturday\n+91 99100 22591', '2026-07-06T10:00:00.000Z');

    const result = await processGroupMessages(db, TODAY);

    expect(result.oneOffOrders).toBe(0);
    expect(result.escalated[0].reason).toMatch(/subscription/i);
    expect(count(`SELECT COUNT(*) AS n FROM one_time_orders`)).toBe(0);
  });

  it('merges explicitly quoted pending messages once', async () => {
    insertGroupMessage(
      db,
      'staff',
      'From Srishti today\nNeed to send to\nNimisha\n+91 9829636216\nW2B 103 Wellington estate 2\n2 pink oriental lilies\nAmount 700',
      '2026-07-06T10:00:00.000Z',
      { externalMessageId: 'parent' }
    );
    insertGroupMessage(
      db,
      'staff',
      'Before 2:30',
      '2026-07-06T10:00:10.000Z',
      { externalMessageId: 'child', replyToExternalId: 'parent' }
    );

    const result = await processGroupMessages(db, TODAY);
    const order = db.prepare(`SELECT * FROM one_time_orders`).get() as { time_slot: string; amount: number };

    expect(result.processed).toBe(2);
    expect(result.oneOffOrders).toBe(1);
    expect(order.time_slot).toBe('Before 2:30');
    expect(order.amount).toBe(700);
    expect(count(`SELECT COUNT(*) AS n FROM group_update_log`)).toBe(2);
  });

  it('appends a note without mutating schedule for non-action staff shorthand', async () => {
    insertGroupMessage(db, '919999999999', 'Hardik Shah- pls ensure collection, he always pays cash', '2026-07-06T10:00:00.000Z');
    const result = await processGroupMessages(db, TODAY);

    expect(result.notes).toBe(1);
    expect(statusOf('101')).toBe('ACTIVE');
    const remarks = (db.prepare(`SELECT remarks FROM customers WHERE id = '101'`).get() as { remarks: string }).remarks;
    expect(remarks).toContain('ensure collection');
  });

  it('escalates an ambiguous name match instead of guessing', async () => {
    insertGroupMessage(db, '919999999999', 'Hold Priya is out of town', '2026-07-06T10:00:00.000Z');
    const result = await processGroupMessages(db, TODAY);

    expect(result.escalated).toHaveLength(1);
    expect(result.escalated[0].reason).toMatch(/ambiguous/i);
    expect((db.prepare(`SELECT status FROM subscriptions WHERE customer_id IN ('102','103')`).all() as Array<{ status: string }>)
      .every(s => s.status === 'ACTIVE')).toBe(true);
  });

  it('escalates unclear messages with no name, phone, or action', async () => {
    insertGroupMessage(db, '919999999999', 'ok noted thanks', '2026-07-06T10:00:00.000Z');
    const result = await processGroupMessages(db, TODAY);
    expect(result.escalated).toHaveLength(1);
    expect(result.processed).toBe(1);
  });

  it('never reprocesses an already-processed message', async () => {
    insertGroupMessage(db, '919999999999', 'Hold Neeraj Rathore is payment not received', '2026-07-06T10:00:00.000Z');
    const first = await processGroupMessages(db, TODAY);
    expect(first.processed).toBe(1);

    const second = await processGroupMessages(db, TODAY);
    expect(second.processed).toBe(0);

    // one audit row, not two
    expect(count(`SELECT COUNT(*) AS n FROM group_update_log`)).toBe(1);
  });
});

describe('GroupUpdatesScheduler.runOnce', () => {
  beforeEach(() => {
    vi.stubEnv('OWNER_SHEET_DM', undefined);
    vi.stubEnv('GROUP_SHEET_SEND', undefined);
    vi.stubEnv('GROUP_NIGHTLY_SUMMARY', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults: group sheet paused, owner DM off', () => {
    expect(ownerSheetDmEnabled({})).toBe(false);
    expect(groupSheetSendEnabled({})).toBe(false);
    expect(groupSheetSendEnabled({ GROUP_SHEET_SEND: '1' })).toBe(false);
  });

  it('defaults to sending the group sheet once the pause is lifted', () => {
    expect(groupSheetSendEnabled({}, false)).toBe(true);
    expect(groupSheetSendEnabled({ GROUP_SHEET_SEND: '0' }, false)).toBe(false);
  });

  it('never posts the sheet to the group while sheets are paused, even with GROUP_SHEET_SEND=1', async () => {
    vi.stubEnv('GROUP_SHEET_SEND', '1');
    const sender = new FakeSender();

    const scheduler = new GroupUpdatesScheduler({
      db, sender, groupJid: 'g@g.us', delSheetDir: SHEET_DIR, today: () => TODAY
    });
    const result = await scheduler.runOnce();

    expect(sender.documents).toHaveLength(0);
    expect(sender.sent).toHaveLength(0);
    expect(fs.existsSync(result.sheetPath)).toBe(true);
  });

  it('posts sheet to the Updates group by default but never DMs the owner', async () => {
    insertGroupMessage(db, '919999999999', 'Hold Neeraj Rathore payment not received', '2026-07-06T10:00:00.000Z');
    const sender = new FakeSender();

    const scheduler = new GroupUpdatesScheduler({
      db, sender, groupJid: 'g@g.us', ownerDm: [OWNER_DM],
      delSheetDir: SHEET_DIR, today: () => TODAY, groupPostingPaused: false
    });
    await scheduler.runOnce();

    expect(statusOf('100')).toBe('HOLD');
    expect(sender.sent).toHaveLength(0);
    expect(sender.documents.filter(d => d.to === 'g@g.us')).toHaveLength(1);
    expect(sender.documents.filter(d => d.to === OWNER_DM)).toHaveLength(0);
    expect(fs.existsSync(`${SHEET_DIR}/del-sheet-${TOMORROW}.xlsx`)).toBe(true);
  });

  it('skips the group sheet when GROUP_SHEET_SEND=0', async () => {
    vi.stubEnv('GROUP_SHEET_SEND', '0');
    const sender = new FakeSender();

    const scheduler = new GroupUpdatesScheduler({
      db, sender, groupJid: 'g@g.us', delSheetDir: SHEET_DIR, today: () => TODAY, groupPostingPaused: false
    });
    await scheduler.runOnce();

    expect(sender.documents).toHaveLength(0);
  });

  it('can still DM the sheet when OWNER_SHEET_DM=1 and GROUP_SHEET_SEND=1', async () => {
    vi.stubEnv('OWNER_SHEET_DM', '1');
    vi.stubEnv('GROUP_SHEET_SEND', '1');
    const sender = new FakeSender();

    const scheduler = new GroupUpdatesScheduler({
      db, sender, groupJid: 'g@g.us', ownerDm: [OWNER_DM],
      delSheetDir: SHEET_DIR, today: () => TODAY, groupPostingPaused: false
    });
    await scheduler.runOnce();

    expect(sender.documents.filter(d => d.to === 'g@g.us')).toHaveLength(1);
    expect(sender.documents.filter(d => d.to === OWNER_DM)).toHaveLength(1);
  });
});

describe('formatGroupSummary', () => {
  it('reports nothing-to-do plainly', () => {
    expect(formatGroupSummary({ processed: 0, oneOffOrders: 0, customerUpdates: 0, notes: 0, escalated: [] }, TODAY))
      .toContain('no new messages');
  });

  it('lists escalated items for manual review', () => {
    const summary = formatGroupSummary(
      { processed: 2, oneOffOrders: 1, customerUpdates: 0, notes: 0, escalated: [{ text: 'unclear msg', reason: 'No name found' }] },
      TODAY
    );
    expect(summary).toContain('1 new order');
    expect(summary).toContain('unclear msg');
    expect(summary).toContain('No name found');
  });
});
