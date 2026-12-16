import type {BusinessDb} from './db';
import {addDays} from './dates';
import {plannedRows} from './delSheet';
import {renewalRecords} from './paymentRun';
import {pendingCollections} from './qaTools';
import {getSourceFreshness} from './deliveryEvidence';
import {connection,horizon,validateOperations,Contract,Visit} from './dayOperations';

function paise(value:number) {
  const cents=Math.round(value*100);
  if(!Number.isSafeInteger(cents) || cents<=0 || Math.abs(value*100-cents)>0.00001)
    throw Error('Check collection amounts before export.');
  return cents;
}

/** One consistent, read-only projection of the console. Never serialize
 * whole source rows: in particular, exclude addresses, contacts and chat. */
export function exportOperations(db:BusinessDb,code:string,asOf:string,preview:boolean) {
  const {workspace,shop}=connection(code);
  return db.transaction(()=>{
    const renewalByRef=new Map(renewalRecords(db,asOf,21).map(r=>[r.subscriptionId,r.lastDelivery]));
    const contracts=db.prepare("SELECT s.id ref,c.id,c.name,s.package_name plan,s.status,s.is_gift gift "+
      "FROM subscriptions s JOIN customers c ON c.id=s.customer_id ORDER BY c.name,c.id,s.id")
      .all() as Array<Omit<Contract,'gift'|'renewalAfter'>&{gift:number}>;
    const subscriptions=contracts.map(s=>({...s,gift:!!s.gift,renewalAfter:renewalByRef.get(s.ref)??null}));
    const pending=pendingCollections(db,20001);
    const balances=pending.topDebtors.map(({id,name,owed})=>({id,name,paise:paise(owed)}));
    const visits:Visit[]=[];
    for(let offset=0;offset<=horizon;offset++){
      const date=addDays(asOf,offset);
      for(const v of plannedRows(db,date)){
        visits.push({date,id:v.id,name:v.name,zone:v.zone,slot:v.timeSlot,
          paise:v.collect==='' ? null : paise(v.collect)});
      }
    }
    const {warnings}=getSourceFreshness(db,asOf);
    const file=validateOperations({format:'daylist-ops-1',workspace,shop,asOf,preview,
      exportedAt:new Date().toISOString(),subscriptions,balances,visits,warnings},workspace,shop);
    if(Buffer.byteLength(JSON.stringify(file))>3500000) throw Error('Too large for a portable snapshot.');
    return file;
  }).deferred();
}
