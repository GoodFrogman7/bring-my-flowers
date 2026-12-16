import { compareDeliverySheets, DeliveryWorkbook } from './sheetComparison';

export interface PilotDay {
  date: string;
  bot?: DeliveryWorkbook;
  staff?: DeliveryWorkbook;
  manualMinutes?: number;
  assistedMinutes?: number;
}

function percent(numerator: number, denominator: number) {
  return denominator ? Math.round(1000 * numerator / denominator) / 10 : null;
}

/** Preserve the declared calendar, including missed operating days. Only
 * release fixed fields. No customer values, source names, free text or paths. */
export function scorePilot(days: PilotDay[]) {
  if (!Array.isArray(days) || !days.length) throw Error('Declare the operating dates first.');
  const seen = new Set<string>();
  let previous = '';
  const calendar = days.map(({date,bot,staff,manualMinutes,assistedMinutes}) => {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000') ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date || date <= previous) {
      throw Error('Use distinct valid YYYY-MM-DD dates in increasing order.');
    }
    previous = date;
    const timed = manualMinutes !== undefined || assistedMinutes !== undefined;
    if (timed && ![manualMinutes, assistedMinutes].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 1440)) {
      throw Error('Enter both observed times in minutes for the same day or leave both out.');
    }
    for (const source of [bot,staff]) if (source) {
      if (source.date !== date) throw Error('Workbook date mismatch.');
      if (seen.has(source.source.sha256)) throw Error('Repeated workbook bytes. Do not count a source twice.');
      seen.add(source.source.sha256);
    }
    if (!bot || !staff || !bot.rows.length || !staff.rows.length) {
      if (timed) throw Error('Paired timing requires two non-empty plans.');
      return {date,status:'missing or empty plan' as const};
    }
    const comparison = compareDeliverySheets(bot,staff);
    const {metrics:m,collectionSummary:c} = comparison;
    // Physical rows stay in the denominator, ambiguous IDs never add to the numerator.
    const paired = m.uniquelyPairedRows;
    return {
      date, status:'compared' as const, draftRows:m.botRows, referenceRows:m.staffRows, paired,
      unpairedDraft:m.botRows-paired, unpairedReference:m.staffRows-paired,
      duplicateIdGroups:m.duplicateIdGroups, missingIds:m.missingIdBotRows+m.missingIdStaffRows,
      possibleCrossIdPairs:m.crossIdCandidatePairs,
      uniqueIdOverlapPct:percent(2*paired,m.botRows+m.staffRows),
      comparableCollect:c.comparableRows, differingCollect:c.differingRows, unknownCollect:c.unknownRows,
      differingNameOrAddress:comparison.uniqueIdPairs.filter(pair=>
        pair.differences.some(d=>d.field==='name'||d.field==='address')).length,
      manualMinutes:manualMinutes??null, assistedMinutes:assistedMinutes??null
    };
  });
  const measured = calendar.filter((d): d is Extract<typeof d,{status:'compared'}> => d.status === 'compared');
  const total = (value: (d: typeof measured[number])=>number) => measured.reduce((n,d)=>n+value(d),0);
  const timedDays = measured.filter(d=>d.manualMinutes!==null).length;
  const paired = total(d=>d.paired);
  return {
    meaning:'Plan IDs only. No inference of final approval, safe dispatch, deliveries, receipts or revenue. Timings are manually supplied.',
    plannedDays:days.length, comparedDays:measured.length, missingDays:days.length-measured.length,
    draftRows: total(d=>d.draftRows), referenceRows:total(d=>d.referenceRows), paired,
    uniqueIdOverlapPct:percent(2*paired,total(d=>d.draftRows+d.referenceRows)),
    comparableCollect:total(d=>d.comparableCollect), differingCollect:total(d=>d.differingCollect),
    unknownCollect:total(d=>d.unknownCollect), timedDays,
    manualMinusAssistedMinutes:timedDays ? Math.round(10*total(d=>(d.manualMinutes??0)-(d.assistedMinutes??0)))/10 : null,
    calendar
  };
}
