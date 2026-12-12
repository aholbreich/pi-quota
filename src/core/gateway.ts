import { formatDuration } from './format.ts';

/** Company gateway types pi-quota recognises. */
export type GatewayKind = 'azure-apim' | 'litellm';
export const gatewayNames: Record<GatewayKind, string> = { 'azure-apim': 'Azure APIM', litellm: 'LiteLLM' };

/** Whether the gateway answers at all; set by the keyless probe and by real responses. */
export type GatewayReach = 'reachable' | 'offline' | 'unknown';
/** The outcome of the latest real model request, when it was not a success. */
export type RequestProblem = 'access refused' | 'rate limited' | 'gateway error';

export interface KeyValidity { expiresAt: number; renewable: boolean }
export interface GatewayBudget { spend: number; limit: number; currency: string; resetAt?: number | undefined }

/** Everything known about one company gateway; nothing in it is secret. */
export interface GatewayView {
  provider: string;
  kind?: GatewayKind | undefined;
  reach: GatewayReach;
  problem?: RequestProblem | undefined;
  key?: KeyValidity | undefined;
  budget?: GatewayBudget | undefined;
}

const apimHost = /\.azure-api\.net$/i;
const apimKeyHeader = 'ocp-apim-subscription-key';

/** Recognise a gateway from the provider's configuration: its address and request header names. */
export function gatewayFromConfig(baseUrl: string | undefined, headerNames: readonly string[]): GatewayKind | undefined {
  let host = '';
  try { host = baseUrl ? new URL(baseUrl).hostname : ''; } catch { /* not a URL: nothing to recognise */ }
  if (apimHost.test(host) || headerNames.some(name => name.toLowerCase() === apimKeyHeader)) return 'azure-apim';
  return undefined;
}

/** Recognise a gateway from the header names of one of its responses. */
export function gatewayFromResponse(headerNames: readonly string[]): GatewayKind | undefined {
  return headerNames.some(name => name.toLowerCase() === 'x-litellm-version') ? 'litellm' : undefined;
}

/** What a real model response says about the gateway; undefined for a success. */
export function requestProblem(status: number): RequestProblem | undefined {
  if (status === 401 || status === 403) return 'access refused';
  if (status === 429) return 'rate limited';
  return status >= 500 ? 'gateway error' : undefined;
}

/** The expiry time inside a JWT access key, if the key is one. Read only, never verified. */
export function tokenExpiry(token: string): number | undefined {
  const [, payload, signature] = token.split('.');
  if (!payload || signature === undefined || token.split('.').length !== 3) return undefined;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    const exp = claims && typeof claims === 'object' ? (claims as Record<string, unknown>)['exp'] : undefined;
    return typeof exp === 'number' && Number.isSafeInteger(exp) && exp > 0 ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

export function budgetUsed(budget: GatewayBudget): number {
  return Math.min(100, Math.max(0, budget.spend / budget.limit * 100));
}

/** The key validity in words, or undefined when nothing is known about it. */
export function keyText(key: KeyValidity | undefined, now: number, long = false): string | undefined {
  if (!key) return undefined;
  if (key.expiresAt > now) return `key valid ${long ? 'for ' : ''}${formatDuration(key.expiresAt - now)}`;
  return key.renewable ? 'key renews on use' : 'key expired';
}

function budgetText(budget: GatewayBudget, now: number): string {
  const amounts = `${budget.spend.toFixed(2)} of ${budget.limit.toFixed(2)} ${budget.currency}`;
  const reset = budget.resetAt !== undefined && budget.resetAt > now ? `, resets in ${formatDuration(budget.resetAt - now)}` : '';
  return `budget ${Math.round(budgetUsed(budget))}% used (${amounts})${reset}`;
}

/** One quota status line for a gateway, e.g. "corp-llm (Azure APIM gateway): reachable; key valid for 47m". */
export function describeGateway(view: GatewayView, now: number): string {
  const type = view.kind ? `${gatewayNames[view.kind]} gateway` : 'gateway';
  const reach = view.reach === 'unknown' ? 'not checked yet' : view.reach;
  const parts = [reach, view.problem, view.budget && budgetText(view.budget, now), keyText(view.key, now, true)];
  return `${view.provider} (${type}): ${parts.filter(part => part !== undefined).join('; ')}`;
}
