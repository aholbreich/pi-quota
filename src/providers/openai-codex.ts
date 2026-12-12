import type { Snapshot } from '../core/snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { epochSeconds, headerValue, notExpired, percent, record, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

// Windows are identified by their duration, not by their position in the reply.
const windowsBySeconds = [[18000, '5h'], [604800, 'W']] as const;

async function read(token: string, accountId: string, signal: AbortSignal | undefined): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://chatgpt.com/backend-api/wham/usage', token, signal, {
    'ChatGPT-Account-Id': accountId,
  });
  const limits = record(payload?.['rate_limit']);
  const lanes = [record(limits?.['primary_window']), record(limits?.['secondary_window'])];
  return snapshot(windowsBySeconds.map(([seconds, label]) => {
    for (const lane of lanes) {
      if (lane?.['limit_window_seconds'] !== seconds) continue;
      const entry = window(label, percent(lane['used_percent']), epochSeconds(lane['reset_at']));
      if (entry) return entry;
    }
    return undefined;
  }));
}

export const openaiCodex: Provider = {
  id: 'openai-codex',
  name: 'ChatGPT Codex subscription',
  footerName: 'Codex',
  kind: 'subscription',
  windowLabels: ['5h', 'W'],
  refresh: { minutes: 2, fast: [{ label: '5h', used: 80 }, { label: 'W', used: 96 }] },
  async findReader() {
    const stored = await readPiCredential('openai-codex');
    if (stored?.['type'] !== 'oauth') return undefined;
    const token = headerValue(stored['access']);
    if (!token && !headerValue(stored['refresh'])) return undefined;
    const accountId = headerValue(stored['accountId']);
    if (!token || !accountId || !notExpired(stored['expires'])) return null;
    return signal => read(token, accountId, signal);
  },
};
