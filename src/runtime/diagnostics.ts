import { outcomeOf, type ReadOutcome } from '../core/diagnosis.ts';
import type { Reader } from './quota-service.ts';
import type { CacheFacts } from './disk-cache.ts';

/** When the latest quota read of one provider started, and how it ended. */
export interface ReadAttempt { at: number; outcome: ReadOutcome }

/** Remembers, per provider, the latest read outcome and which quota cache was used, for `/quota diagnose`. */
export class QuotaDiagnostics {
  private readonly reads = new Map<string, ReadAttempt>();
  private latestCache: CacheFacts | undefined;
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  readonly observeCache = (facts: CacheFacts): void => {
    this.latestCache = facts;
  };

  get cache(): CacheFacts | undefined {
    return this.latestCache;
  }

  lastRead(provider: string): ReadAttempt | undefined {
    return this.reads.get(provider);
  }

  /** Wrap a reader so that every live read leaves its outcome here; results and errors pass through unchanged. */
  track(read: Reader): Reader {
    return async (provider, ctx) => {
      const at = this.now();
      let outcome: ReadOutcome | undefined;
      try {
        const snapshot = await read(provider, { signal: ctx.signal, report: value => { outcome = value; } });
        outcome ??= snapshot ? 'success' : 'no reading';
        return snapshot;
      } catch (error) {
        outcome ??= outcomeOf(error);
        throw error;
      } finally {
        this.reads.set(provider, { at, outcome: outcome ?? 'failed' });
      }
    };
  }
}
