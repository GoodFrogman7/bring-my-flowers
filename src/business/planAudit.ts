import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { openDb } from './db';
import { parseRestrictions } from './parse';
import { addDays, daysBetween } from './dates';
import { deliveryWorkbook, importedHistory } from './delSheet';
import { importMaster } from './importMaster';
import { autoRenewDueSubscriptions } from './renewal';
import { validDate } from './preparation';
import { compareDeliverySheets, deliveryDateFromFilename, readDeliveryWorkbook, parseDeliveryBytes } from './sheetComparison';

export interface AuditOptions {
  master: string;
  firstPlan: string; // First day for which this snapshot was available before dispatch.
  from: string;
  through: string;
  staff: string;
  history?: boolean;
}

/** Strict pairing deliberately leaves every row of an ambiguous ID for review. */
export function overlap(staff: number, draft: number, paired: number): number | null {
  return staff + draft ? 2 * paired / (staff + draft) : null;
}

export function selectPlans(dir: string, from: string, through: string) {
  const plans = new Map<string, { file: string; hash: string }>();
  let repeats = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/\.xlsx$/i.test(name) || /^~\$/.test(name) ||
        (!/^\d{4}-\d{2}-\d{2}\.xlsx$/i.test(name) && !/\bdel\s+sheet\b/i.test(name))) continue;
    const date = deliveryDateFromFilename(name);
    if (!date) throw new Error('Undated staff workbook. Use YYYY-MM-DD.xlsx for each day.');
    if (date < from || date > through) continue;
    const file = path.join(dir,name);
    const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const previous = plans.get(date);
    if (previous) {
      if (previous.hash !== hash) throw new Error(`Conflicting workbooks on ${date}. Choose the approved version in a separate folder.`);
      repeats++;
    } else plans.set(date,{file,hash});
  }
  if (!plans.size) throw new Error('No dated staff workbooks in range.');
  return { plans, repeats };
}

/**
 * One-day shadow run. The owner supplies a fresh snapshot taken immediately
 * before the selected plan. Never open the installed database or a bot session.
 */
export function makeReviewDraft(master:string, date:string, output:string) {
  validDate(date);
  if (!/\.xlsx$/i.test(master) || !/^DRAFT-\d{4}-\d{2}-\d{2}(?:-[0-9]+)?\.xlsx$/i.test(path.basename(output))
      || deliveryDateFromFilename(path.basename(output))!==date)
    throw Error('Use a Master .xlsx and a new DRAFT-YYYY-MM-DD.xlsx file for the selected day.');
  if (fs.existsSync(output)) throw Error('A draft already exists. Preserve it and choose a fresh folder or revision number.');
  const db=openDb(':memory:',{dataMigrations:false});
  try {
    const imported=importMaster(db,master,{asOf:date});
    if (!imported.customers && !imported.oneTimeOrders) throw Error('Master has no usable records.');
    autoRenewDueSubscriptions(db,addDays(date,-1));
    const {workbook,result}=deliveryWorkbook(db,date);
    const warnings=workbook.Sheets.Status
      ? XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Status,{header:1}).slice(2) : [];
    const out=XLSX.utils.book_new();
    const status=XLSX.utils.aoa_to_sheet([
      ['DRAFT FOR COMPARISON ONLY',date],
      ['Shop list controls all deliveries and payments.'],
      ['Use the current Master plus every confirmed change. This import cannot see later messages.'],
      ['Check the intended date, restrictions, delivery details and cash with the owner.'],
      ['Rows on draft',result.rows], ['Skipped source rows including empty or unused rows',imported.skippedRows],
      ['Checks in this list',warnings.length],...warnings
    ]);
    status['!cols']=[{wch:54},{wch:95}];
    XLSX.utils.book_append_sheet(out,status,'Read first');
    XLSX.utils.book_append_sheet(out,workbook.Sheets.Sheet1,'Draft for comparison');
    const bytes=XLSX.write(out,{type:'buffer',bookType:'xlsx'}) as Buffer;
    fs.writeFileSync(output,bytes,{flag:'wx',mode:0o600});
    return {date,rows:result.rows,warnings:warnings.length,skippedSourceRows:imported.skippedRows};
  } finally { db.close(); }
}

