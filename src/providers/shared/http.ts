import { httpOutcome, QuotaReadFailure } from '../../core/diagnosis.ts';
import { record } from './parse.ts';

/** GET a provider's quota as JSON: bearer auth, no redirects, 5 s timeout. Not OK throws its status only. */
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
    throw new QuotaReadFailure(httpOutcome(response.status));
  }
  return record(await response.json());
}

/**
 * Ask a URL for any answer, WITHOUT credentials: no redirects, 3 s timeout.
 * Returns the HTTP status (an error status still means the server answers), or undefined when nothing answered.
 * It takes no cancel signal on purpose: a cancelled request would look like a gateway that does not answer.
 */
export async function probeStatus(url: string): Promise<number | undefined> {
  const signal = AbortSignal.timeout(3000);
  try {
    const response = await fetch(url, { method: 'GET', redirect: 'manual', signal, headers: { accept: 'application/json' } });
    void response.body?.cancel().catch(() => {});
    return response.status;
  } catch {
    return undefined;
  }
}
