import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { record } from './parse.ts';

//sahred http call
/** GET a provider's quota as JSON: bearer auth, no redirects, 5 s timeout. Not OK means no reading. */
export async function getQuotaJson(
  url: string, token: string, ctx: ExtensionContext, headers?: Record<string, string>,
): Promise<Record<string, unknown> | undefined> {
  const timeout = AbortSignal.timeout(5000);
  const requestSignal = ctx.signal;
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  signal.throwIfAborted();
  const response = await fetch(url, {
    method: 'GET', redirect: 'error', signal,
    headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...headers },
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    return;
  }
  return record(await response.json());
}
