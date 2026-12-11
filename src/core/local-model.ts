/** The part of a Pi model that says where it is served. */
export interface ServedModel { provider: string; baseUrl?: string }

const loopbackV4 = /^127\.\d+\.\d+\.\d+$/;
const providerId = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,255}$/;

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '[::1]' || loopbackV4.test(hostname);
}

function withoutTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end--;
  return path.slice(0, end);
}

/** The health URL of a model served on this machine, or undefined for any other endpoint. */
export function localHealthUrl(model: ServedModel): URL | undefined {
  if (!model.baseUrl) return undefined;
  let url: URL;
  try { url = new URL(model.baseUrl); } catch { return undefined; }
  // This is a local footer probe, not a request to arbitrary hosts or authenticated proxies.
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      !isLoopback(url.hostname)) return undefined;
  // Pi's chat base URL normally ends in /v1. llama.cpp serves both /health and /v1/health.
  url.pathname = withoutTrailingSlashes(url.pathname) + '/health';
  return url;
}

/** Local models have no quota. The built-in llama.cpp provider stays local even when it can't be probed. */
export function isLocalModel(model: ServedModel): boolean {
  return providerId.test(model.provider) && (model.provider === 'llama.cpp' || localHealthUrl(model) !== undefined);
}

/** Whether the server of a local model answers; unknown is never treated as offline. */
export type RouterReachability = 'reachable' | 'offline' | 'unknown';
