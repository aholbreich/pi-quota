import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

// Pi's global fetch dispatcher may use an environment proxy. Use direct, non-shared agents.
const httpAgent = new http.Agent();
const httpsAgent = new https.Agent();
const lookupLoopback: LookupFunction = (_host, options, callback) => {
  const addresses = [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }];
  const matches = addresses.filter(({ family }) => !options.family || options.family === family);
  if (options.all) callback(null, matches);
  else {
    const first = matches[0] ?? addresses[0];
    callback(null, first.address, first.family);
  }
};

export type RouterReachability = 'reachable' | 'offline' | 'unknown';

type RouterModel = { provider: string; baseUrl?: string };

export function localHealthUrl(model: RouterModel): URL | undefined {
  if (!model.baseUrl) return;
  let url: URL;
  try { url = new URL(model.baseUrl); } catch { return; }
  // This is a local footer probe, not a request to arbitrary hosts or authenticated proxies.
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      !(url.hostname === 'localhost' || url.hostname === '[::1]' || url.hostname.startsWith('127.') &&
        /^127\.\d+\.\d+\.\d+$/.test(url.hostname))) return;
  // Pi's chat base URL normally ends in /v1. llama.cpp serves both /health and /v1/health.
  url.pathname = url.pathname.replace(/\/+$/, '') + '/health';
  return url;
}

/** Keep the built-in llama.cpp provider local even when its endpoint can't be probed. */
export function isLocalModel(model: RouterModel): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._+-]{0,255}$/.test(model.provider) &&
    (model.provider === 'llama.cpp' || !!localHealthUrl(model));
}

/** Probe the active model's catalog URL, without consulting or resolving any auth. */
export async function probeLocalRouter(model: RouterModel, signal: AbortSignal): Promise<RouterReachability> {
  const url = localHealthUrl(model);
  if (!url || signal.aborted) return 'unknown';
  try {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const tls = url.protocol === 'https:';
      const transport = tls ? https : http;
      // Numeric loopback hosts skip lookup. Pin localhost to loopback instead of trusting DNS or hosts files.
      transport.get(url, {
        agent: tls ? httpsAgent : httpAgent, lookup: lookupLoopback,
        signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
      }, response => {
        resolve(response.statusCode);
        response.destroy();
      }).once('error', reject);
    });
    if (signal.aborted) return 'unknown';
    // llama.cpp uses 503 for a reachable server that is not ready to serve inference.
    return status !== undefined && ((status >= 200 && status < 300) || status === 503) ? 'reachable' : 'unknown';
  } catch {
    return signal.aborted ? 'unknown' : 'offline';
  }
}

export function renderRouterRow(status: RouterReachability, fg: (colour: 'success' | 'error' | 'dim', text: string) => string, width: number, provider = 'llama.cpp'): string {
  if (!Number.isFinite(width) || width < 1) return '';
  const columns = Math.floor(width);
  const [colour, label] = status === 'reachable' ? ['success', '● router'] as const
    : status === 'offline' ? ['error', '○ router offline'] as const : ['dim', '? router'] as const;
  const full = `${provider} ${label}`;
  const content = visibleWidth(full) <= columns ? full : truncateToWidth(label, columns, '…');
  return ' '.repeat(columns - visibleWidth(content)) + fg(colour, content);
}
