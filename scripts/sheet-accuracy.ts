/**
 * Retired: the old report conflated staff plans/current DB regeneration with
 * completed deliveries and opened a migrating database connection. Keep this
 * entry point as a clear failure for old commands; it accesses no input files.
 */
export function runRetiredAccuracyCli(): never {
  throw new Error([
    'The legacy accuracy command is retired. No database or report was opened or changed.',
    'Old details.json/accuracy reports do not establish completed-delivery accuracy or authorize a 95% dispatch gate.',
    'Compare preserved workbook versions instead:',
    'npm run compare:sheets -- --bot <bot.xlsx> --staff <reference.xlsx> --out <new-report.json>',
    'See docs/EVIDENCE-RECONCILIATION.md. Final approval, payments and delivery outcomes require separate evidence.'
  ].join('\n'));
}

if (require.main === module) {
  try { runRetiredAccuracyCli(); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode=1; }
}
