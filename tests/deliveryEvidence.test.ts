import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessDb, openDb } from '../src/business/db';
import { getDeliveryEvidence, getSourceFreshness } from '../src/business/deliveryEvidence';

const DAY = '2026-12-07';
let db: BusinessDb;

beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

function schedule(status: string, planned = DAY, changed = ''): number {
  return Number(db.prepare('INSERT INTO deliveries (planned_date,changed_date,status) VALUES (?,?,?)')
    .run(planned, changed, status).lastInsertRowid);
}

function feedback(id: string, fields: { date?: string; flowers?: string; driver?: string; feedback?: string; source?: string } = {}): number {
  return Number(db.prepare(`INSERT OR REPLACE INTO delivery_log (customer_id,date,flowers,delivered_by,feedback,source)
    VALUES (?,?,?,?,?,?)`).run(id, fields.date ?? DAY, fields.flowers ?? '', fields.driver ?? '', fields.feedback ?? '', fields.source ?? 'feedback.xlsx#07-12-26').lastInsertRowid);
}

describe('getDeliveryEvidence', () => {
  it('exposes subscription holds and closures without calling raw schedules the due-delivery list', () => {
    db.exec(`INSERT INTO customers (id,name) VALUES ('H','Held fixture'),('C','Closed fixture');
      INSERT INTO subscriptions (id,customer_id,status) VALUES (1,'H','HOLD'),(2,'C','CLOSED');
      INSERT INTO cycles (id,subscription_id) VALUES (1,1),(2,2);
      INSERT INTO deliveries (cycle_id,planned_date,status) VALUES (1,'2026-12-07','PLANNED'),(2,'2026-12-07','PLANNED');`);
    const result = getDeliveryEvidence(db, DAY, DAY);
    expect(result.schedules.count).toBe(2);
    expect(result.schedules.rows.map(row => [row.customerId, row.status, row.subscriptionStatus]))
      .toEqual([['H', 'PLANNED', 'HOLD'], ['C', 'PLANNED', 'CLOSED']]);
    expect(result.warnings.join(' ')).toMatch(/raw records, including HOLD\/CLOSED subscriptions/);
    expect(result.warnings.join(' ')).toMatch(/not the operational due-delivery list/);
  });

  it('reuses an existing read-only transaction without creating or ending another one', () => {
    schedule('PLANNED');
    db.pragma('query_only=ON');
    db.prepare('BEGIN DEFERRED').run();
    const transactionFactory = vi.spyOn(db, 'transaction');
    try {
      expect(db.inTransaction).toBe(true);
      expect(getDeliveryEvidence(db, DAY, DAY).schedules.count).toBe(1);
      expect(getSourceFreshness(db, DAY).groupMessages.count).toBe(0);
      expect(db.inTransaction).toBe(true);
      expect(transactionFactory).not.toHaveBeenCalled();
    } finally {
      transactionFactory.mockRestore();
      db.prepare('ROLLBACK').run();
    }
    expect(db.inTransaction).toBe(false);
    expect(getDeliveryEvidence(db, DAY, DAY).schedules.count).toBe(1);
    expect(getSourceFreshness(db, DAY).groupMessages.count).toBe(0);
    expect(db.inTransaction).toBe(false);
  });

  it('keeps planned, recorded-delivered, held, rescheduled, and imported rows separate', () => {
    const planned = schedule('PLANNED');
    const delivered = schedule('DELIVERED');
    schedule('HELD');
    const movedIn = schedule('PLANNED', '2026-12-06', DAY);
    schedule('PLANNED', DAY, '2026-12-08');
    feedback('A', { flowers: 'Roses 5', driver: 'Driver A' });
    const result = getDeliveryEvidence(db, DAY, DAY);
    expect(result.schedules.count).toBe(4);
    expect(result.schedules.byStatus).toEqual({ PLANNED: 2, DELIVERED: 1, HELD: 1 });
    expect(result.schedules.rows.find(row => row.deliveryId === movedIn)).toMatchObject({ plannedDate: '2026-12-06', effectiveDate: DAY });
    expect(result.schedules.rows.find(row => row.deliveryId === planned)?.ref).toBe(`deliveries:${planned}`);
    expect(result.schedules.rows.find(row => row.deliveryId === delivered)?.status).toBe('DELIVERED');
    expect(result.rawFeedback.count).toBe(1);
    expect(result.rawFeedback.rows[0]).toMatchObject({ hasRecordedDetails: true, interpretation: 'raw_import_not_completion_proof' });
    expect(result.warnings.join(' ')).toMatch(/not independently verified/);
    expect(result.warnings.join(' ')).toMatch(/Do not add counts/);
    expect(result).not.toHaveProperty('completedDeliveryCount');
  });

  it('does not turn blank feedback rows or payment status into completion', () => {
    feedback('A');
    feedback('B', { flowers: '   ', driver: '  ', feedback: '\t' });
    db.prepare(`INSERT INTO one_time_orders (id,date,payment_status) VALUES ('B-1',?,'COMPLETED')`).run(DAY);
    const result = getDeliveryEvidence(db, DAY, DAY);
    expect(result.rawFeedback.blankRows).toBe(2);
    expect(result.rawFeedback.rows.every(row => !row.hasRecordedDetails)).toBe(true);
    expect(result.oneTimeOrders.rows[0]).toMatchObject({ paymentStatus: 'COMPLETED', dateBasis: 'booking_date_fallback' });
    expect(result.warnings.join(' ')).toMatch(/booking dates.*fallback/);
    expect(result.warnings.join(' ')).toMatch(/2 feedback rows.*no recorded outcome/);
    expect(result.schedules.byStatus.DELIVERED).toBeUndefined();
  });

  it('returns stable source references across feedback re-imports that replace numeric IDs', () => {
    const firstId = feedback('A', { flowers: 'Roses 5' });
    const first = getDeliveryEvidence(db, DAY, DAY).rawFeedback.rows[0];
    const replacedId = feedback('A', { flowers: 'Roses 6' });
    const second = getDeliveryEvidence(db, DAY, DAY).rawFeedback.rows[0];
    expect(replacedId).not.toBe(firstId);
    expect(second.ref).toBe(first.ref);
    expect(second.rowId).toBe(replacedId);
    expect(second.flowers).toBe('Roses 6');
    feedback('A', { source: 'different.xlsx#07-12-26' });
    expect(new Set(getDeliveryEvidence(db, DAY, DAY).rawFeedback.rows.map(row => row.ref)).size).toBe(2);
  });

  it('bounds details and text without understating aggregate counts', () => {
    for (let i = 0; i < 65; i++) {
      schedule(i % 2 ? 'PLANNED' : 'DELIVERED');
      feedback(`C${i}`, { flowers: 'x'.repeat(5000) });
    }
    const result = getDeliveryEvidence(db, DAY, DAY);
    expect(result.schedules.count).toBe(65);
    expect(result.schedules.rows).toHaveLength(50);
    expect(result.schedules.omitted).toBe(15);
    expect(result.schedules.byStatus).toEqual({ PLANNED: 32, DELIVERED: 33 });
    expect(result.rawFeedback.count).toBe(65);
    expect(result.rawFeedback.rows).toHaveLength(50);
    expect(result.rawFeedback.omitted).toBe(15);
    expect(result.rawFeedback.rows[0].flowers.length).toBeLessThan(270);
    expect(result.rawFeedback.rows[0].flowers).toContain('[truncated]');
    expect(result.warnings.join(' ')).toMatch(/aggregate counts cover all/);
  });

  it('reports empty datasets without interpreting absence as zero completed deliveries', () => {
    const result = getDeliveryEvidence(db, DAY, DAY);
    expect(result.schedules).toMatchObject({ available: true, count: 0, rows: [] });
    expect(result.rawFeedback).toMatchObject({ available: true, count: 0, blankRows: 0 });
    expect(result.freshness.groupMessages).toMatchObject({ count: 0, latestReceivedAt: null, ageDays: null });
    expect(result.warnings.join(' ')).toMatch(/completed delivery count is unknown/);
    expect(result.preparation.savedVersions).toBe(0);
  });

  it('tolerates missing and incompatible tables without creating schema', () => {
    db.close();
    db = new Database(':memory:');
    db.exec('CREATE TABLE deliveries (id INTEGER PRIMARY KEY); CREATE TABLE delivery_log (date TEXT)');
    const before = db.prepare('SELECT name FROM sqlite_master ORDER BY name').all();
    db.pragma('query_only=ON');
    const result = getDeliveryEvidence(db, DAY, DAY);
    expect(result.schedules).toMatchObject({ available: false, count: null, rows: [] });
    expect(result.rawFeedback).toMatchObject({ available: false, count: null, rows: [] });
    expect(result.oneTimeOrders.available).toBe(false);
    expect(result.freshness.groupMessages.count).toBeNull();
    expect(result.preparation.savedVersions).toBeNull();
    expect(result.freshness.preparation.proposalsAvailable).toBe(false);
    expect(db.prepare('SELECT name FROM sqlite_master ORDER BY name').all()).toEqual(before);
  });

  it('reads optional review preparation metadata without accessing workbook contents', () => {
    db.exec(`INSERT INTO group_messages (id,received_at,message_text) VALUES (1,'2026-12-06T12:00:00Z','Synthetic reviewed instruction');
      INSERT INTO delivery_proposals (id,message_id,line_number,source_text,status,effective_date) VALUES
        (1,1,1,'Synthetic line one','PENDING','2026-12-06'),(2,1,2,'Synthetic line two','PENDING','2026-12-08'),(3,1,3,'Synthetic line three','APPLIED','2026-12-07');
      INSERT INTO sheet_versions (id,date,version,created_at,input_token,rows_json,workbook) VALUES
        (11,'2026-12-07',1,'2026-12-07T06:00:00Z','fixture-one','[]',X''),(12,'2026-12-07',2,'2026-12-07T07:00:00Z','fixture-two','[]',X'');`);
    db.pragma('query_only=ON');
    const result = getDeliveryEvidence(db, DAY, DAY);
    expect(result.freshness.preparation).toMatchObject({ proposalsAvailable: true, pendingProposals: 2, versionsAvailable: true, savedVersions: 2 });
    expect(result.preparation).toEqual({ pendingForDate: 1, savedVersions: 2, latestVersion: { ref: 'sheet_versions:12', version: 2, createdAt: '2026-12-07T07:00:00Z' } });
  });
});

