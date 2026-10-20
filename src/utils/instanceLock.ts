import * as fs from 'fs';
import * as path from 'path';
import logger from './logger';

/**
 * Single-instance lock for business mode, so two bots do not fight over WhatsApp
 * and port 8787. A lock whose PID is no longer running is treated as stale.
 */
export function acquireBusinessLock(lockDir = './data'): () => void {
  fs.mkdirSync(lockDir, { recursive: true });
  const lockPath = path.join(lockDir, 'business.lock');

  const existingPid = readLockPid(lockPath);
  if (existingPid !== undefined && isProcessRunning(existingPid)) {
    logger.error({ pid: existingPid, lockPath }, 'Another business bot is already running');
    console.error(`\nBring My Flowers is already running (pid ${existingPid}).\n   Close that copy or delete ${lockPath} if it is stale.\n`);
    process.exit(1);
  }

  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));

  const release = () => {
    if (readLockPid(lockPath) !== process.pid) return;
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Already removed; nothing left to release.
    }
  };
  process.on('exit', release);
  return release;
}

/** PID recorded in the lock file, or undefined if the file is missing or unreadable. */
function readLockPid(lockPath: string): number | undefined {
  try {
    return (JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid: number }).pid;
  } catch {
    return undefined;
  }
}

/** Signal 0 only checks that the process exists. */
function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
