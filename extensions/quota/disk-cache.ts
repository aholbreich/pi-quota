import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { getAgentDir, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from './footer.ts';
import { readQuota } from './quota-readers.ts';

const ttl = 5 * 60_000;
const providers = new Set(['claude-code', 'github-copilot', 'openai-codex', 'xai', 'deepseek']);

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
}

// Reconstruct at both boundaries. Never stringify an object supplied by a provider or trust disk JSON.
function clean(provider: string, value: Snapshot | undefined): Snapshot | undefined {
  if (!validTime(value?.at)) return;
  const { at, balance, windows } = value;
  if (provider === 'deepseek') {
    if (balance && Number.isFinite(balance.amount) && ['CNY', 'USD'].includes(balance.currency)) {
      return { at, balance: { currency: balance.currency, amount: balance.amount } };
    }
  } else if (Array.isArray(windows) && windows.length > 0 && windows.length <= 2) {
    const labels = provider === 'github-copilot' ? ['M'] : provider === 'xai' ? ['W', 'M'] : ['5h', 'W'];
    if (windows.every(w => w && labels.includes(w.label) && Number.isFinite(w.used) && w.used >= 0 && w.used <= 100 && validTime(w.resetAt))) {
      return { at, windows: windows.map(({ label, used, resetAt }) => ({ label, used, resetAt })) };
    }
  }
}

function errno(error: unknown, code: string) {
  return (error as NodeJS.ErrnoException)?.code === code;
}

async function cacheFile(): Promise<string | undefined> {
  const profile = getAgentDir();
  const uid = process.getuid?.();
  if (uid === undefined || !isAbsolute(profile)) return;
  const root = await realpath(profile);
  const info = await lstat(root);
  if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o022)) return;
  // The profile may have been configured under a checkout. Never create extension state there,
  // or traverse a tree that another user can replace. A sticky temp parent permits test profiles.
  for (let dir = root; ; dir = dirname(dir)) {
    const st = await lstat(dir);
    if ((st.uid !== uid && st.uid !== 0) || ((st.mode & 0o022) && !(st.mode & 0o1000))) return;
    try { await lstat(join(dir, '.git')); return; }
    catch (e) { if (!errno(e, 'ENOENT')) throw e; }
    if (dir === dirname(dir)) break;
  }
  const cache = join(root, 'pi-quota-cache-v1');
  try { await mkdir(cache, { mode: 0o700 }); }
  catch (e) { if (!errno(e, 'EEXIST')) throw e; }
  const dir = await lstat(cache);
  if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077)) return;
  const file = join(cache, 'quota.sqlite');
  try { await (await open(file, 'wx', 0o600)).close(); }
  catch (e) { if (!errno(e, 'EEXIST')) throw e; }
  const st = await lstat(file);
  if (st.isFile() && st.uid === uid && st.nlink === 1 && !(st.mode & 0o077)) return file;
}

/** SQLite owns the cross-process compare-and-set; no lock is held during I/O to a provider.
 * A crashed reader leaves only a five-minute lease, and a late reader can't overwrite its successor. */
export function createSharedQuotaReader(read = readQuota, now = Date.now) {
  return async (provider: string, ctx: ExtensionContext): Promise<Snapshot | undefined> => {
    if (!providers.has(provider)) return;
    let previous: Snapshot | undefined;
    try {
      const key = provider !== 'claude-code' ? provider : provider + ':' + createHash('sha256')
        .update(resolve(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))).digest('hex');
      const file = await cacheFile();
      if (!file) return;
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(file);
      try {
        db.exec(`PRAGMA busy_timeout=100; PRAGMA trusted_schema=OFF;
          CREATE TABLE IF NOT EXISTS quota (key TEXT PRIMARY KEY, attempted INTEGER, pending INTEGER, snapshot TEXT)`);
        const attempted = now();
        const claim = db.prepare(`INSERT INTO quota(key, attempted, pending) VALUES (?, ?, 1)
          ON CONFLICT(key) DO UPDATE SET attempted=excluded.attempted, pending=1
          WHERE attempted <= ? OR attempted > ?`).run(key, attempted, attempted - ttl, attempted);
        const get = db.prepare('SELECT pending, substr(snapshot, 1, 2048) AS snapshot FROM quota WHERE key=?');
        // Beyond the live reader's 5s network timeout, return stale/unknown rather than re-fetching.
        const deadline = performance.now() + 5_500;
        while (true) {
          const row = get.get(key);
          if (typeof row?.snapshot === 'string') {
            try { previous = clean(provider, JSON.parse(row.snapshot)); } catch { /* corrupt cache */ }
          }
          if (claim.changes) break;
          if (!row?.pending || previous || performance.now() >= deadline || ctx.signal?.aborted) return previous;
          await delay(50);
        }
        let fresh: Snapshot | undefined;
        try { fresh = clean(provider, await read(provider, ctx)); } catch { /* cache failures, not their messages */ }
        db.prepare(`UPDATE quota SET pending=0, snapshot=coalesce(?,snapshot) WHERE key=? AND attempted=?`)
          .run(fresh ? JSON.stringify(fresh) : null, key, attempted);
        return fresh ?? previous;
      } finally { db.close(); }
    } catch { return previous; } // Untrusted/unavailable storage must not block work or expose error details.
  };
}

export const readSharedQuota = createSharedQuotaReader();
