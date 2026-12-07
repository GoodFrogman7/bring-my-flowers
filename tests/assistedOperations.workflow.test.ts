import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { openDb, BusinessDb } from '../src/business/db';
import { previewOperation, applyOperation, OperationKind } from '../src/business/assistedOperations';
import { enableAssistedReview, preparationSnapshot, finalizeSheet, stageDeliveryProposals, decideProposal } from '../src/business/preparation';
import { insertGroupMessage } from '../src/business/groupUpdates';
import { dueRows } from '../src/business/delSheet';
import { importMaster } from '../src/business/importMaster';
import { writeMasterView } from '../src/business/exportMaster';

const TODAY = '2026-12-07';
let db: BusinessDb;
beforeEach(() => {
  db = openDb(':memory:'); enableAssistedReview(db);
  db.exec(`INSERT INTO customers(id,name,phones,address,zone) VALUES('F1','Workflow Fixture','9811110000','Fixture address','A');
    INSERT INTO subscriptions(id,customer_id,status) VALUES(1,'F1','ACTIVE');
    INSERT INTO cycles(id,subscription_id,collect) VALUES(1,1,1200);
    INSERT INTO deliveries(id,cycle_id,planned_date,status) VALUES
      (1,1,'2026-12-22','PLANNED'),(2,1,'2027-01-05','PLANNED'),(3,1,'2027-01-06','PLANNED');`);
});
afterEach(() => db.close());

function apply(kind: OperationKind, payload: Record<string, unknown>, sourceRef: string) {
  const input = {kind, payload, sourceRef, sourceText:'Synthetic instruction, verified against fixture',
    reviewer:'Fixture reviewer', reason:'Confirmed fixture identity, dates and product'};
  const preview = previewOperation(db, input, TODAY);
  return applyOperation(db, {...input, token:preview.token, requestKey:sourceRef}, TODAY);
}
function order(sourceRef = 'fixture:order:1') {
  return apply('NEW_ORDER', {customerName:'Order Fixture', phone:'9811110001', address:'Second fixture address', zone:'A',
    bookingDate:TODAY, deliveryDate:TODAY, timeSlot:'10 AM', amount:659,
    description:'Pink bouquet', chargeMode:'CHARGE'}, sourceRef);
}
function saved(id: number) {
  return db.prepare('SELECT workbook,rows_json,version FROM sheet_versions WHERE id=?').get(id) as {workbook:Buffer;rows_json:string;version:number};
}

