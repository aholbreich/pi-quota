import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from '../snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { epochSeconds, headerValue, percent, record, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

async function read(token: string, accountId: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://chatgpt.com/backend-api/wham/usage', token, ctx, {
    'ChatGPT-Account-Id': accountId,
  });
  const limits = record(payload?.rate_limit);
  const lanes = [record(limits?.primary_window), record(limits?.secondary_window)];
  return snapshot(([[18000, '5h'], [604800, 'W']] as const).map(([seconds, label]) => {
    for (const lane of lanes) {
      if (lane?.limit_window_seconds !== seconds) continue;
      const entry = window(label, percent(lane.used_percent), epochSeconds(lane.reset_at));
      if (entry) return entry;
    }
  }));
}

export const openaiCodex: Provider = {
  id: 'openai-codex',
  name: 'ChatGPT Codex subscription',
  footerName: 'Codex',
  kind: 'subscription',
  windowLabels: ['5h', 'W'],
  async findReader() {
    const stored = await readPiCredential('openai-codex');
    if (stored?.type !== 'oauth') return;
    const token = headerValue(stored.access);
    if (!token && !headerValue(stored.refresh)) return;
    const accountId = headerValue(stored.accountId);
    const expires = stored.expires;
    if (!token || !accountId || typeof expires !== 'number' || !Number.isFinite(expires) || expires <= Date.now()) return null;
    return ctx => read(token, accountId, ctx);
  },
};
