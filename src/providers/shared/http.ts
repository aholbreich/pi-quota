import { record } from './parse.ts';

/** GET a provider's quota as JSON: bearer auth, no redirects, 5 s timeout. Not OK means no reading. */
export async function getQuotaJson(
  url: string, token: string, cancel: AbortSignal | undefined, headers?: Record<string, string>,
): Promise<Record<string, unknown> | undefined> {
  const timeout = AbortSignal.timeout(5000);
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
  signal.throwIfAborted();
  const response = await fetch(url, {
    method: 'GET', redirect: 'error', signal,
    headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...headers },
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    return undefined;
  }
  return record(await response.json());
}
