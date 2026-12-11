import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { refreshInterval, type Snapshot } from '../core/snapshot.ts';
import { providerById, readQuota, type Provider } from '../providers/index.ts';
import type { QuotaContext, Reader } from './quota-service.ts';

const latestTime = 8.64e15;
// Beyond the live reader's 5 s network timeout, return stale or unknown rather than reading again.
const peerWait = 5_500;

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= latestTime;
}

function validWindows(provider: Provider, windows: Snapshot['windows']): windows is NonNullable<Snapshot['windows']> {
  return Array.isArray(windows) && windows.length > 0 && windows.length <= 2 && windows.every(w => w &&
    provider.windowLabels.includes(w.label) && Number.isFinite(w.used) && w.used >= 0 && w.used <= 100 &&
    validTime(w.resetAt));
}

// Reconstruct at both boundaries. Never stringify an object supplied by a provider or trust disk JSON.
function clean(provider: Provider, value: Snapshot | undefined): Snapshot | undefined {
  if (!value || !validTime(value.at)) return undefined;
  const { at, balance, windows } = value;
  if (provider.kind === 'account balance') {
    const valid = balance && Number.isFinite(balance.amount) && ['CNY', 'USD'].includes(balance.currency);
    return valid ? { at, balance: { currency: balance.currency, amount: balance.amount } } : undefined;
  }
  return validWindows(provider, windows)
    ? { at, windows: windows.map(({ label, used, resetAt }) => ({ label, used, resetAt })) }
    : undefined;
}

function errno(error: unknown, code: string) {
  return (error as NodeJS.ErrnoException | undefined)?.code === code;
}

/** Writable by group or others, and not protected by the sticky bit. */
const sharedWritable = (mode: number) => (mode & 0o022) !== 0 && (mode & 0o1000) === 0;
const privateTo = (uid: number, info: { uid: number; mode: number }) => info.uid === uid && (info.mode & 0o077) === 0;

async function ownedProfile(uid: number): Promise<string | undefined> {
  const profile = getAgentDir();
  if (!isAbsolute(profile)) return undefined;
  const root = await realpath(profile);
  const info = await lstat(root);
  return info.isDirectory() && info.uid === uid && (info.mode & 0o022) === 0 ? root : undefined;
}

async function containsGit(dir: string): Promise<boolean> {
  try {
    await lstat(join(dir, '.git'));
    return true;
  } catch (e) {
    if (errno(e, 'ENOENT')) return false;
    throw e;
  }
}

// The profile may have been configured under a checkout. Never create extension state there,
// or traverse a tree that another user can replace. A sticky temp parent permits test profiles.
async function safeAncestry(root: string, uid: number): Promise<boolean> {
  for (let dir = root; ; dir = dirname(dir)) {
    const info = await lstat(dir);
    if ((info.uid !== uid && info.uid !== 0) || sharedWritable(info.mode) || await containsGit(dir)) return false;
    if (dir === dirname(dir)) return true;
  }
}

async function createUnlessExists(create: () => Promise<unknown>): Promise<void> {
  try { await create(); } catch (e) { if (!errno(e, 'EEXIST')) throw e; }
}

async function privateCacheFile(root: string, uid: number): Promise<string | undefined> {
  const cache = join(root, 'pi-quota-cache-v1');
  await createUnlessExists(() => mkdir(cache, { mode: 0o700 }));
  const dir = await lstat(cache);
  if (!dir.isDirectory() || !privateTo(uid, dir)) return undefined;
  const file = join(cache, 'quota.sqlite');
  await createUnlessExists(async () => (await open(file, 'wx', 0o600)).close());
  const info = await lstat(file);
  return info.isFile() && info.nlink === 1 && privateTo(uid, info) ? file : undefined;
}

async function cacheFile(): Promise<string | undefined> {
  const uid = process.getuid?.();
  if (uid === undefined) return undefined;
  const root = await ownedProfile(uid);
  return root && await safeAncestry(root, uid) ? privateCacheFile(root, uid) : undefined;
}

function cacheKey(provider: Provider): string {
  const scope = provider.cacheScope?.();
  return scope === undefined ? provider.id : provider.id + ':' + createHash('sha256').update(scope).digest('hex');
}

function cachedSnapshot(provider: Provider, row: Record<string, unknown> | undefined): Snapshot | undefined {
  const text = row?.['snapshot'];
  if (typeof text !== 'string') return undefined;
  try { return clean(provider, JSON.parse(text) as Snapshot); } catch { return undefined; } // corrupt cache
}

/** Another process holds the lease: wait for its snapshot, but not past its network timeout. */
async function awaitPeer(select: StatementSync, key: string, provider: Provider, signal: AbortSignal | undefined) {
  const deadline = performance.now() + peerWait;
  for (;;) {
    const row = select.get(key);
    const known = cachedSnapshot(provider, row);
    if (!row?.['pending'] || known || performance.now() >= deadline || signal?.aborted) return known;
    await delay(50);
  }
}

async function readThrough(db: DatabaseSync, provider: Provider, read: Reader, ctx: QuotaContext, attempted: number) {
  const key = cacheKey(provider);
  const lease = db.prepare(`INSERT INTO quota(key, attempted, pending) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET attempted=excluded.attempted, pending=1
    WHERE attempted <= ? OR attempted > ?`).run(key, attempted, attempted - refreshInterval, attempted);
  const select = db.prepare('SELECT pending, substr(snapshot, 1, 2048) AS snapshot FROM quota WHERE key=?');
  if (!lease.changes) return awaitPeer(select, key, provider, ctx.signal);
  const previous = cachedSnapshot(provider, select.get(key));
  try {
    let fresh: Snapshot | undefined;
    try { fresh = clean(provider, await read(provider.id, ctx)); } catch { /* cache failures, not their messages */ }
    db.prepare('UPDATE quota SET pending=0, snapshot=coalesce(?,snapshot) WHERE key=? AND attempted=?')
      .run(fresh ? JSON.stringify(fresh) : null, key, attempted);
    return fresh ?? previous;
  } catch {
    return previous;
  }
}

/** SQLite owns the cross-process compare-and-set; no lock is held during I/O to a provider.
 * A crashed reader leaves only a lease of one refresh interval, and a late reader can't overwrite its successor. */
export function createSharedQuotaReader(read: Reader = readQuota, now = Date.now): Reader {
  return async (id, ctx) => {
    const provider = providerById(id);
    if (!provider) return undefined;
    try {
      const file = await cacheFile();
      if (!file) return undefined;
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(file);
      try {
        db.exec(`PRAGMA busy_timeout=100; PRAGMA trusted_schema=OFF;
          CREATE TABLE IF NOT EXISTS quota (key TEXT PRIMARY KEY, attempted INTEGER, pending INTEGER, snapshot TEXT)`);
        return await readThrough(db, provider, read, ctx, now());
      } finally { db.close(); }
    } catch { return undefined; } // Untrusted or unavailable storage must not block work or expose error details.
  };
}

export const readSharedQuota = createSharedQuotaReader();
