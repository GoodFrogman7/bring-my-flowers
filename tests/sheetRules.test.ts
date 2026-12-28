import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { openDb, BusinessDb } from '../src/business/db';
import { dueRows } from '../src/business/delSheet';
import { createNextCycle } from '../src/business/renewal';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bmf-rules-'));
afterAll(() => fs.rmSync(DIR, { recursive: true, force: true }));

function addBouquet(db: BusinessDb, id: string, booked: string, delivery: string): void {
  db.prepare(`INSERT INTO one_time_orders (id, customer_name, date, delivery_date, amount, payment_status)
              VALUES (?, ?, ?, ?, 1200, 'COMPLETED')`).run(id, `Buyer ${id}`, booked, delivery);
}

describe('bouquets on the delivery sheet', () => {
  it('lists bouquets booked before the delivery day and leaves out same-day ones', () => {
    const db = openDb(':memory:');
    addBouquet(db, 'B1', '2026-08-13', '2026-08-14');
    addBouquet(db, 'B2', '2026-08-14', '2026-08-14');
    addBouquet(db, 'B3', '2026-08-10', '2026-08-14');
    expect(dueRows(db, '2026-08-14').map(r => r.id).sort()).toEqual(['B1', 'B3']);
    db.close();
  });

  it('keeps same-day group orders visible without fabricating an earlier booking date', () => {
    const file = path.join(DIR, 'migrate.db');
    let db = openDb(file);
    addBouquet(db, 'GU-OLD', '2026-08-14', '2026-08-14');
    db.pragma('user_version = 0');
    db.close();

    db = openDb(file);
    expect((db.prepare(`SELECT date FROM one_time_orders WHERE id = 'GU-OLD'`).get() as { date: string }).date).toBe('2026-08-14');
    expect(dueRows(db,'2026-08-14').map(r=>r.id)).toEqual(['GU-OLD']);
    addBouquet(db, 'GU-NEW', '2026-08-14', '2026-08-14');
    db.close();

    db = openDb(file);
    expect((db.prepare(`SELECT date FROM one_time_orders WHERE id = 'GU-NEW'`).get() as { date: string }).date).toBe('2026-08-14');
    db.close();
  });
});

/** A subscriber whose past deliveries fell on `dates` (one cycle, all delivered). */
function seedHistory(db: BusinessDb, id: string, sub: { frequency: string; day: string; day2?: string }, dates: string[]): void {
  db.prepare(`INSERT INTO customers (id, name) VALUES (?, ?)`).run(id, `Customer ${id}`);
  const subId = db.prepare(`INSERT INTO subscriptions (customer_id, package_name, pack_amount, frequency, day, day2)
                            VALUES (?, 'Bliss', 1450, ?, ?, ?)`).run(id, sub.frequency, sub.day, sub.day2 ?? '').lastInsertRowid;
  const cycleId = db.prepare(`INSERT INTO cycles (subscription_id, pack_amount, payment_status) VALUES (?, 1450, 'COMPLETED')`)
    .run(subId).lastInsertRowid;
  dates.forEach((date, i) => db.prepare(`INSERT INTO deliveries (cycle_id, seq, planned_date, status) VALUES (?, ?, ?, 'DELIVERED')`)
    .run(cycleId, i + 1, date));
}

function planned(db: BusinessDb, id: string): string[] {
  return (db.prepare(`
    SELECT d.planned_date FROM deliveries d JOIN cycles cy ON cy.id = d.cycle_id
    JOIN subscriptions s ON s.id = cy.subscription_id
    WHERE s.customer_id = ? AND d.status = 'PLANNED' ORDER BY d.planned_date
  `).all(id) as Array<{ planned_date: string }>).map(row => row.planned_date);
}

describe('renewal follows the weekdays actually delivered', () => {
  it('continues a Thursday/Sunday biweekly customer on the Sunday after a Thursday', () => {
    const db = openDb(':memory:');
    // day2 equal to day is what the old import produced for these customers
    seedHistory(db, '1', { frequency: 'BIWEEKLY', day: 'Thursday', day2: 'Thursday' },
      ['2026-07-12', '2026-07-16', '2026-07-19', '2026-07-23', '2026-07-26', '2026-07-30', '2026-08-02', '2026-08-06']);
    createNextCycle(db, '1', '2026-08-07');
    expect(planned(db, '1')).toEqual([
      '2026-08-09', '2026-08-13', '2026-08-16', '2026-08-20',
      '2026-08-23', '2026-08-27', '2026-08-30', '2026-09-03'
    ]);
    db.close();
  });

  it('renews on the weekday a weekly customer is delivered on, not a stale Day cell', () => {
    const db = openDb(':memory:');
    seedHistory(db, '2', { frequency: 'WEEKLY', day: 'Monday' }, ['2026-07-17', '2026-07-24', '2026-07-31', '2026-08-07']);
    createNextCycle(db, '2', '2026-08-08');
    expect(planned(db, '2')).toEqual(['2026-08-14', '2026-08-21', '2026-08-28', '2026-09-04']);
    db.close();
  });

  it('ignores a one-off delivery day when the habit is clear', () => {
    const db = openDb(':memory:');
    seedHistory(db, '3', { frequency: 'WEEKLY', day: 'Friday' }, ['2026-07-17', '2026-07-24', '2026-08-01', '2026-08-07']);
    createNextCycle(db, '3', '2026-08-08');
    expect(planned(db, '3')[0]).toBe('2026-08-14');
    db.close();
  });
});
