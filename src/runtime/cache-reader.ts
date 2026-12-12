import { createHash } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { outcomeOf, type ReadOutcome } from '../core/diagnosis.ts';
import { refreshInterval, type Snapshot } from '../core/snapshot.ts';
import type { Provider } from '../providers/index.ts';
import type { Reader, QuotaContext } from './quota-service.ts';

const latestTime = 8.64e15;
const peerWait = 5_500;

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= latestTime;
}

function validWindows(provider: Provider, windows: Snapshot['windows']): windows is NonNullable<Snapshot['windows']> {
  return Array.isArray(windows) && windows.length > 0 && windows.length <= 2 && windows.every(w => w &&
    provider.windowLabels.includes(w.label) && Number.isFinite(w.used) && w.used >= 0 && w.used <= 100 &&
    validTime(w.resetAt));
}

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

function cacheKey(provider: Provider): string {
  const scope = provider.cacheScope?.();
  return scope === undefined ? provider.id : provider.id + ':' + createHash('sha256').update(scope).digest('hex');
}

function cachedSnapshot(provider: Provider, row: Record<string, unknown> | undefined) {
  const text = row?.['snapshot'];
  if (typeof text !== 'string') return undefined;
  try { return clean(provider, JSON.parse(text) as Snapshot); } catch { return undefined; }
}

/** What waiting for another session's read gave: its snapshot, or why there is none. */
async function awaitPeer(select: StatementSync, key: string, provider: Provider, signal: AbortSignal | undefined):
  Promise<{ known: Snapshot | undefined; outcome: ReadOutcome }> {
  const deadline = performance.now() + peerWait;
  for (;;) {
    const row = select.get(key);
    const known = cachedSnapshot(provider, row);
    if (known) return { known, outcome: 'read by another Pi session' };
    if (!row?.['pending']) return { known, outcome: 'recent read found no quota' };
    if (signal?.aborted) return { known, outcome: 'cancelled' };
    if (performance.now() >= deadline) return { known, outcome: 'another Pi session is reading' };
    await delay(50);
  }
}

/** A live read; its outcome goes to `ctx.report`, its error never further. */
export async function directRead(provider: Provider, read: Reader, ctx: QuotaContext) {
  try {
    const value = await read(provider.id, ctx);
    const snapshot = clean(provider, value);
    const outcome = value ? 'unexpected reply' : 'no reading';
    ctx.report?.(snapshot ? 'success' : outcome);
    return snapshot;
  } catch (error) {
    ctx.report?.(outcomeOf(error));
    return undefined;
  }
}

interface Request { provider: Provider; read: Reader; ctx: QuotaContext; attempted: number }

/** Only storage failures BEFORE the live read propagate to the next cache tier. */
export async function readThrough(db: DatabaseSync, { provider, read, ctx, attempted }: Request) {
  db.exec(`PRAGMA busy_timeout=100; PRAGMA trusted_schema=OFF;
    CREATE TABLE IF NOT EXISTS quota (key TEXT PRIMARY KEY, attempted INTEGER, pending INTEGER, snapshot TEXT)`);
  const key = cacheKey(provider);
  const lease = db.prepare(`INSERT INTO quota(key, attempted, pending) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET attempted=excluded.attempted, pending=1
    WHERE attempted <= ? OR attempted > ?`).run(key, attempted, attempted - refreshInterval, attempted);
  const select = db.prepare('SELECT pending, substr(snapshot, 1, 2048) AS snapshot FROM quota WHERE key=?');
  if (!lease.changes) {
    const { known, outcome } = await awaitPeer(select, key, provider, ctx.signal);
    ctx.report?.(outcome);
    return known;
  }
  const previous = cachedSnapshot(provider, select.get(key));
  const fresh = await directRead(provider, read, ctx);
  try {
    db.prepare('UPDATE quota SET pending=0, snapshot=coalesce(?,snapshot) WHERE key=? AND attempted=?')
      .run(fresh ? JSON.stringify(fresh) : null, key, attempted);
  } catch { /* Persistence is optional; keep the live result. */ }
  return fresh ?? previous;
}
