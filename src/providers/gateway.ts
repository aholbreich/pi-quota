import { tokenExpiry, type GatewayBudget, type KeyValidity } from '../core/gateway.ts';
import { readPiCredential, readPiProviderConfig, resolveConfigText } from './shared/credentials.ts';
import { getQuotaJson, probeStatus } from './shared/http.ts';
import { headerValue, record } from './shared/parse.ts';

/** The access key of a company gateway as far as pi-quota may know it. `token` is never shown or stored. */
export interface GatewayCredential { token?: string | undefined; key?: KeyValidity | undefined }
export interface LiteLLMKey { budget?: GatewayBudget | undefined; expiresAt?: number | undefined }

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The gateway's root URL (without a trailing /v1). A request that carries the key needs HTTPS, or HTTP on this
 * machine; a keyless request may also use plain HTTP.
 */
function gatewayRoot(baseUrl: string, withKey: boolean): URL | undefined {
  let url: URL;
  try { url = new URL(baseUrl); } catch { return undefined; }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && (!withKey || loopbackHosts.has(url.hostname)));
  if (!secure || url.username || url.password) return undefined;
  url.search = '';
  url.hash = '';
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.at(-1) === 'v1') segments.pop();
  url.pathname = segments.join('/');
  return url;
}

function endpoint(baseUrl: string, path: string, withKey: boolean): string | undefined {
  const root = gatewayRoot(baseUrl, withKey);
  return root && `${root.href.replace(/\/$/, '')}/${path}`;
}

/** A key from Pi's settings: a literal or environment interpolation. A command is never run. */
function configuredKey(apiKey: unknown): string | undefined {
  return typeof apiKey === 'string' ? headerValue(resolveConfigText(apiKey)) : undefined;
}

function fromStored(stored: Record<string, unknown>): GatewayCredential | undefined {
  if (stored['type'] === 'oauth') {
    const token = headerValue(stored['access']);
    const expires = stored['expires'];
    const expiresAt = typeof expires === 'number' && Number.isFinite(expires) ? expires : token && tokenExpiry(token);
    const renewable = headerValue(stored['refresh']) !== undefined;
    return { token, key: expiresAt ? { expiresAt, renewable } : undefined };
  }
  if (stored['type'] !== 'api_key') return undefined;
  return fromToken(configuredKey(stored['key']));
}

function fromToken(token: string | undefined): GatewayCredential | undefined {
  if (!token) return undefined;
  const expiresAt = tokenExpiry(token);
  return { token, key: expiresAt ? { expiresAt, renewable: false } : undefined };
}

/** The credential Pi stored for a custom provider (its /login), else the key in its models.json entry. */
export async function findGatewayCredential(provider: string): Promise<GatewayCredential | undefined> {
  const stored = await readPiCredential(provider);
  if (stored) return fromStored(stored);
  return fromToken(configuredKey((await readPiProviderConfig(provider))?.['apiKey']));
}

/** Whether anything answers at the gateway's model list, asked without the key. */
export async function probeGateway(baseUrl: string): Promise<'reachable' | 'offline' | 'unknown'> {
  const url = endpoint(baseUrl, 'v1/models', false);
  if (!url) return 'unknown';
  return await probeStatus(url) === undefined ? 'offline' : 'reachable';
}

function moment(input: unknown): number | undefined {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(input)) return undefined;
  const at = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(input) ? input : `${input}Z`);
  return Number.isFinite(at) && at > 0 ? at : undefined;
}

function amount(input: unknown): number | undefined {
  return typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : undefined;
}

/** Parse LiteLLM's /key/info reply for the calling key: its budget (USD) and expiry. */
function parseLiteLLMKey(reply: unknown): LiteLLMKey | undefined {
  const info = record(record(reply)?.['info']);
  if (!info) return undefined;
  const spend = amount(info['spend']);
  const limit = amount(info['max_budget']);
  const budget = spend !== undefined && limit ? { spend, limit, currency: 'USD', resetAt: moment(info['budget_reset_at']) } : undefined;
  return { budget, expiresAt: moment(info['expires']) };
}

/** Ask a LiteLLM gateway about the calling key. The key goes only to the gateway's own host. */
export async function readLiteLLMKey(baseUrl: string, token: string): Promise<LiteLLMKey | undefined> {
  const url = endpoint(baseUrl, 'key/info', true);
  if (!url) return undefined;
  try { return parseLiteLLMKey(await getQuotaJson(url, token, undefined)); } catch { return undefined; }
}
