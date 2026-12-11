import { isLocalModel } from './local-router.ts';
import { providers as registry } from './providers/index.ts';
import type { Snapshot } from './snapshot.ts';

export const quotaFreshFor = 300_000;
type Catalog = readonly { provider: string; kind: string; windowLabels?: readonly string[] }[];
const providers: Catalog = registry.map(({ id, kind, windowLabels }) => ({ provider: id, kind, windowLabels }));
export type Verdict = { status: 'usable' | 'unknown' } | { status: 'exhausted'; resetAt: number };

/**
 * Verdict about allowance only, not about model availability or router reachability.
 * The caller injects the reading, the clock value and, optionally, the subscription catalog.
 */
export function decide(provider: string, snapshot: Snapshot | undefined, now: number, catalog: Catalog = providers): Verdict {
  const entry = catalog.find(entry => entry.provider === provider);
  if (provider === 'llama.cpp' || entry?.kind === 'account balance') return { status: 'usable' };
  if (!entry || !snapshot || !Number.isFinite(snapshot.at) || snapshot.at > now || now - snapshot.at > quotaFreshFor) {
    return { status: 'unknown' };
  }
  const labels = entry.windowLabels ?? [];
  const windows = snapshot.windows;
  if (!Array.isArray(windows) || !windows.every(w => w && labels.includes(w.label) && Number.isFinite(w.resetAt) &&
      Number.isFinite(w.used) && w.used >= 0 && w.used <= 100)) return { status: 'unknown' };
  let live = false, resetAt = 0;
  for (const window of windows) {
    if (window.resetAt <= now) continue;
    live = true;
    // With multiple exhausted windows, both have to reset before quota can be usable.
    if (window.used === 100) resetAt = Math.max(resetAt, window.resetAt);
  }
  return resetAt ? { status: 'exhausted', resetAt } : { status: live ? 'usable' : 'unknown' };
}

export interface CatalogModel { provider: string; id: string; baseUrl?: string }

export function alternatives(models: readonly CatalogModel[], verdicts: ReadonlyMap<string, Verdict>,
  catalog: Catalog = providers) {
  const local = new Set<string>();
  // Grouped per subscription so an overview can summarise and a single-provider answer can list IDs.
  const subscription = new Map<string, Set<string>>();
  for (const model of models) {
    const { provider, id } = model;
    if (!/^[A-Za-z0-9][A-Za-z0-9._+:/-]{0,255}$/.test(id) || id.includes('://')) continue;
    if (isLocalModel(model)) local.add(`${provider}/${id}`);
    else if (catalog.some(entry => entry.provider === provider && entry.kind === 'subscription') &&
        verdicts.get(provider)?.status === 'usable') {
      subscription.set(provider, (subscription.get(provider) ?? new Set()).add(`${provider}/${id}`));
    }
  }
  return {
    local: [...local],
    subscription: [...subscription].map(([provider, ids]) => ({ provider, models: [...ids] })),
  };
}