describe('getSourceFreshness', () => {
  it('reports the latest source dates, pending messages, and unresolved reviews with stale warnings', () => {
    db.exec(`INSERT INTO group_messages (id,received_at,processed_at) VALUES
      (1,'2026-10-28T12:00:00Z',NULL),(2,'2026-10-29T12:00:00Z','2026-10-29T12:05:00Z'),(3,'2026-10-27T12:00:00Z','');
      INSERT INTO group_update_log (message_id,classification,escalated,resolved_at) VALUES
      (1,'UNCLEAR',1,NULL),(2,'NOTE',1,'2026-10-30T12:00:00Z'),(3,'UNCLEAR',1,'');`);
    feedback('A', { date: '2026-08-11' });
    const result = getSourceFreshness(db, DAY);
    expect(result.groupMessages).toMatchObject({ count: 3, pending: 2, latestReceivedAt: '2026-10-29T12:00:00Z', latestRef: 'group_messages:2', ageDays: 39 });
    expect(result.deliveryLog).toMatchObject({ count: 1, latestDate: '2026-08-11', ageDays: 118 });
    expect(result.unresolvedReviews).toBe(2);
    expect(result.warnings.join(' ')).toMatch(/stale for daily operations/);
    expect(result.warnings.join(' ')).toMatch(/2 stored chat messages are unprocessed/);
  });

  it('measures chat freshness in India time and flags future dates instead of claiming a historical snapshot', () => {
    db.prepare('INSERT INTO group_messages (received_at) VALUES (?)').run('2026-12-07T20:00:00Z');
    feedback('A', { date: '2026-12-08' });
    const result = getSourceFreshness(db, DAY);
    expect(result.groupMessages.ageDays).toBe(-1);
    expect(result.deliveryLog.ageDays).toBe(-1);
    expect(result.warnings.join(' ')).toMatch(/not a historical snapshot/);
  });

  it('does not guess timezone-less or malformed source dates', () => {
    db.prepare('INSERT INTO group_messages (received_at) VALUES (?)').run('2026-12-07 12:00:00');
    feedback('A', { date: '2026-02-30' });
    const result = getSourceFreshness(db, DAY);
    expect(result.groupMessages.ageDays).toBeNull();
    expect(result.deliveryLog.ageDays).toBeNull();
    expect(result.warnings.join(' ')).toMatch(/timestamp is invalid or has no timezone/);
    expect(result.warnings.join(' ')).toMatch(/log date is invalid/);
  });
});

describe('calendar date validation', () => {
  it.each(['2026-02-29', '2024-02-30', '2026-13-01', '2026-00-01', '2026-01-00', '0000-01-01', '10000-01-01', '2026-2-01', 'tomorrow', "2026-12-07' OR 1=1--"])
    ('rejects %s before querying', value => {
      expect(() => getDeliveryEvidence(db, value, DAY)).toThrow(/real calendar date/);
      expect(() => getDeliveryEvidence(db, DAY, value)).toThrow(/asOf/);
      expect(() => getSourceFreshness(db, value)).toThrow(/asOf/);
    });

  it.each(['0001-01-01', '2000-02-29', '2024-02-29', '9999-12-31'])('accepts valid boundary date %s', value => {
    expect(getDeliveryEvidence(db, value, value).date).toBe(value);
  });
});
