import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { openDb, BusinessDb } from '../src/business/db';
import { writeMasterView } from '../src/business/exportMaster';
import { applyInstruction } from '../src/business/actions';

// Column positions in the MASTER export
const COL = {
  ACTIVE: 0,
  ID: 2,
  PACK: 10,
  PAYMENT_STATUS: 14,
  COLLECT: 15,
  REMARKS: 16,
  RESTRICTION: 17,
  FIRST_DELIVERY: 19,
  FIRST_CHANGED: 20
};

let db: BusinessDb;
let dir: string;

beforeEach(() => {
  db = openDb(':memory:');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmf-export-'));

  db.prepare(`INSERT INTO customers (id, name, phones, address, zone) VALUES ('100', 'Verify Me', '9876543210', 'H-1', 'Test Zone')`).run();
  db.prepare(`INSERT INTO subscriptions (id, customer_id, package_name, pack_amount, frequency, day, time_slot, status)
              VALUES (1, '100', 'Bliss', 1450, 'WEEKLY', 'Monday', '9 AM - 12 PM', 'ACTIVE')`).run();
  // Older renewed cycle + current cycle
  db.prepare(`INSERT INTO cycles (id, subscription_id, renewal_date, deliveries_planned, pack_amount, per_delivery_revenue, payment_status)
              VALUES (1, 1, '2026-06-01', 4, 1450, 362.5, 'COMPLETED')`).run();
  db.prepare(`INSERT INTO cycles (id, subscription_id, renewal_date, deliveries_planned, pack_amount, per_delivery_revenue, payment_status, collect)
              VALUES (2, 1, '2026-07-01', 4, 1450, 362.5, 'PENDING', 1450)`).run();
  db.prepare(`INSERT INTO deliveries (cycle_id, seq, planned_date, status) VALUES (2, 1, '2026-07-06', 'PLANNED')`).run();
  db.prepare(`INSERT INTO deliveries (cycle_id, seq, planned_date, status) VALUES (2, 2, '2026-07-13', 'PLANNED')`).run();
  db.prepare(`INSERT INTO one_time_orders (id, customer_name, phone, date, amount, payment_status)
              VALUES ('B77001', 'Walk-in', '9811111111', '2026-07-06', 1350, 'PENDING')`).run();
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function exportGrid(): unknown[][] {
  const outPath = path.join(dir, 'master.xlsx');
  writeMasterView(db, outPath);
  return XLSX.utils.sheet_to_json<unknown[]>(XLSX.readFile(outPath).Sheets['MASTER'], { header: 1, defval: '' });
}

describe('writeMasterView', () => {
  it('marks the current cycle Active 1 and older cycles Renewed, in the owner’s vocabulary', () => {
    const rows = exportGrid().slice(1).filter(row => row[COL.ID] === '100');
    expect(rows).toHaveLength(2);
    expect(rows[0][COL.ACTIVE]).toBe('Renewed');
    expect(rows[1][COL.ACTIVE]).toBe('Active 1');
    expect(rows[1][COL.PAYMENT_STATUS]).toBe('Pending');
    expect(rows[1][COL.COLLECT]).toBe(1450);
    expect(rows[1][COL.FIRST_DELIVERY]).toBe('2026-07-06');
  });

  it('includes bouquets as Bouquet rows', () => {
    const bouquet = exportGrid().slice(1).find(row => row[COL.ID] === 'B77001')!;
    expect(bouquet[COL.ACTIVE]).toBe('Bouquet');
    expect(bouquet[COL.PACK]).toBe(1350);
  });

  it('reflects a customer instruction in the next export', () => {
    const customer = { id: '100', name: 'Verify Me', phones: '9876543210', address: 'H-1', zone: 'Test Zone' };
    applyInstruction(db, customer, { type: 'SKIP', weeks: 1 }, '2026-07-06');
    applyInstruction(db, customer, { type: 'RESTRICTION', flower: 'gerbera' }, '2026-07-06');

    const current = exportGrid().slice(1).find(row => row[COL.ID] === '100' && row[COL.ACTIVE] === 'Active 1')!;
    expect(current[COL.REMARKS]).toContain('Skip 1 week (06/07)');
    expect(current[COL.REMARKS]).toContain('No gerbera (06/07)');
    expect(current[COL.RESTRICTION]).toBe('gerbera');
    expect(current[COL.FIRST_CHANGED]).toBe('2026-07-13'); // the skip, visible
  });
});
