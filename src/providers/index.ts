import type { Catalog } from '../core/decide.ts';
import type { Snapshot } from '../core/snapshot.ts';
import { claudeCode } from './claude-code.ts';
import { deepseek } from './deepseek.ts';
import { githubCopilot } from './github-copilot.ts';
import { openaiCodex } from './openai-codex.ts';
import type { Provider } from './shared/types.ts';
import { xai } from './xai.ts';

export type { Provider } from './shared/types.ts';

/** Every supported provider, in the order the footer, overview and quota status list them. */
export const providers: readonly Provider[] = [claudeCode, openaiCodex, githubCopilot, xai, deepseek];

/** The registry as the verdict sees it. */
export const quotaCatalog: Catalog = providers.map(({ id, kind, windowLabels }) => ({ provider: id, kind, windowLabels }));

export function providerById(id: string): Provider | undefined {
  return providers.find(provider => provider.id === id);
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

/** Read a provider's quota using only already-stored credentials, without resolving or refreshing auth. */
export async function readQuota(provider: string, ctx: { signal?: AbortSignal | undefined }): Promise<Snapshot | undefined> {
  try {
    const read = await providerById(provider)?.findReader();
    return await read?.(ctx.signal);
  } catch {
    // Credential and provider errors can contain secrets; an unreadable snapshot is unknown.
    return undefined;
  }
}

export { findGatewayCredential, probeGateway, readLiteLLMKey, type GatewayCredential, type LiteLLMKey } from './gateway.ts';
