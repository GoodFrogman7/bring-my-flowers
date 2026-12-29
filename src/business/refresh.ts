import type {Origin} from './ownerInput';
import {Archive,DataRow,Grid,validateGrids} from './discovery';
import {stableKey,collisionKey,usableColumn} from './workflow';

export type RefreshState={table:number;key:number;before:Grid;at:string;origins?:Origin[]};
export function requiredKeys(a:Archive,index:number){
  const keys=new Set<number>();
  for(const r of a.routines??[])if(!r.retired){
    if(r.table===index)keys.add(r.id);
    if(r.workflow?.link?.table===index)keys.add(r.workflow.link.key);
  }
  return [...keys];
}
function byKey(t:Grid,key:number){
  const rows=new Map<string,DataRow>();
  for(const r of t.rows){
    const id=stableKey(r.cells[key]);
    if(!id||rows.has(id))throw Error('Check '+t.title+' · row '+r.row+'. Each '+t.headers[key]+' must be present and unique, including case and width variants.');
    rows.set(id,r);
  }
  return rows;
}

/** Full snapshots only. An immutable workspace row number identifies one
 * version of a record, never its position in a subsequent spreadsheet. */
export function reviewRefresh(a:Archive,index:number,incoming:Grid,key:number){
  const current=a.tables[index];
  if(!Number.isInteger(index)||!current||!Number.isInteger(key)||!current.headers[key]||!usableColumn(current.headers[key]))
    throw Error('Choose the table and its stable identifier.');
  if(a.task?.table===index)throw Error('This table is used for model training. Preserve it and start a separate workspace, or reset the model first.');
  if(requiredKeys(a,index).some(i=>i!==key))throw Error('Match the ID used by every current routine on this table. Retire conflicting mappings first.');
  const next=validateGrids([incoming])[0];
  const order=current.headers.map(h=>next.headers.indexOf(h));
  if(order.includes(-1)||next.headers.length!==order.length)
    throw Error('Use the same column names. Column order can change. Check the selection and any renamed fields.');
  const aligned={...next,headers:current.headers,rows:next.rows.map(r=>({row:r.row,cells:order.map(n=>r.cells[n])}))};
  const fresh=byKey(aligned,key),old=new Map<string,DataRow>();
  const unchanged:DataRow[]=[],revised:DataRow[]=[],added:string[]=[],changed:string[]=[],removed:string[]=[];
  // Quarantined old rows can leave only in a reviewed full replacement.
  // No ambiguous ID can transfer a prior completion to its clean successor.
  const counts=new Map<string,number>();
  for(const r of current.rows){
    const k=collisionKey(r.cells[key]);counts.set(k,(counts.get(k)??0)+1);
  }
  let recovered=false;
  for(const r of current.rows){
    const k=stableKey(r.cells[key]);
    if(!k||counts.get(k)!==1){
      removed.push('Prior row '+r.row+' · '+(r.cells[key]||'missing ID'));
      if(k&&fresh.get(k)?.cells[key]===r.cells[key])recovered=true;
    }else old.set(k,r);
  }
  const last=current.rows[current.rows.length-1].row;
  let cursor=Math.max(last,a.highWater?.[index]??0);
  for(const [id,r] of fresh){
    const prior=old.get(id);
    if(prior&&prior.cells[key]!==r.cells[key])throw Error('Check the exact spelling of '+current.headers[key]+' on incoming row '+r.row+'. IDs changed case or width.');
    if(prior&&prior.cells.every((v,i)=>v===r.cells[i]))unchanged.push(prior);
    else{
      revised.push({row:++cursor,cells:r.cells});
      (prior?changed:added).push(r.cells[key]);
    }
  }
  for(const [id,r] of old)if(!fresh.has(id))removed.push(r.cells[key]);
  if(!unchanged.length&&!changed.length&&!recovered)throw Error('No IDs overlap. Check the destination or start a separate workspace.');
  const rows=unchanged.sort((a,b)=>a.row-b.row).concat(revised);
  const tables=validateGrids(a.tables.map((t,i)=>i===index?{...current,rows}:t));
  const highWater={...a.highWater,[index]:cursor};
  return {added,changed,removed,unchanged:unchanged.length,tables,highWater};
}

export function refreshRecords(a:Archive,index:number,incoming:Grid,key:number,removedCount:number):Archive{
  const update=reviewRefresh(a,index,incoming,key);
  if(removedCount!==update.removed.length)throw Error('Review and confirm the number of records leaving the current list.');
  if(!update.added.length&&!update.changed.length&&!removedCount)throw Error('This list already matches. No changes needed.');
  const remaining=new Set(update.tables[index].rows.map(r=>r.row));
  const origins=a.origins?.filter(x=>x.table!==index||remaining.has(x.row));
  return {...a,tables:update.tables,highWater:update.highWater,origins,
    previous:{table:index,key,before:a.tables[index],at:new Date().toISOString(),origins:a.origins}};
}
export function undoRefresh(a:Archive):Archive{
  const p=a.previous;
  if(!p||p.table===a.task?.table)throw Error('There is no reversible refresh for this workspace.');
  const tables=validateGrids(a.tables.map((t,i)=>i===p.table?p.before:t));
  return {...a,tables,origins:p.origins,previous:undefined};
}
