import {describe,it,expect,afterEach,vi} from 'vitest';
import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import {openDb} from '../src/business/db';
import {enableAssistedReview,stageDeliveryProposals,decideProposal,preparationSnapshot,finalizeSheet} from '../src/business/preparation';
import {insertGroupMessage,processGroupMessages} from '../src/business/groupUpdates';
import {dueRows} from '../src/business/delSheet';
import {GroupUpdatesScheduler} from '../src/scheduler/groupUpdates';

const databases:ReturnType<typeof openDb>[]=[];
function seed(){const db=openDb(':memory:');databases.push(db);db.exec(`
 INSERT INTO customers(id,name) VALUES ('1','Himabindu Kanchan'),('2','Hardik Shah');
 INSERT INTO subscriptions(id,customer_id,day) VALUES (1,'1','Thursday'),(2,'2','Thursday');
 INSERT INTO cycles(id,subscription_id,payment_status,collect) VALUES (1,1,'PENDING',1450),(2,2,'PENDING',1950);
 INSERT INTO deliveries(cycle_id,planned_date) VALUES (1,'2026-10-15'),(2,'2026-10-15');
`);enableAssistedReview(db);return db;}
afterEach(()=>{for(const db of databases.splice(0))db.close();});
describe('temporal source review',()=>{
 function temporalDb(){const db=seed();db.prepare("UPDATE customers SET name='Maya Fixture' WHERE id='1'").run();return db;}
 it.each(['NOTE','HOLD','RESUME','SKIP','RESCHEDULE'])('cannot erase a finite source constraint with %s',action=>{
  const db=temporalDb();
  const message='Hold Maya Fixture till 21 Nov';
  insertGroupMessage(db,'fixture-staff',message,'2026-10-14T10:00:00Z');stageDeliveryProposals(db,'2026-10-14');
  const proposal=preparationSnapshot(db,'2026-10-14').proposals[0];
  const before={subscriptions:db.prepare('SELECT * FROM subscriptions').all(),deliveries:db.prepare('SELECT * FROM deliveries').all(),cycles:db.prepare('SELECT * FROM cycles').all()};
  expect(()=>decideProposal(db,proposal.id,{decision:'APPLY',customerId:'1',action,effectiveDate:'2026-10-14',weeks:1,note:'Deliver as usual',reason:'Fixture review'},'2026-10-14'))
   .toThrow(/dated or finite.*cannot be represented/i);
  expect(db.prepare('SELECT status,source_text FROM delivery_proposals').get()).toEqual({status:'PENDING',source_text:message});
  expect(db.prepare('SELECT * FROM subscriptions').all()).toEqual(before.subscriptions);
  expect(db.prepare('SELECT * FROM deliveries').all()).toEqual(before.deliveries);
  expect(db.prepare('SELECT * FROM cycles').all()).toEqual(before.cycles);
  expect(db.prepare('SELECT count(*) n FROM delivery_notes').get()).toEqual({n:0});
  expect(db.prepare('SELECT count(*) n FROM group_corrections').get()).toEqual({n:0});
  const draft=preparationSnapshot(db,'2026-10-15');expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow(/pending/);
 });
 it.each(['Hold Maya Fixture tomorrow','Resume Maya Fixture from 22 Nov','Maya Fixture — do not send from 22 Dec to 5 Jan',
  'Hold Maya Fixture\nStart from December','HDTNP\nMaya Fixture - till 21 Nov'])('preserves dated constraints in their source context: %s',message=>{
  const db=temporalDb();insertGroupMessage(db,'fixture-staff',message,'2026-10-14T10:00:00Z');stageDeliveryProposals(db,'2026-10-14');
  const proposal=preparationSnapshot(db,'2026-10-14').proposals[0];
  expect(()=>decideProposal(db,proposal.id,{decision:'APPLY',customerId:'1',action:'HOLD',effectiveDate:'2026-10-14',reason:'Fixture review'},'2026-10-14'))
   .toThrow(/dated or finite.*cannot be represented/i);
  expect(db.prepare("SELECT status FROM subscriptions WHERE id=1").get()).toEqual({status:'ACTIVE'});
 });
 it('retains finite quoted context and permits only an explicit audited Ignore resolution',()=>{
  const db=temporalDb();
  const parent=insertGroupMessage(db,'fixture-staff','Hold Maya Fixture till 21 Nov','2026-10-13T10:00:00Z',{externalMessageId:'finite-parent'});
  db.prepare('UPDATE group_messages SET processed_at=? WHERE id=?').run('2026-10-13T11:00:00Z',parent);
  insertGroupMessage(db,'fixture-staff','Please update','2026-10-14T10:00:00Z',{externalMessageId:'finite-reply',replyToExternalId:'finite-parent'});
  stageDeliveryProposals(db,'2026-10-14');const proposal=preparationSnapshot(db,'2026-10-14').proposals[0];
  expect(()=>decideProposal(db,proposal.id,{decision:'APPLY',action:'NOTE',customerId:'1',note:'Done',reason:'Fixture review'},'2026-10-14')).toThrow(/dated or finite/i);
  expect(()=>decideProposal(db,proposal.id,{decision:'IGNORE',reason:''},'2026-10-14')).toThrow(/reason/);
  decideProposal(db,proposal.id,{decision:'IGNORE',reason:'Synthetic case resolved separately; dated instruction retained for audit'},'2026-10-14');
  expect(db.prepare('SELECT status FROM delivery_proposals').get()).toEqual({status:'IGNORED'});
  expect(db.prepare('SELECT count(*) n FROM group_corrections').get()).toEqual({n:1});
  expect(db.prepare('SELECT message_text FROM group_messages ORDER BY id').all()).toEqual([{message_text:'Hold Maya Fixture till 21 Nov'},{message_text:'Please update'}]);
  expect(db.prepare("SELECT status FROM subscriptions WHERE id=1").get()).toEqual({status:'ACTIVE'});
 });
 it('preserves supported skips and keeps unrelated timing sections from blocking an ordinary hold',()=>{
  const db=temporalDb();
  insertGroupMessage(db,'fixture-staff','Skip two weeks for Maya Fixture','2026-10-14T10:00:00Z');stageDeliveryProposals(db,'2026-10-14');
  const skip=preparationSnapshot(db,'2026-10-14').proposals[0];
  decideProposal(db,skip.id,{decision:'APPLY',reason:'Confirmed two-week skip'},'2026-10-14');
  expect(db.prepare('SELECT changed_date FROM deliveries WHERE cycle_id=1').get()).toEqual({changed_date:'2026-10-29'});
  insertGroupMessage(db,'fixture-staff','HDTNP\nMaya Fixture\nToday timing\nOther Fixture - before noon','2026-10-14T11:00:00Z');stageDeliveryProposals(db,'2026-10-14');
  const hold=preparationSnapshot(db,'2026-10-14').proposals.find(p=>p.status==='PENDING'&&p.customer_id==='1');
  decideProposal(db,hold.id,{decision:'APPLY',reason:'Confirmed ordinary HDTNP hold'},'2026-10-14');
  expect(db.prepare("SELECT status FROM subscriptions WHERE id=1").get()).toEqual({status:'HOLD'});
 });
 it('keeps a detached compact end date attached to the whole hold list',()=>{
  const db=temporalDb();
  insertGroupMessage(db,'fixture-staff','HDTNP\nMaya Fixture\n\n\nTill21Dec','2026-10-14T10:00:00Z');stageDeliveryProposals(db,'2026-10-14');
  const proposals=preparationSnapshot(db,'2026-10-14').proposals;expect(proposals).toHaveLength(2);
  for(const [index,proposal] of proposals.entries()) {
   expect(()=>decideProposal(db,proposal.id,{decision:'APPLY',customerId:'1',action:index?'NOTE':'HOLD',note:'Till21Dec',reason:'Fixture review'},'2026-10-14'))
    .toThrow(/dated or finite/i);
  }
  expect(db.prepare("SELECT status FROM subscriptions WHERE id=1").get()).toEqual({status:'ACTIVE'});
  expect(db.prepare('SELECT status FROM delivery_proposals').all()).toEqual([{status:'PENDING'},{status:'PENDING'}]);
  const draft=preparationSnapshot(db,'2026-10-15');expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow(/pending/);
 });
});
describe('assisted delivery preparation',()=>{
 it('blocks finalization on unresolved legacy escalations and invalidates the draft when they are reviewed',()=>{
  const db=seed();
  const messageId=insertGroupMessage(db,'staff','Earlier instruction needing confirmation','2026-10-13T16:00:00Z');
  db.prepare('UPDATE group_messages SET processed_at=? WHERE id=?').run('2026-10-13T17:00:00Z',messageId);
  db.prepare(`INSERT INTO group_update_log(message_id,classification,escalated,escalation_reason,created_at)
    VALUES(?,'UNCLEAR',1,'Confirm earlier operational instruction','2026-10-13T17:00:00Z')`).run(messageId);
  const draft=preparationSnapshot(db,'2026-10-15');
  expect(draft.pending).toBe(0);expect(draft.unprocessed).toBe(0);expect(draft.legacyReviews).toBe(1);
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('Resolve legacy review items');
  db.prepare('UPDATE group_update_log SET resolved_at=? WHERE message_id=?').run('2026-10-14T16:00:00Z',messageId);
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('draft changed');
  const reviewed=preparationSnapshot(db,draft.date);
  expect(reviewed.legacyReviews).toBe(0);expect(reviewed.token).not.toBe(draft.token);
  expect(finalizeSheet(db,reviewed.date,reviewed.token)).toBeGreaterThan(0);
 });
 it('keeps unparsed instructions around lists pending until each line is reviewed',()=>{
  const db=seed();
  const messageId=insertGroupMessage(db,'staff','Hold Himabindu Kanchan\n\nEnsure collection\nHardik Shah\n\nHDTNP','2026-10-14T16:00:00Z');
  stageDeliveryProposals(db,'2026-10-15');
  let draft=preparationSnapshot(db,'2026-10-15');
  expect(draft.proposals.map(p=>({line:p.line_number,action:p.action,source:p.source_text}))).toEqual([
   {line:0,action:'REVIEW',source:'Hold Himabindu Kanchan'},
   {line:3,action:'NOTE',source:'Ensure collection: Hardik Shah'},
   {line:5,action:'REVIEW',source:'HDTNP'}
  ]);
  const [hold,collection,emptySection]=draft.proposals;
  decideProposal(db,collection.id,{decision:'APPLY',reason:'Confirmed collection'},'2026-10-14');
  draft=preparationSnapshot(db,draft.date);
  expect(draft.pending).toBe(2);expect(draft.rows.map(row=>row.id)).toContain('1');
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('pending');
  decideProposal(db,emptySection.id,{decision:'IGNORE',reason:'Staff confirmed trailing header has no further entries'},'2026-10-14');
  draft=preparationSnapshot(db,draft.date);
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('pending');
  decideProposal(db,hold.id,{decision:'APPLY',action:'HOLD',customerId:'1',effectiveDate:'2026-10-14',reason:'Pooja confirmed hold today'},'2026-10-14');
  draft=preparationSnapshot(db,draft.date);
  expect(draft.rows.map(row=>row.id)).not.toContain('1');expect(draft.pending).toBe(0);
  expect(finalizeSheet(db,draft.date,draft.token)).toBeGreaterThan(0);
  // Retrying intake retains original physical line identities and never reapplies decisions.
  db.prepare('UPDATE group_messages SET processed_at=NULL WHERE id=?').run(messageId);
  stageDeliveryProposals(db,'2026-10-15');
  expect(preparationSnapshot(db,draft.date).proposals).toHaveLength(3);
 });
 it('keeps every nonempty quoted or unstructured line as a separate review item',()=>{
  const db=seed();
  insertGroupMessage(db,'staff','Context before list\n\nHDTNP\nHimabindu Kanchan','2026-10-14T16:00:00Z',{replyToExternalId:'earlier'});
  insertGroupMessage(db,'staff','Hold Himabindu Kanchan\nResume Hardik Shah','2026-10-14T16:00:00Z');
  stageDeliveryProposals(db,'2026-10-15');
  const draft=preparationSnapshot(db,'2026-10-15');
  expect(draft.proposals.map(p=>p.line_number)).toEqual([0,2,3,0,1]);
  expect(draft.proposals.every(p=>p.action==='REVIEW')).toBe(true);
  expect(draft.rows).toHaveLength(2);
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('pending');
 });
 it('stages separate list entries without applying a hold; confirmation applies exactly once',async()=>{
  const db=seed();insertGroupMessage(db,'staff','HDTNP\nHimabindu Kanchan\nEnsure collection\nHardik Shah','2026-10-14T16:00:00Z');
  await processGroupMessages(db,'2026-10-14');
  expect(dueRows(db,'2026-10-15')).toHaveLength(2);
  expect(stageDeliveryProposals(db,'2026-10-15')).toBe(0);
  const draft=preparationSnapshot(db,'2026-10-15');expect(draft.pending).toBe(2);
  expect(draft.legacyReviews).toBe(0);
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('pending');
  const hold=draft.proposals[0];
  decideProposal(db,hold.id,{decision:'APPLY',effectiveDate:'2026-10-14',reason:'Confirmed HDTNP'},'2026-10-14');
  expect(dueRows(db,'2026-10-15').map(r=>r.id)).toEqual(['2']);
  expect(()=>decideProposal(db,hold.id,{decision:'APPLY',reason:'again'},'2026-10-14')).toThrow('already');
  expect(db.prepare('SELECT collect FROM cycles WHERE id=1').get()).toEqual({collect:1450});
 });
 it('includes confirmed collection instructions only on their effective date',()=>{
  const db=seed();insertGroupMessage(db,'staff','Ensure collection\nHardik Shah','2026-10-14T16:00:00Z');stageDeliveryProposals(db,'2026-10-15');
  const p=preparationSnapshot(db,'2026-10-15').proposals[0];
  decideProposal(db,p.id,{decision:'APPLY',note:'Collect cash',reason:'Confirmed'},'2026-10-14');
  expect(dueRows(db,'2026-10-15').find(r=>r.id==='2')?.extraInstruction).toBe('Collect cash');
  expect(db.prepare("SELECT status FROM subscriptions WHERE id=2").get()).toEqual({status:'ACTIVE'});
 });
 it('rejects stale drafts and preserves final bytes across later changes',()=>{
  const db=seed();let draft=preparationSnapshot(db,'2026-10-15');
  const first=finalizeSheet(db,draft.date,draft.token);
  expect(finalizeSheet(db,draft.date,draft.token)).toBe(first);
  const before=(db.prepare('SELECT workbook FROM sheet_versions WHERE id=?').get(first) as {workbook:Buffer}).workbook;
  const wb=XLSX.read(Buffer.from(before),{type:'buffer'});expect(XLSX.utils.sheet_to_csv(wb.Sheets.Status)).toContain('FINAL delivery plan');
  insertGroupMessage(db,'staff','unresolved late message','2026-10-14T17:00:00Z');
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('draft changed');
  stageDeliveryProposals(db,'2026-10-15');draft=preparationSnapshot(db,'2026-10-15');
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('pending');
  decideProposal(db,draft.proposals[0].id,{decision:'IGNORE',reason:'Non-operational message'},'2026-10-14');
  draft=preparationSnapshot(db,'2026-10-15');const second=finalizeSheet(db,draft.date,draft.token);expect(second).not.toBe(first);
  expect((db.prepare('SELECT workbook FROM sheet_versions WHERE id=?').get(first) as {workbook:Buffer}).workbook.equals(before)).toBe(true);
 });
 it('requires identity, valid dates and a reason without consuming the proposal',()=>{
  const db=seed();insertGroupMessage(db,'staff','Hold unknown','2026-10-14T16:00:00Z');stageDeliveryProposals(db,'2026-10-15');
  const p=preparationSnapshot(db,'2026-10-15').proposals[0];
  expect(()=>decideProposal(db,p.id,{decision:'APPLY',reason:'confirmed'},'2026-10-14')).toThrow('customer');
  expect(()=>decideProposal(db,p.id,{decision:'IGNORE',reason:''},'2026-10-14')).toThrow('reason');
  expect(()=>decideProposal(db,p.id,{decision:'APPLY',customerId:'1',effectiveDate:'2026-02-30',reason:'yes'},'2026-10-14')).toThrow('valid date');
  expect(preparationSnapshot(db,'2026-10-15').pending).toBe(1);
 });
 it('rejects a reviewed draft after procurement cost changes',()=>{
  const db=seed();db.exec("INSERT INTO flowers(name,cost_per_bunch) VALUES('Rose',100)");
  const draft=preparationSnapshot(db,'2026-10-15');
  db.exec("UPDATE flowers SET cost_per_bunch=200 WHERE name='Rose'");
  expect(()=>finalizeSheet(db,draft.date,draft.token)).toThrow('draft changed');
 });
 it('adds snapshot schema without rewriting historical GU dates or migration version',()=>{
  const file=path.join(os.tmpdir(),'bmf-snapshot-'+crypto.randomUUID()+'.db');
  let fixture=openDb(file);
  fixture.exec("INSERT INTO one_time_orders(id,date,delivery_date) VALUES('GU-test','2026-10-15','2026-10-15'); PRAGMA user_version=0");
  fixture.close();
  try {
   fixture=openDb(file,{dataMigrations:false});
   expect(fixture.prepare('SELECT date,delivery_date FROM one_time_orders').get()).toEqual({date:'2026-10-15',delivery_date:'2026-10-15'});
   expect(fixture.pragma('user_version',{simple:true})).toBe(0);
   expect(fixture.prepare("SELECT 1 FROM sqlite_master WHERE name='sheet_versions'").get()).toBeTruthy();
  } finally {
   fixture.close();
   for(const suffix of ['', '-wal', '-shm']) if(fs.existsSync(file+suffix))fs.unlinkSync(file+suffix);
  }
 });
 it('prepares a draft without auto-renewal or sends when assisted review is enabled',async()=>{
  const db=seed();
  db.exec("UPDATE deliveries SET status='DELIVERED',planned_date='2026-10-01'");
  const cyclesBefore=db.prepare('SELECT * FROM cycles ORDER BY id').all();
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bmf-assisted-'));
  const sender={sendMessage:vi.fn(async()=>true),sendDocument:vi.fn(async()=>true)};
  vi.stubEnv('OWNER_SHEET_DM','1');vi.stubEnv('GROUP_NIGHTLY_SUMMARY','1');vi.stubEnv('GROUP_SHEET_SEND','1');
  try {
   const scheduler=new GroupUpdatesScheduler({db,sender,groupJid:'test@g.us',ownerDm:['owner'],groupPostingPaused:false,delSheetDir:dir,today:()=> '2026-10-14'});
   const result=await scheduler.runOnce();
   expect(result.autoRenewed).toBe(0);expect(db.prepare('SELECT * FROM cycles ORDER BY id').all()).toEqual(cyclesBefore);
   expect(sender.sendMessage).not.toHaveBeenCalled();expect(sender.sendDocument).not.toHaveBeenCalled();
   expect(XLSX.utils.sheet_to_csv(XLSX.readFile(result.sheetPath).Sheets.Status)).toContain('DRAFT');
  } finally {
   vi.unstubAllEnvs();
   if(path.dirname(path.resolve(dir))!==path.resolve(os.tmpdir()))throw new Error('Unexpected temporary directory');
   fs.rmSync(dir,{recursive:true,force:true});
  }
 });
});
