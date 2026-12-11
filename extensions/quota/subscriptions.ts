import { providers } from './providers/index.ts';

/** Classify connected provider IDs without reading or retaining their credentials. */
export function detectSubscriptions(connectedProviders: ReadonlySet<string>) {
  return providers.map(({ id, kind, name }) => ({ provider: id, kind, name, connected: connectedProviders.has(id) }));
}
