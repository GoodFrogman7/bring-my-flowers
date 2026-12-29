import type {Archive,DataRow} from './discovery';
import type {Routine} from './workQueue';
import {runQueue} from './workQueue';
import {refreshRecords} from './refresh';
import {isoDay,plain} from './studioImport';
import {units,usableColumn} from './workflow';

export type Answer={number:number;row:number;field:number;value:string};
export type Origin={table:number;row:number;fields:number[]};

/** Ask only for a missing measurement or date required by this check. Never
 * request a guessed ID, signoff, status or payment confirmation. */
export function questionsForRow(a:Archive,r:Routine,row:DataRow){
  const t=a.tables[r.table],fields=new Map<number,'date'|'number'|'conflict'>();
  const consider=(field:number,kind:'date'|'number')=>{
    if(row.cells[field]!==''||!usableColumn(t.headers[field])||field===r.id||field===r.status)return;
    fields.set(field,fields.has(field)&&fields.get(field)!==kind?'conflict':kind);
  };
  if(r.kind==='due')consider(r.value,'date');
  if(r.kind==='stock'){consider(r.value,'number');consider(r.limit,'number');}
  for(const c of r.workflow?.all??[]){
    if(c.op==='due')consider(c.field,'date');
    if(['atMost','atLeast','belowField','aboveField'].includes(c.op))consider(c.field,'number');
    if(['aboveField','belowField'].includes(c.op))consider(Number(c.arg),'number');
  }
  return [...fields].flatMap(([field,kind])=>kind==='conflict'?[]:[{
    field,kind,question:row.cells[r.id]+' · What should “'+t.headers[field]+'” be?'
  }]);
}

export function answerMissing(a:Archive,input:Answer):Archive{
  const r=a.routines?.find(x=>x.number===input.number&&x.enabled&&!x.retired);
  if(!r)throw Error('Choose an active routine.');
  const t=a.tables[r.table],target=t.rows.find(row=>row.row===input.row);
  const eligible=new Set<number>();
  runQueue(a,r,undefined,r.number,eligible);
  if(!target||!eligible.has(target.row))
    throw Error('Only held records with a missing date or quantity can be answered.');
  const item=questionsForRow(a,r,target).find(q=>q.field===input.field);
  if(!item)throw Error('Only fill a required blank. Change existing records in the original list.');
  let value=plain(input.value,24);
  if(item.kind==='date')value=isoDay(value);
  else if(units(value)===null)throw Error('Confirm a nonnegative quantity in the same units. Leave unknowns unanswered.');
  const cells=target.cells.slice();cells[item.field]=value;
  const updated=refreshRecords(a,r.table,{...t,rows:t.rows.map(row=>row===target?{...row,cells}:row)},r.id,0);
  const previous=a.origins?.find(x=>x.table===r.table&&x.row===input.row);
  const row=updated.highWater![r.table];
  const origins=updated.origins??[];
  return {...updated,origins:[...origins,{table:r.table,row,fields:[...(previous?.fields??[]),item.field]}]};
}
