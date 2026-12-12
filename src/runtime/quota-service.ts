import { rateLimitOf, type ReadOutcome } from '../core/diagnosis.ts';
import { backoffAfterRateLimit, isDue, maxBackoff } from '../core/refresh.ts';
import type { Snapshot } from '../core/snapshot.ts';
import { refreshIntervalFor } from '../providers/index.ts';

/** What a quota read needs: the cancellation signal of the current request, and where to report back. */
export interface QuotaContext {
  signal?: AbortSignal | undefined;
  report?: ((outcome: ReadOutcome) => void) | undefined;
  /** The provider refused the read with HTTP 429; `retryAfter` is the wait it asked for, in milliseconds. */
  rateLimited?: ((retryAfter: number | undefined) => void) | undefined;
  /** Another Pi session read recently or was rate-limited: no live read before this time. */
  notBefore?: ((time: number) => void) | undefined;
}
export type Reader = (provider: string, ctx: QuotaContext) => Promise<Snapshot | undefined>;
interface CacheEntry {
  attempted: number;
  snapshot?: Snapshot | undefined;
  pending?: Promise<Snapshot | undefined> | undefined;
  /** No read before this time, and one is due from then: a rate limit or another session's recent read. */
  notBefore?: number | undefined;
}
export type Cache = Map<string, CacheEntry>;
export type QuotaService = ReturnType<typeof quotaService>;
/** A fixed refresh interval, or one per provider and latest snapshot. */
type Interval = number | ((provider: string, snapshot: Snapshot | undefined, now: number) => number);

interface Options { interval?: Interval | undefined; now?: () => number }

/** Whether the entry still answers: read within its interval, or the provider asked to wait. */
function isRecent(entry: CacheEntry, at: number, ms: number): boolean {
  if (entry.attempted > at) return false; // The clock went back.
  if (entry.notBefore !== undefined && entry.notBefore <= at + maxBackoff) return at < entry.notBefore;
  // A snapshot shared by another process can be older than this process's last lookup.
  const sharedDue = entry.snapshot && !isDue(entry.attempted - entry.snapshot.at, ms) && isDue(at - entry.snapshot.at, ms);
  return !isDue(at - entry.attempted, ms) && !sharedDue;
}

/** The footer can paint synchronously; tool calls and commands wait for the very same refresh. */
export function quotaService(read: Reader, cache: Cache = new Map(), { interval = refreshIntervalFor, now = Date.now }: Options = {}) {
  const intervalOf = (provider: string, snapshot: Snapshot | undefined, at: number) =>
    typeof interval === 'number' ? interval : interval(provider, snapshot, at);
  return {
    peek: (provider: string) => cache.get(provider)?.snapshot,
    async get(provider: string, ctx: QuotaContext): Promise<Snapshot | undefined> {
      const previous = cache.get(provider);
      if (previous?.pending) return previous.pending;
      const at = now();
      if (previous && isRecent(previous, at, intervalOf(provider, previous.snapshot, at))) return previous.snapshot;
      const entry: CacheEntry = { attempted: at, snapshot: previous?.snapshot };
      cache.set(provider, entry);
      const rateLimited = (retryAfter: number | undefined) => {
        entry.notBefore = at + backoffAfterRateLimit(retryAfter, intervalOf(provider, entry.snapshot, at));
      };
      const notBefore = (time: number) => { entry.notBefore = time; };
      entry.pending = Promise.resolve().then(() => read(provider, { signal: ctx.signal, rateLimited, notBefore })).then(
        value => entry.snapshot = value ?? entry.snapshot,
        error => {
          const limit = rateLimitOf(error);
          if (limit) rateLimited(limit.retryAfter);
          return entry.snapshot;
        },
      ).finally(() => { entry.pending = undefined; });
      return entry.pending;
    },
  };
}
