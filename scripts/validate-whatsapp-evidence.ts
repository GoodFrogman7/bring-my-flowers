/** Read-only browser-capture validation. No business database, ingestion, or messaging imports. */
import { createHash, randomUUID } from 'crypto';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { TextDecoder } from 'util';
import { analyzeWhatsAppCapture, WhatsAppEvidenceOptions } from '../src/business/whatsappEvidence';

const MAX_BYTES = 64 * 1024 * 1024;
const USAGE = 'Usage: npm run evidence:whatsapp -- capture.json [NEW-output.json] [--output NEW-output.json] [--display-timezone America/New_York --timezone-evidence "verified source reference"]';

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) { console.log(USAGE); return; }
  if (!args[0] || args[0].startsWith('-')) throw new Error(USAGE);
  const inputPath = resolve(args[0]);
  let output: string | undefined;
  let timeZone: string | undefined;
  let evidenceRef: string | undefined;
  const flags = new Set<string>();
  for (let i = 1; i < args.length; i++) {
    const argument = args[i];
    if (!argument.startsWith('-')) {
      if (output !== undefined) throw new Error('Only one output path is allowed');
      output = argument;
      continue;
    }
    if (!['--output', '--display-timezone', '--timezone-evidence'].includes(argument)) throw new Error(`Unknown option: ${argument}`);
    if (flags.has(argument)) throw new Error(`Repeated option: ${argument}`);
    flags.add(argument);
    const value = args[++i];
    if (!value?.trim() || value.startsWith('--')) throw new Error(`${argument} requires a nonempty value`);
    if (argument === '--output') {
      if (output !== undefined) throw new Error('Only one output path is allowed');
      output = value;
    } else if (argument === '--display-timezone') timeZone = value;
    else evidenceRef = value;
  }
  if ((timeZone === undefined) !== (evidenceRef === undefined)) {
    throw new Error('--display-timezone and --timezone-evidence must be supplied together');
  }
  const outputPath = resolve(output ?? join('.local-ai', 'evidence',
    `whatsapp-validated-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.json`));
  const canonical = (path: string): string => process.platform === 'win32' ? path.toLowerCase() : path;
  let actualOutputPath = outputPath;
  try { actualOutputPath = realpathSync(outputPath); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (canonical(realpathSync(inputPath)) === canonical(actualOutputPath) || canonical(inputPath) === canonical(outputPath)) {
    throw new Error('The output path must differ from the source capture path');
  }
  const info = statSync(inputPath);
  if (!info.isFile()) throw new Error('The source capture must be a regular file');
  if (info.size > MAX_BYTES) throw new Error('The source capture exceeds the 64 MiB file limit');
  const bytes = readFileSync(inputPath);
  // Recheck after reading in case the source grew between stat and read.
  if (bytes.length > MAX_BYTES) throw new Error('The source capture exceeds the 64 MiB file limit');
  let input: unknown;
  try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('The source capture is not valid UTF-8 JSON'); }
  const options: WhatsAppEvidenceOptions = { sourceSha256: createHash('sha256').update(bytes).digest('hex') };
  if (timeZone !== undefined && evidenceRef !== undefined) options.verifiedDisplayTimezone = { timeZone, evidenceRef };
  // An invalid record, duplicate ID, or invalid timezone rejects the entire batch before any output.
  const analysis = analyzeWhatsAppCapture(input, options);
  const report = { reportSchemaVersion: 1, createdAt: new Date().toISOString(), sourcePath: inputPath, ...analysis };
  mkdirSync(dirname(outputPath), { recursive: true });
  try { writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('The output already exists; choose a new output path. Nothing was overwritten.');
    throw error;
  }
  // The report contains private raw evidence; stdout deliberately contains only provenance and counts.
  console.log(JSON.stringify({ outputPath, sourceSha256: analysis.sourceSha256,
    timezoneEvidenceSupplied: options.verifiedDisplayTimezone !== undefined, summary: analysis.summary }, null, 2));
}

try { main(); }
catch (error) { console.error(error instanceof Error ? error.message : 'Evidence validation failed'); process.exitCode = 1; }
