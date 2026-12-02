import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from './footer.ts';

export type Reader = (provider: string, ctx: ExtensionContext) => Promise<Snapshot | undefined>;
export type Cache = Map<string, { attempted: number; snapshot?: Snapshot; pending?: Promise<Snapshot | undefined> }>;

/** The footer can paint synchronously; tool calls wait for the very same refresh. */
export function quotaService(read: Reader, cache: Cache = new Map()) {
  return {
    peek: (provider: string) => cache.get(provider)?.snapshot,
    async get(provider: string, ctx: ExtensionContext) {
      const previous = cache.get(provider);
      if (previous?.pending) return previous.pending;
      const now = Date.now();
      if (previous && now - previous.attempted < 300_000) return previous.snapshot;
      const entry = { attempted: now, snapshot: previous?.snapshot, pending: undefined as ReturnType<Reader> | undefined };
      cache.set(provider, entry);
      entry.pending = Promise.resolve().then(() => read(provider, ctx)).then(
        value => entry.snapshot = value ?? entry.snapshot, () => entry.snapshot,
      ).finally(() => { entry.pending = undefined; });
      return entry.pending;
    },
  };
}
