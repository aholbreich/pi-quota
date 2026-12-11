import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from './snapshot.ts';

export type Reader = (provider: string, ctx: ExtensionContext) => Promise<Snapshot | undefined>;
export type Cache = Map<string, { attempted: number; snapshot?: Snapshot; pending?: Promise<Snapshot | undefined> }>;
export type QuotaService = ReturnType<typeof quotaService>;

export const refreshInterval = 300_000;

/** The footer can paint synchronously; tool calls and commands wait for the very same refresh. */
export function quotaService(read: Reader, cache: Cache = new Map(),
  { interval = refreshInterval, now = Date.now }: { interval?: number; now?: () => number } = {}) {
  return {
    peek: (provider: string) => cache.get(provider)?.snapshot,
    async get(provider: string, ctx: ExtensionContext) {
      const previous = cache.get(provider);
      if (previous?.pending) return previous.pending;
      const at = now();
      // A snapshot shared by another process can be older than this process's last lookup.
      if (previous && at - previous.attempted < interval &&
          !(previous.snapshot && at - previous.snapshot.at >= interval)) return previous.snapshot;
      const entry = { attempted: at, snapshot: previous?.snapshot, pending: undefined as ReturnType<Reader> | undefined };
      cache.set(provider, entry);
      entry.pending = Promise.resolve().then(() => read(provider, ctx)).then(
        value => entry.snapshot = value ?? entry.snapshot, () => entry.snapshot,
      ).finally(() => { entry.pending = undefined; });
      return entry.pending;
    },
  };
}
