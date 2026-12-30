import type {Archive, Grid} from './discovery';
import {buildPlan, needsDateOrder, stagesFor, validatePlan} from './planner';
import {reviewRefresh} from './refresh';
import {collisionKey} from './workflow';

/** A complete replacement can retain a decision only while both the work row and
 * its supporting evidence remain unchanged. Never match on a customer name. */
export function updateWorkList(a:Archive,index:number,incoming:Grid){
  if(!a.plan)throw Error('Open the work plan first.');
  const old=validatePlan(a.tables,a.plan);
  const support=old.links.find(l=>l.table===index);
  const key=index===old.table?old.fields.id:support?.key;
  if(key===undefined)throw Error('Choose a list in this business.');
  const diff=reviewRefresh(a,index,incoming,key);
  if(!diff.changed.length&&!diff.added.length&&!diff.removed.length)
    throw Error('No changes found. Your plan is already up to date.');
  const affected=new Set([...diff.changed,...diff.added].map(collisionKey));
  const main=diff.tables[old.table];
  if(!old.dateOrder&&needsDateOrder(main,old.fields)&&!needsDateOrder(a.tables[old.table],old.fields))
    throw Error('Your old list used ISO dates. Use YYYY-MM-DD in this update so dates can’t switch month and day.');
  const changedSupport=(cells:string[])=>support && (diff.removed.length>0||affected.has(collisionKey(cells[support.from])));
  const keep=new Set(main.rows.filter(r=>!changedSupport(r.cells)).map(r=>r.row));
  const reviews=old.reviews.filter(r=>keep.has(r.row));
  const nextStages=stagesFor(main,old.fields);
  const addedStages=nextStages.filter(s=>!old.stages.some(t=>t.label===s.label));
  const stages=old.stages.filter(s=>nextStages.some(t=>t.label===s.label));
  // The owner must decide whether an unfamiliar label means the work can proceed.
  for(const s of addedStages)stages.push({...s,kind:'pause'});
  const plan={...old,stages,reviews};
  const present=new Set(diff.tables[index].rows.map(r=>r.row));
  const next:Archive={...a,tables:diff.tables,plan,highWater:diff.highWater,
    origins:a.origins?.filter(x=>x.table!==index||present.has(x.row)),
    previous:{table:index,key,before:a.tables[index],at:new Date().toISOString(),origins:a.origins}};
  const projection=buildPlan(next.tables,plan);
  return {next,projection,diff,addedStages,reset:old.reviews.length-reviews.length};
}
