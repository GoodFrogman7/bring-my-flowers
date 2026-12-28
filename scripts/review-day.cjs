'use strict';
// Keep the renewal engine's customer IDs out of its ordinary application logs.
process.env.LOG_LEVEL = 'silent';
const {makeReviewDraft} = require('../dist/business/planAudit.js');
const [master,date,destination,...extra] = process.argv.slice(2);
try {
  if (!destination || extra.length) throw Error('Provide Master.xlsx YYYY-MM-DD DRAFT-YYYY-MM-DD.xlsx');
  const report = makeReviewDraft(master,date,destination);
  console.log('Comparison only. Follow the shop sheet for every dispatch and payment.');
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(error.message);
  process.exitCode=1;
}
