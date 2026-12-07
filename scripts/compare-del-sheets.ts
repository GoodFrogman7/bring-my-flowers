/** Explicit workbook comparison: never opens a database or rewrites source files. */
import * as fs from 'fs';
import * as path from 'path';
import { compareDeliverySheets, readDeliveryWorkbook } from '../src/business/sheetComparison';

const USAGE = 'Usage: npx ts-node scripts/compare-del-sheets.ts --bot <bot.xlsx> --staff <reference.xlsx> [--date YYYY-MM-DD] [--bot-sheet <tab>] [--staff-sheet <tab>] [--out <new-report.json>]';

export function runComparisonCli(args: string[]): void {
  if (args.length === 1 && ['--help','-h'].includes(args[0])) { console.log(USAGE); return; }
  const allowed = new Set(['--bot','--staff','--date','--bot-sheet','--staff-sheet','--out']);
  const options: Record<string,string> = {};
  for (let i=0;i<args.length;i+=2) {
    const flag=args[i], value=args[i+1];
    if (!allowed.has(flag) || !value || value.startsWith('--') || options[flag] !== undefined) {
      throw new Error(`Legacy DB/directory syntax is no longer supported: it mixed current DB state with historical plans and could migrate the DB. Use explicit workbook files. No database was opened.\n${USAGE}`);
    }
    options[flag]=value;
  }
  if (!options['--bot'] || !options['--staff']) throw new Error(USAGE);
  const output=options['--out'] ? path.resolve(options['--out']) : null;
  if (output && (!/\.json$/i.test(output) || fs.existsSync(output))) {
    throw new Error('Output must be a new .json file; existing files and source workbooks will not be overwritten.');
  }
  const bot=readDeliveryWorkbook(options['--bot'],{date:options['--date'],sheetName:options['--bot-sheet']});
  const staff=readDeliveryWorkbook(options['--staff'],{date:options['--date'],sheetName:options['--staff-sheet']});
  const result=compareDeliverySheets(bot,staff);
  const json=JSON.stringify(result,null,2)+'\n';
  if (output) {
    fs.mkdirSync(path.dirname(output),{recursive:true});
    fs.writeFileSync(output,json,{flag:'wx'});
    console.log(JSON.stringify({report:output,date:result.date,metrics:result.metrics,
      collect:result.collectionSummary,interpretation:result.interpretation},null,2));
  } else console.log(json);
}

if (require.main === module) {
  try { runComparisonCli(process.argv.slice(2)); }
  catch(error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode=1; }
}
