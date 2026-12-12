import { isLocalModel } from './local-model.ts';
import { refreshIntervalOf, type RefreshPolicy } from './refresh.ts';
import { isStale, isValidUsage, readInThePast, type Snapshot, type UsageWindow } from './snapshot.ts';

/** What the verdict needs to know about each supported provider. */
interface CatalogEntry {
  provider: string;
  kind: 'subscription' | 'account balance';
  windowLabels?: readonly string[];
  refresh?: RefreshPolicy | undefined;
}
export type Catalog = readonly CatalogEntry[];
export type Verdict = { status: 'usable' | 'unknown' } | { status: 'exhausted'; resetAt: number };
export interface CatalogModel { provider: string; id: string; baseUrl?: string }

const unknown: Verdict = { status: 'unknown' };
const safeModelId = /^[A-Za-z0-9][A-Za-z0-9._+:/-]{0,255}$/;

function knownWindows(snapshot: Snapshot, labels: readonly string[]): UsageWindow[] | undefined {
  const { windows } = snapshot;
  const valid = Array.isArray(windows) && windows.every(window => window && labels.includes(window.label) &&
    Number.isFinite(window.resetAt) && isValidUsage(window.used));
  return valid ? windows : undefined;
}

/** Exhausted until every exhausted window has reset; usable while any window is live. */
function windowVerdict(windows: readonly UsageWindow[], now: number): Verdict {
  const live = windows.filter(window => window.resetAt > now);
  const resetAt = Math.max(0, ...live.filter(window => window.used === 100).map(window => window.resetAt));
  if (resetAt) return { status: 'exhausted', resetAt };
  return live.length ? { status: 'usable' } : unknown;
}

/**
 * Verdict about allowance only, not about model availability or router reachability.
 * The caller injects the reading, the clock value and the subscription catalog.
 */
export function decide(provider: string, snapshot: Snapshot | undefined, now: number, catalog: Catalog): Verdict {
  const entry = catalog.find(candidate => candidate.provider === provider);
  if (provider === 'llama.cpp' || entry?.kind === 'account balance') return { status: 'usable' };
  if (!entry || !readInThePast(snapshot, now)) return unknown;
  if (isStale(snapshot, now, refreshIntervalOf(entry.refresh, snapshot, now))) return unknown;
  const windows = knownWindows(snapshot, entry.windowLabels ?? []);
  return windows ? windowVerdict(windows, now) : unknown;
}

/** Usable alternatives: local models, and models of subscriptions whose verdict is usable. */
export function alternatives(models: readonly CatalogModel[], verdicts: ReadonlyMap<string, Verdict>, catalog: Catalog) {
  const local = new Set<string>();
  // Grouped per subscription so an overview can summarise and a single-provider answer can list IDs.
  const subscription = new Map<string, Set<string>>();
  const usable = (provider: string) => verdicts.get(provider)?.status === 'usable' &&
    catalog.some(entry => entry.provider === provider && entry.kind === 'subscription');
  for (const model of models) {
    const { provider, id } = model;
    if (!safeModelId.test(id) || id.includes('://')) continue;
    if (isLocalModel(model)) local.add(`${provider}/${id}`);
    else if (usable(provider)) subscription.set(provider, (subscription.get(provider) ?? new Set()).add(`${provider}/${id}`));
  }
  return {
    local: [...local],
    subscription: [...subscription].map(([provider, ids]) => ({ provider, models: [...ids] })),
  };
}
