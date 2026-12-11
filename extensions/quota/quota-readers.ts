import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { providerById } from './providers/index.ts';
import type { Snapshot } from './snapshot.ts';

/** Check for a stored quota credential; reject with a safe error when discovery fails. */
export async function isQuotaConnected(provider: string, _ctx: ExtensionContext): Promise<boolean> {
  try {
    return await providerById(provider)?.findReader() !== undefined;
  } catch {
    // File and parse errors can include account details or credentials.
    throw new Error('Quota credentials are unreadable.');
  }
}

/** Read a provider's quota using only already-stored credentials, without resolving or refreshing auth. */
export async function readQuota(provider: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  try {
    const read = await providerById(provider)?.findReader();
    return await read?.(ctx);
  } catch {
    // Credential and provider errors can contain secrets; an unreadable snapshot is unknown.
  }
}
