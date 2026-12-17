import {addDays} from './dates';
import {dispatchCheck, Decision,Check} from './dispatchCheck';
import {dispatchSignals} from './dayLanguage';

/** Fixed signals only: never train on decision reasons, names, IDs or raw notes. */
export function reviewSignals(item:Check){
  const flags=dispatchSignals(item.source);
  return ['kind: '+item.kind,'matches: '+Math.min(item.candidates.length,2),
    ...Object.entries(flags).filter(([,v])=>v).map(([k])=>'signal: '+k)];
}

export type DayInput = {shop:string; date:string; roster:string; updates:string; origin?:'studio'};
type RecordEntry = Decision & {index:number; source:string};
export type Snapshot = {format:'daylist-1'; sample:boolean; input:DayInput; decisions:RecordEntry[]};

export function validDate(date: string) {
  return typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && addDays(date,0)===date;
}

/** Apply identical validation to restored downloads and on-device records.
 * Rebuild the route, discard unrelated keys and never trust stored counts. */
export function readSnapshot(raw: Snapshot) {
  const {shop,date,roster,updates}=raw?.input ?? {};
  if(raw?.format!=='daylist-1' || typeof raw.sample!=='boolean' ||
     typeof shop!=='string' || !shop.trim() || shop.length>60 || /[\u0000-\u001f]/.test(shop) ||
     !validDate(date) || typeof roster!=='string' || typeof updates!=='string' || !Array.isArray(raw.decisions))
    throw Error('Check the business name, date and saved workday.');
  const result=dispatchCheck(roster,updates);
  const prior=new Map<number,Decision>();
  const decisions=raw.decisions.map(({index,source,outcome,reason})=>{
    if(!Number.isInteger(index) || !result.cases[index] || prior.has(index) ||
       !['edit','unchanged'].includes(outcome) || typeof reason!=='string' ||
       !reason.trim() || reason.length>200 || source!==result.cases[index].source)
      throw Error('The saved decision no longer matches its source.');
    prior.set(index,{outcome,reason});
    return {index,source,outcome,reason};
  });
  const input:DayInput={shop:shop.trim(),date,roster,updates};
  if(raw.input.origin==='studio')input.origin='studio';
  return {saved:{format:raw.format,sample:raw.sample,input,decisions}, result, prior};
}
