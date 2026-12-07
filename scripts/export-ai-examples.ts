/** Export only explicitly reviewed examples; does not read business.db or chat logs. */
import { createHash } from 'crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { exportLearningDataset } from '../src/ai/learning';

function main(): void {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) throw new Error('Usage: ts-node scripts/export-ai-examples.ts reviewed-examples.json NEW-output-directory');
  if (statSync(input).size > 50_000_000) throw new Error('The review manifest exceeds 50 MB');
  const content = readFileSync(input, 'utf8');
  // Validate everything before creating any output. An invalid example fails the batch.
  const dataset = exportLearningDataset(JSON.parse(content));
  const directory = resolve(output);
  // Existing exports are immutable; choose a new versioned directory each time.
  mkdirSync(directory, { recursive: false });
  for (const split of ['train', 'validation', 'test'] as const) {
    writeFileSync(join(directory, `${split}.jsonl`), dataset[split], { flag: 'wx' });
  }
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify({
    ...dataset.summary, inputSha256: createHash('sha256').update(content).digest('hex'),
    createdAt: new Date().toISOString()
  }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(dataset.summary, null, 2));
}

try { main(); }
catch (error) { console.error(error instanceof Error ? error.message : 'Export failed'); process.exitCode = 1; }