export function auditPlans(o:AuditOptions) {
  [o.from,o.through,o.firstPlan].forEach(validDate);
  if (o.through < o.from || daysBetween(o.firstPlan,o.through)>366 || daysBetween(o.from,o.through)>366)
    throw new Error('Choose an ordered range of at most one year.');
  if (o.history ? o.through>=o.firstPlan : o.from<o.firstPlan)
    throw new Error('Keep prior calendar reconstruction and later forecasts in separate runs.');
  const { plans, repeats } = selectPlans(o.staff,o.from,o.through);
  const db = openDb(':memory:', {dataMigrations:false});
  try {
    const imported = importMaster(db,o.master,{asOf:o.firstPlan});
    if (!imported.customers && !imported.oneTimeOrders) throw new Error('Master has no usable records.');
    const days=[], gaps:string[]=[];
    const current = db.prepare('SELECT status FROM subscriptions WHERE customer_id=? ORDER BY id DESC LIMIT 1');
    const order = db.prepare('SELECT 1 FROM one_time_orders WHERE id=?');
    const automatic = db.prepare(`SELECT 1 FROM subscriptions s JOIN cycles c ON c.subscription_id=s.id
      JOIN deliveries d ON d.cycle_id=c.id WHERE s.customer_id=? AND c.remarks='Auto-created on renewal'
      AND COALESCE(NULLIF(d.changed_date,''),d.planned_date)=? LIMIT 1`);
    const issues = db.prepare("SELECT COUNT(*) n FROM master_review WHERE plan_date IN (?, '')");
    for (let date=o.history?o.from:o.firstPlan;date<=o.through;date=addDays(date,1)) {
      // Simulate the original nightly scheduler even on days with no reference file.
      // Nothing from a comparison is fed back into the next plan.
      if (!o.history) autoRenewDueSubscriptions(db,addDays(date,-1));
      if (date<o.from) continue;
      const ref=plans.get(date);
      if (!ref) { gaps.push(date); continue; }
      const staff=readDeliveryWorkbook(ref.file,{date});
      if (staff.source.sha256!==ref.hash) throw new Error(`Staff file changed while reading ${date}`);
      if (o.history) {
        const rows=importedHistory(db,date,o.firstPlan);
        const count=(ids:(string|null)[])=>{
          const map=new Map<string,number>();
          for(const id of ids) if(id) map.set(id,(map.get(id)??0)+1);
          return map;
        };
        const a=count(staff.rows.map(r=>r.id)), b=count(rows.map(r=>r.id));
        const paired=[...a].filter(([id,n])=>n===1 && b.get(id)===1).length;
        days.push({date,staff:staff.rows.length,draft:rows.length,paired});
        continue;
      }
      const {workbook}=deliveryWorkbook(db,date);
      const bytes=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'}) as Buffer;
      const draft=parseDeliveryBytes(bytes,{path:'',filename:date+'.xlsx',sizeBytes:bytes.length,
        sha256:createHash('sha256').update(bytes).digest('hex'),modifiedUtc:''},{date,sheetName:'Sheet1'});
      const c=compareDeliverySheets(draft,staff), m=c.metrics;
      const matched = new Set(c.uniqueIdPairs.map(p=>p.id));
      const dup = new Set(c.duplicateIdGroups.map(g=>g.id));
      const misses={ambiguous:0,absent:0,held:0,closed:0,otherDateOrReview:0};
      let autoOnly=0;
      // Only physical row numbers and fixed labels may leave this process.
      // Never include filenames, IDs, addresses, phone numbers, or raw remarks.
      const reviewRows:Record<string,number[]> = {};
      function flag(reason:string, row:number) {
        (reviewRows[reason] ??= []).push(row);
      }
      for (const {id,row} of staff.rows) {
        if (id && matched.has(id)) continue;
        let cause:keyof typeof misses;
        if (!id || dup.has(id)) cause='ambiguous';
        else {
          const sub=current.get(id) as {status:string}|undefined;
          if (!sub && !order.get(id)) cause='absent';
          else if (sub?.status==='HOLD') cause='held';
          else if (sub?.status==='CLOSED') cause='closed';
          else cause='otherDateOrReview';
        }
        misses[cause]++;
        flag(cause,row);
      }
      for (const row of draft.rows) if (!row.id || !matched.has(row.id)) flag('draftUnpaired',row.row);
      for (const {id} of draft.rows) {
        if (id && !matched.has(id) && automatic.get(id,date)) autoOnly++;
      }
      const critical=['name','address','zone','timeslot','flowerrestriction','extrainstruction'];
      const fieldDiffs=Object.fromEntries(critical.map(field=>[field,
        c.uniqueIdPairs.filter(p=>p.differences.some(d=>d.field===field)).length]));
      const normalized = (value:unknown) => parseRestrictions(value).map(x=>x.toLowerCase()).sort().join('|');
      for (const pair of c.uniqueIdPairs) {
        const row=pair.staffRow.row;
        if (normalized(pair.botRow.fields.flowerrestriction?.value)!==normalized(pair.staffRow.fields.flowerrestriction?.value))
          flag('restriction',row);
        if (pair.money.statedCollect.comparison==='different') flag('collection',row);
        if (pair.collectionReview.length || pair.money.statedCollect.comparison==='unknown') flag('collectionReview',row);
        if (pair.money.pack.comparison==='different') flag('pack',row);
        if (String(pair.botRow.fields.finalnumberofdelivery?.value).startsWith('Renewal estimate'))
          flag('renewal',row);
        for (const diff of pair.differences) {
          if (['address','zone','timeslot','name','extrainstruction'].includes(diff.field)) flag(diff.field,row);
        }
      }
      const restrictionReview=reviewRows.restriction?.length??0;
      const estimatedRenewals=reviewRows.renewal?.length??0;
      for(const rows of Object.values(reviewRows)) rows.sort((a,b)=>a-b);
      const issuesForDate=(issues.get(date) as {n:number}).n;
      days.push({date,age:daysBetween(o.firstPlan,date)+1,staff:m.staffRows,draft:m.botRows,
        paired:m.uniquelyPairedRows,misses,reviewRows,autoOnly,issuesForDate,restrictionReview,estimatedRenewals,duplicateGroups:m.duplicateIdGroups,
        differentPack:c.uniqueIdPairs.filter(p=>p.money.pack.comparison==='different').length,
        collectionChecks:c.collectionSummary.comparableRows,collectionDifferences:c.collectionSummary.differingRows,
        fieldDiffs,stableFields:c.uniqueIdPairs.filter(p=>!p.differences.some(d=>critical.includes(d.field)) &&
          p.money.pack.comparison==='equal').length});
    }
    const totals=days.reduce((t,d)=>({staff:t.staff+d.staff,draft:t.draft+d.draft,paired:t.paired+d.paired}),
      {staff:0,draft:0,paired:0});
    return {mode:o.history?'retrospective calendar reconstruction':'nightly simulation without new messages',
      firstPlan:o.firstPlan,from:o.from,through:o.through,repeats,gaps,days,totals:{...totals,
        overlap:overlap(totals.staff,totals.draft,totals.paired)},skippedSourceRows:imported.skippedRows,
      scope:'Only unique exact order IDs on the same day count. No dispatch, delivery or payment is verified.'};
  } finally { db.close(); }
}
