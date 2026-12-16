import * as fs from 'node:fs';
import * as path from 'node:path';
import { scorePilot } from '../src/business/pilotScore';
import { readDeliveryWorkbook } from '../src/business/sheetComparison';

/** Run with a trusted local calendar, not a document supplied by a prospect. */
export function runPilotScore(calendarFile: string) {
  const file = fs.realpathSync(calendarFile);
  const root = path.dirname(file);
  const days: unknown = JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  if (!Array.isArray(days) || days.length > 90) throw Error('Use a calendar of at most 90 days.');
  return scorePilot(days.map(day=>{
    if (!day || typeof day.date !== 'string') throw Error('Each day needs a service date.');
    function load(source: unknown, tab: unknown) {
      if (source===undefined) return undefined;
      if (typeof source!=='string' || !/\.xlsx$/i.test(source) || path.isAbsolute(source) ||
          source.split(/[\\/]/).includes('..') || source.includes(':')) {
        throw Error('Use local .xlsx paths inside the calendar folder.');
      }
      if (tab!==undefined && typeof tab!=='string') throw Error('Supply a worksheet name.');
      const input=fs.realpathSync(path.join(root,source));
      const relative=path.relative(root,input);
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('File outside calendar directory.');
      return readDeliveryWorkbook(input,{date:day.date,sheetName:tab});
    }
    return {date:day.date, bot:load(day.bot,day.botSheet), staff:load(day.staff,day.staffSheet),
      manualMinutes:day.manualMinutes, assistedMinutes:day.assistedMinutes};
  }));
}

if (require.main===module) {
  try {
    if (process.argv.length!==3) throw Error('Usage: npm run pilot:score -- .pilot/calendar.json');
    console.log(JSON.stringify(runPilotScore(process.argv[2]),null,2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not compare plans.');
    process.exitCode=1;
  }
}
