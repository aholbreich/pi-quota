import type { ReadOutcome } from '../core/diagnosis.ts';
import { refreshInterval, type Snapshot } from '../core/snapshot.ts';

/** What a quota read needs: the cancellation signal of the current request, and where to report its outcome. */
export interface QuotaContext { signal?: AbortSignal | undefined; report?: ((outcome: ReadOutcome) => void) | undefined }
export type Reader = (provider: string, ctx: QuotaContext) => Promise<Snapshot | undefined>;
interface CacheEntry { attempted: number; snapshot?: Snapshot | undefined; pending?: Promise<Snapshot | undefined> | undefined }
export type Cache = Map<string, CacheEntry>;
export type QuotaService = ReturnType<typeof quotaService>;

/** The footer can paint synchronously; tool calls and commands wait for the very same refresh. */
export function quotaService(read: Reader, cache: Cache = new Map(),
  { interval = refreshInterval, now = Date.now }: { interval?: number | undefined; now?: () => number } = {}) {
  // A snapshot shared by another process can be older than this process's last lookup.
  const isRecent = (entry: CacheEntry, at: number) => at - entry.attempted < interval &&
    !(entry.snapshot && entry.attempted - entry.snapshot.at < interval && at - entry.snapshot.at >= interval);
  return {
    peek: (provider: string) => cache.get(provider)?.snapshot,
    async get(provider: string, ctx: QuotaContext): Promise<Snapshot | undefined> {
      const previous = cache.get(provider);
      if (previous?.pending) return previous.pending;
      const at = now();
      if (previous && isRecent(previous, at)) return previous.snapshot;
      const entry: CacheEntry = { attempted: at, snapshot: previous?.snapshot };
      cache.set(provider, entry);
      entry.pending = Promise.resolve().then(() => read(provider, ctx)).then(
        value => entry.snapshot = value ?? entry.snapshot, () => entry.snapshot,
      ).finally(() => { entry.pending = undefined; });
      return entry.pending;
    },
  };
}
