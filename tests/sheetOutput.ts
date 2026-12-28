import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';

// Each test starts without an export directory, just like a fresh install.
export function useSheetOutput() {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bmf-sheets-'));
  });
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });
  return () => join(root, 'sheets');
}
