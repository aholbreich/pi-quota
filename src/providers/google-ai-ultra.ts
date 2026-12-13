import type { Snapshot } from '../core/snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, isoTime, notExpired, percent, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

// Google's per-user quota for eligible coding agents: one monthly allowance pooled across all plan models.
// The access token is a plain bearer token here; DPoP is only needed to renew it, which pi-quota never does.
async function read(token: string, signal: AbortSignal | undefined): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota', token, signal);
  const remaining = percent(payload?.['remainingPercentage']);
  const used = remaining === undefined ? undefined : Number((100 - remaining).toFixed(2));
  return snapshot([window('M', used, isoTime(payload?.['resetTime']))]);
}

export const googleAiUltra: Provider = {
  id: 'google-ai-ultra',
  name: 'Google AI Ultra plan',
  footerName: 'Gemini',
  kind: 'subscription',
  windowLabels: ['M'],
  refresh: { minutes: 5, fast: [{ label: 'M', used: 95 }] },
  async findReader() {
    const stored = await readPiCredential('google-ai-ultra');
    if (stored?.['type'] !== 'oauth') return undefined;
    const token = headerValue(stored['access']);
    if (!token && !headerValue(stored['refresh'])) return undefined;
    if (!token || !notExpired(stored['expires'])) return null;
    return signal => read(token, signal);
  },
};
