// Suppress the normal renewal log, which otherwise contains individual IDs.
process.env.LOG_LEVEL = 'silent';
import { auditPlans } from '../src/business/planAudit';
import * as fs from 'node:fs';

const [master,firstPlan,staff,from,through,output,flag,...extra]=process.argv.slice(2);
if (!output || !/\.json$/i.test(output) || (flag && flag!=='--history') || extra.length) {
  throw Error('Provide Master.xlsx first-plan-date staff-folder from through new-report.json [--history]');
}
if (fs.existsSync(output)) throw Error('Choose a new report path. Existing reports are preserved.');
const report=auditPlans({master,firstPlan,staff,from,through,history:flag==='--history'});
fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({mode:report.mode,days:report.days.length,gaps:report.gaps,
  identicalCopies:report.repeats,...report.totals,scope:report.scope}));
