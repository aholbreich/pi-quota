import { createHash } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { outcomeOf, rateLimitOf, type ReadOutcome } from '../core/diagnosis.ts';
import { backoffAfterRateLimit, maxBackoff, refreshIntervalOf } from '../core/refresh.ts';
import type { Snapshot } from '../core/snapshot.ts';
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

/** Why no live read was needed, or undefined while another session's read is still in progress. */
function settledPeer(row: Record<string, unknown> | undefined, known: Snapshot | undefined, attempted: number): ReadOutcome | undefined {
  const notBefore = row?.['not_before'];
  if (typeof notBefore === 'number' && notBefore > attempted) return 'waiting after HTTP 429';
  if (known) return 'read by another Pi session';
  return row?.['pending'] ? undefined : 'recent read found no quota';
}

type Row = Record<string, unknown> | undefined;
interface PeerResult { known: Snapshot | undefined; outcome: ReadOutcome; row: Row }

/** What waiting for another session's read gave: its snapshot, or why there is none. */
async function awaitPeer(select: StatementSync, key: string, provider: Provider, { signal, attempted }: { signal: AbortSignal | undefined; attempted: number }):
  Promise<PeerResult> {
  const deadline = performance.now() + peerWait;
  for (;;) {
    const row = select.get(key);
    const known = cachedSnapshot(provider, row);
    const settled = settledPeer(row, known, attempted);
    if (settled) return { known, outcome: settled, row };
    if (signal?.aborted) return { known, outcome: 'cancelled', row };
    if (performance.now() >= deadline) return { known, outcome: 'another Pi session is reading', row };
    await delay(50);
  }
}

/** When this session may read again after another session's read or rate limit; undefined when unclear. */
function peerDue(row: Row, interval: number, attempted: number): number | undefined {
  const notBefore = row?.['not_before'];
  const peer = row?.['attempted'];
  const times = [notBefore, typeof peer === 'number' ? peer + interval - interval / 60 : undefined]
    .filter((time): time is number => typeof time === 'number' && time > attempted && time <= attempted + maxBackoff);
  return times.length ? Math.max(...times) : undefined;
}

/** A live read; its outcome goes to `ctx.report` and a rate limit to `ctx.rateLimited`, its error never further. */
export async function directRead(provider: Provider, read: Reader, ctx: QuotaContext) {
  try {
    const value = await read(provider.id, ctx);
    const snapshot = clean(provider, value);
    const outcome = value ? 'unexpected reply' : 'no reading';
    ctx.report?.(snapshot ? 'success' : outcome);
    return snapshot;
  } catch (error) {
    ctx.report?.(outcomeOf(error));
    const limit = rateLimitOf(error);
    if (limit) ctx.rateLimited?.(limit.retryAfter);
    return undefined;
  }
}

interface Request { provider: Provider; read: Reader; ctx: QuotaContext; attempted: number }

const hasRateLimitColumn = (db: Pick<DatabaseSync, 'prepare'>) =>
  db.prepare('PRAGMA table_info(quota)').all().some(column => column['name'] === 'not_before');

/** Create the table, or add the rate-limit column that caches written by 0.5.0 and earlier lack. */
export function openTable(db: Pick<DatabaseSync, 'exec' | 'prepare'>): void {
  db.exec(`PRAGMA busy_timeout=100; PRAGMA trusted_schema=OFF;
    CREATE TABLE IF NOT EXISTS quota (key TEXT PRIMARY KEY, attempted INTEGER, pending INTEGER, snapshot TEXT, not_before INTEGER)`);
  if (hasRateLimitColumn(db)) return;
  try {
    db.exec('ALTER TABLE quota ADD COLUMN not_before INTEGER');
  } catch (error) {
    // Another Pi session may have added it in the meantime; any other failure is a storage failure.
    if (!hasRateLimitColumn(db)) throw error;
  }
}

/** Claim the next live read, unless one is recent (with the slack of `isDue`), in progress, or the provider asked to wait. */
function takeLease(db: DatabaseSync, key: string, attempted: number, interval: number): boolean {
  return db.prepare(`INSERT INTO quota(key, attempted, pending) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET attempted=excluded.attempted, pending=1
    WHERE (attempted <= ? OR attempted > ?) AND (not_before IS NULL OR not_before <= ? OR not_before > ?)`)
    .run(key, attempted, attempted - interval + interval / 60, attempted, attempted, attempted + maxBackoff).changes > 0;
}

/** Only storage failures BEFORE the live read propagate to the next cache tier. */
export async function readThrough(db: DatabaseSync, { provider, read, ctx, attempted }: Request) {
  openTable(db);
  const key = cacheKey(provider);
  const select = db.prepare('SELECT attempted, pending, not_before, substr(snapshot, 1, 2048) AS snapshot FROM quota WHERE key=?');
  const previous = cachedSnapshot(provider, select.get(key));
  const interval = refreshIntervalOf(provider.refresh, previous, attempted);
  if (!takeLease(db, key, attempted, interval)) {
    const { known, outcome, row } = await awaitPeer(select, key, provider, { signal: ctx.signal, attempted });
    ctx.report?.(outcome);
    const due = peerDue(row, refreshIntervalOf(provider.refresh, known ?? previous, attempted), attempted);
    if (due !== undefined) ctx.notBefore?.(due);
    return known;
  }
  let notBefore: number | null = null;
  const fresh = await directRead(provider, read, { ...ctx, rateLimited: retryAfter => {
    notBefore = attempted + backoffAfterRateLimit(retryAfter, interval);
    ctx.rateLimited?.(retryAfter);
  } });
  try {
    db.prepare('UPDATE quota SET pending=0, not_before=?, snapshot=coalesce(?,snapshot) WHERE key=? AND attempted=?')
      .run(notBefore, fresh ? JSON.stringify(fresh) : null, key, attempted);
  } catch { /* Persistence is optional; keep the live result. */ }
  return fresh ?? previous;
}
