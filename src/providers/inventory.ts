import { join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { hostOf, keySource, plainName, tokenFacts, type TokenFacts } from '../core/diagnosis.ts';
import { gatewayEvidence, type GatewayKind } from '../core/gateway.ts';
import { isLocalModel } from '../core/local-model.ts';
import { readCredentialFile } from './shared/credentials.ts';
import { record } from './shared/parse.ts';

/** One login in Pi's auth.json, reduced to facts that are safe to share. */
export interface LoginFacts extends TokenFacts {
  provider: string;
  kind: 'oauth' | 'api key' | 'other';
  refreshToken?: boolean;
  key?: string;
}

/** One provider in Pi's models.json, reduced to facts that are safe to share. */
export interface CustomProviderFacts {
  provider: string;
  host?: string | undefined;
  api?: string | undefined;
  models: number;
  headers: string[];
  key: string;
  gateway?: { kind: GatewayKind; reason: string } | undefined;
  /** Served on this machine, e.g. llama.cpp: no gateway and no quota. */
  local: boolean;
}

/** undefined: the file does not exist; 'unreadable': it exists but cannot be read or parsed. */
type Described<T> = T[] | undefined | 'unreadable';

const isSet = (name: string) => !!process.env[name];
const providerName = (id: string) => plainName(id) ?? '(unnamed provider)';

async function entries(file: string, pick: (data: Record<string, unknown>) => unknown) {
  try {
    const data = await readCredentialFile(join(getAgentDir(), file));
    return data && Object.entries(record(pick(data)) ?? {});
  } catch {
    return 'unreadable' as const;
  }
}

function login(provider: string, value: unknown): LoginFacts {
  const entry = record(value) ?? {};
  if (entry['type'] === 'oauth') {
    const expires = entry['expires'];
    const facts = tokenFacts(entry['access']);
    if (typeof expires === 'number' && Number.isSafeInteger(expires) && expires > 0) facts.expiresAt = expires;
    const refresh = entry['refresh'];
    return { provider: providerName(provider), kind: 'oauth', ...facts, refreshToken: typeof refresh === 'string' && !!refresh };
  }
  if (entry['type'] === 'api_key') {
    return { provider: providerName(provider), kind: 'api key', key: keySource(entry['key'], isSet), ...tokenFacts(entry['key']) };
  }
  return { provider: providerName(provider), kind: 'other' };
}

/** Every login Pi stored, without any token, key, account or tenant. */
export async function describeStoredLogins(): Promise<Described<LoginFacts>> {
  const found = await entries('auth.json', data => data);
  return Array.isArray(found) ? found.map(([provider, value]) => login(provider, value)) : found;
}

function headerNames(entry: Record<string, unknown>): string[] {
  const models = Array.isArray(entry['models']) ? entry['models'] : [];
  const names = [entry, ...models].flatMap(item => Object.keys(record(record(item)?.['headers']) ?? {}));
  return [...new Set(names.map(name => plainName(name) ?? '(unnamed header)'))];
}

function customProvider(provider: string, value: unknown): CustomProviderFacts {
  const entry = record(value) ?? {};
  const baseUrl = typeof entry['baseUrl'] === 'string' ? entry['baseUrl'] : undefined;
  const headers = headerNames(entry);
  return {
    provider: providerName(provider),
    host: hostOf(baseUrl),
    api: typeof entry['api'] === 'string' ? plainName(entry['api']) : undefined,
    models: Array.isArray(entry['models']) ? entry['models'].length : 0,
    headers,
    key: keySource(entry['apiKey'], isSet),
    gateway: gatewayEvidence(baseUrl, headers),
    local: isLocalModel(baseUrl ? { provider, baseUrl } : { provider }),
  };
}

/** Every provider configured in Pi's models.json, without header values, keys or full addresses. */
export async function describeCustomProviders(): Promise<Described<CustomProviderFacts>> {
  const found = await entries('models.json', data => data['providers']);
  return Array.isArray(found) ? found.map(([provider, value]) => customProvider(provider, value)) : found;
}
