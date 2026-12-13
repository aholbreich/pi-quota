import type { Catalog } from '../core/decide.ts';
import { QuotaReadFailure } from '../core/diagnosis.ts';
import { refreshIntervalOf } from '../core/refresh.ts';
import { isStale, type Snapshot } from '../core/snapshot.ts';
import { claudeCode } from './claude-code.ts';
import { deepseek } from './deepseek.ts';
import { githubCopilot } from './github-copilot.ts';
import { googleAiUltra } from './google-ai-ultra.ts';
import { openaiCodex } from './openai-codex.ts';
import type { Provider } from './shared/types.ts';
import { xai } from './xai.ts';

export type { Provider } from './shared/types.ts';

/** Every supported provider, in the order the footer, overview and quota status list them. */
export const providers: readonly Provider[] = [claudeCode, openaiCodex, githubCopilot, googleAiUltra, xai, deepseek];

/** The registry as the verdict sees it. */
export const quotaCatalog: Catalog = providers.map(({ id, kind, windowLabels, refresh }) => ({ provider: id, kind, windowLabels, refresh }));

export function providerById(id: string): Provider | undefined {
  return providers.find(provider => provider.id === id);
}

/** The refresh interval in effect for a provider given its latest snapshot; the default for unknown providers. */
export function refreshIntervalFor(id: string, snapshot: Snapshot | undefined, now: number): number {
  return refreshIntervalOf(providerById(id)?.refresh, snapshot, now);
}

/** Whether a provider's snapshot missed its refresh. */
export function isSnapshotStale(id: string, snapshot: Snapshot, now: number): boolean {
  return isStale(snapshot, now, refreshIntervalFor(id, snapshot, now));
}

/** Classify connected provider IDs without reading or retaining their credentials. */
export function detectSubscriptions(connectedProviders: ReadonlySet<string> = new Set()) {
  return providers.map(({ id, kind, name }) => ({ provider: id, kind, name, connected: connectedProviders.has(id) }));
}

/** Check for a stored quota credential; reject with a safe error when discovery fails. */
export async function isQuotaConnected(provider: string): Promise<boolean> {
  try {
    return await providerById(provider)?.findReader() !== undefined;
  } catch {
    // File and parse errors can include account details or credentials.
    throw new Error('Quota credentials are unreadable.');
  }
}

async function findReader(provider: string) {
  try {
    return await providerById(provider)?.findReader();
  } catch {
    // File and parse errors can include account details or credentials.
    throw new QuotaReadFailure('credential not usable');
  }
}

/**
 * Read a provider's quota using only already-stored credentials, without resolving or refreshing auth.
 * Rejects when there is no reading; classify the rejection with `outcomeOf`, never show it.
 */
export async function attemptQuotaRead(provider: string, ctx: { signal?: AbortSignal | undefined }): Promise<Snapshot> {
  const read = await findReader(provider);
  if (read === undefined) throw new QuotaReadFailure('not connected');
  if (read === null) throw new QuotaReadFailure('credential not usable');
  const snapshot = await read(ctx.signal);
  if (!snapshot) throw new QuotaReadFailure('unexpected reply');
  return snapshot;
}

/** Like `attemptQuotaRead`, but an unreadable snapshot is simply unknown. */
export async function readQuota(provider: string, ctx: { signal?: AbortSignal | undefined }): Promise<Snapshot | undefined> {
  try {
    return await attemptQuotaRead(provider, ctx);
  } catch {
    // Credential and provider errors can contain secrets.
    return undefined;
  }
}

export { describeCustomProviders, describeStoredLogins, type CustomProviderFacts, type LoginFacts } from './inventory.ts';
export { findGatewayCredential, probeGateway, readLiteLLMKey, type GatewayCredential, type LiteLLMKey } from './gateway.ts';
