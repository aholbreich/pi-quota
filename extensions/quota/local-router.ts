import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

export type RouterReachability = 'reachable' | 'offline' | 'unknown';

/** Probe the active model's catalog URL, without consulting or resolving any auth. */
export async function probeLocalRouter(model: { provider: string; baseUrl?: string }, signal: AbortSignal): Promise<RouterReachability> {
  if (model.provider !== 'llama.cpp' || !model.baseUrl || signal.aborted) return 'unknown';
  let url: URL;
  try { url = new URL(model.baseUrl); } catch { return 'unknown'; }
  // This is a local footer probe, not a request to arbitrary hosts or authenticated proxies.
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      !(url.hostname === 'localhost' || url.hostname === '[::1]' || url.hostname.startsWith('127.') &&
        /^127\.\d+\.\d+\.\d+$/.test(url.hostname))) return 'unknown';
  // Pi's chat base URL normally ends in /v1. llama.cpp serves both /health and /v1/health.
  url.pathname = url.pathname.replace(/\/+$/, '') + '/health';
  try {
    const response = await fetch(url, {
      method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
    });
    void response.body?.cancel().catch(() => {});
    if (signal.aborted) return 'unknown';
    // llama.cpp uses 503 for a reachable server that is not ready to serve inference.
    return response.ok || response.status === 503 ? 'reachable' : 'unknown';
  } catch {
    return signal.aborted ? 'unknown' : 'offline';
  }
}

export function renderRouterRow(status: RouterReachability, fg: (colour: 'success' | 'error' | 'dim', text: string) => string, width: number): string {
  if (!Number.isFinite(width) || width < 1) return '';
  const columns = Math.floor(width);
  const [colour, label] = status === 'reachable' ? ['success', '● router'] as const
    : status === 'offline' ? ['error', '○ router offline'] as const : ['dim', '? router'] as const;
  const full = `llama.cpp ${label}`;
  const content = visibleWidth(full) <= columns ? full : truncateToWidth(label, columns, '…');
  return ' '.repeat(columns - visibleWidth(content)) + fg(colour, content);
}