describe('reviewed operations through final delivery versions', () => {
  it('creates a same-day order, links a replacement, cancels dispatch and preserves earlier final bytes and payment state', () => {
    const empty = preparationSnapshot(db,TODAY);
    const originalVersion = finalizeSheet(db,TODAY,empty.token);
    const originalBytes = Buffer.from(saved(originalVersion).workbook);
    const created = order();
    expect(() => finalizeSheet(db,TODAY,empty.token)).toThrow(/draft changed/i);
    const updated = preparationSnapshot(db,TODAY);
    expect(updated.rows.map(row=>[row.id,row.pack,row.collect])).toEqual([[created.targetId,659,659]]);
    const secondVersion = finalizeSheet(db,TODAY,updated.token);
    expect(saved(secondVersion).version).toBe(2);
    const replacement = apply('REPLACEMENT', {originalOrderId:created.targetId, deliveryDate:'2026-12-08',
      timeSlot:'11 AM',description:'Two pink oriental stems',pickupInstructions:'Collect the previous flowers',
      chargeMode:'NO_CHARGE',amount:0},'fixture:replacement:1');
    const nextDay = dueRows(db,'2026-12-08');
    expect(nextDay).toHaveLength(1);
    expect(nextDay[0].id).toBe(replacement.targetId);
    expect(nextDay[0].pack).toBe(0);
    expect(JSON.stringify(nextDay[0])).toMatch(/Collect the previous flowers/);
    apply('CANCEL_ORDER',{orderId:created.targetId},'fixture:cancellation:1');
    expect(dueRows(db,TODAY)).toHaveLength(0);
    expect(db.prepare('SELECT amount,payment_status FROM one_time_orders WHERE id=?').get(created.targetId))
      .toEqual({amount:659,payment_status:'PENDING'});
    expect(db.prepare('SELECT COUNT(*) n FROM delivery_log').get()).toEqual({n:0});
    expect(saved(originalVersion).workbook.equals(originalBytes)).toBe(true);
    expect(JSON.parse(saved(secondVersion).rows_json)).toHaveLength(1);
    const final = preparationSnapshot(db,TODAY);
    const thirdVersion = finalizeSheet(db,TODAY,final.token);
    expect(saved(thirdVersion).version).toBe(3);
    const workbook = XLSX.read(saved(thirdVersion).workbook,{type:'buffer'});
    expect(workbook.SheetNames).toContain('Reviewed changes');
    expect(XLSX.utils.sheet_to_csv(workbook.Sheets['Reviewed changes'])).toContain('fixture:cancellation:1');
    expect(XLSX.utils.sheet_to_csv(workbook.Sheets['Dispatch cancellations'])).toContain(created.targetId);
  });

  it('a bounded hold changes the review token even on a day with no rows; revocation does not clear an independent indefinite hold', () => {
    const before = preparationSnapshot(db,TODAY);
    const held = apply('DATE_HOLD',{subscriptionId:1,startDate:'2026-12-22',endDate:'2027-01-05'},'fixture:hold:1');
    const after = preparationSnapshot(db,TODAY);
    expect(after.rows).toEqual(before.rows);
    expect(after.token).not.toBe(before.token);
    expect(() => finalizeSheet(db,TODAY,before.token)).toThrow(/draft changed/i);
    expect(dueRows(db,'2026-12-22')).toHaveLength(0);
    expect(dueRows(db,'2027-01-05')).toHaveLength(0);
    expect(dueRows(db,'2027-01-06').map(row=>row.id)).toEqual(['F1']);
    db.exec("UPDATE subscriptions SET status='HOLD' WHERE id=1");
    apply('REVOKE_HOLD',{holdId:Number(held.targetId)},'fixture:hold-revocation:1');
    expect(db.prepare('SELECT status FROM subscriptions WHERE id=1').get()).toEqual({status:'HOLD'});
    expect(dueRows(db,'2027-01-06')).toHaveLength(0);
    expect(db.prepare('SELECT collect FROM cycles WHERE id=1').get()).toEqual({collect:1200});
    expect(db.prepare('SELECT changed_date FROM deliveries ORDER BY id').all()).toEqual([{changed_date:''},{changed_date:''},{changed_date:''}]);
    const final = preparationSnapshot(db,TODAY);
    const workbook = XLSX.read(saved(finalizeSheet(db,TODAY,final.token)).workbook,{type:'buffer'});
    expect(XLSX.utils.sheet_to_csv(workbook.Sheets['Dated holds'])).toContain('REVOKED');
  });

  it('prevents a destructive Master rebuild after reviewed changes, retaining the operation and order', () => {
    const created = order();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bmf-reviewed-import-'));
    try {
      const file = path.join(dir,'master.xlsx');
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['Active']]),'MASTER');
      XLSX.writeFile(workbook,file);
      const exported = path.join(dir,'export.xlsx');
      writeMasterView(db,exported);
      const master = XLSX.readFile(exported);
      expect(XLSX.utils.sheet_to_csv(master.Sheets['Reviewed changes'])).toContain('fixture:order:1');
      const before = db.prepare('SELECT * FROM one_time_orders').all();
      expect(() => importMaster(db,file)).toThrow(/reviewed operations exist/i);
      expect(db.prepare('SELECT * FROM one_time_orders').all()).toEqual(before);
      expect(db.prepare('SELECT id FROM one_time_orders WHERE id=?').get(created.targetId)).toBeTruthy();
    } finally {
      if(path.dirname(path.resolve(dir))!==path.resolve(os.tmpdir())) throw new Error('Unexpected fixture directory');
      fs.rmSync(dir,{recursive:true,force:true});
    }
  });

  it.each(['pending proposal','confirmed proposal','saved final'])('protects %s when no new operation exists', kind => {
    if (kind === 'saved final') {
      const snapshot=preparationSnapshot(db,TODAY);finalizeSheet(db,TODAY,snapshot.token);
    } else {
      insertGroupMessage(db,'fixture-staff','Hold Workflow Fixture',TODAY+'T08:00:00Z');stageDeliveryProposals(db,TODAY);
      if(kind==='confirmed proposal') {
        const proposal=preparationSnapshot(db,TODAY).proposals[0];
        decideProposal(db,proposal.id,{decision:'APPLY',reason:'Verified synthetic hold'},TODAY);
      }
    }
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bmf-protected-import-'));
    try {
      const workbook=XLSX.utils.book_new();XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['Active']]),'MASTER');
      const file=path.join(dir,'empty-master.xlsx');XLSX.writeFile(workbook,file);
      const before=db.prepare('SELECT * FROM subscriptions').all();
      expect(db.prepare('SELECT COUNT(*) n FROM assisted_operations').get()).toEqual({n:0});
      expect(()=>importMaster(db,file)).toThrow(/must be preserved/);
      expect(db.prepare('SELECT * FROM subscriptions').all()).toEqual(before);
    } finally {
      if(path.dirname(path.resolve(dir))!==path.resolve(os.tmpdir()))throw new Error('Unexpected fixture directory');
      fs.rmSync(dir,{recursive:true,force:true});
    }
  });
});
