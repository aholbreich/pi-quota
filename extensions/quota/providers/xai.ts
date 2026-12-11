import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from '../snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, isoTime, percent, record, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

async function read(token: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  const parts = token.split('.');
  if (parts.length !== 3) return;
  const claims = record(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')));
  const user = headerValue(claims?.sub) ?? headerValue(claims?.principal_id);
  if (!user) return;
  const payload = await getQuotaJson('https://cli-chat-proxy.grok.com/v1/billing?format=credits', token, ctx, {
    'X-XAI-Token-Auth': 'xai-grok-cli', 'x-userid': user,
    'x-grok-client-version': 'pi-quota', 'x-grok-client-mode': 'headless',
  });
  const config = record(payload?.config);
  const period = record(config?.currentPeriod);
  const label = period?.type === 'USAGE_PERIOD_TYPE_WEEKLY' ? 'W' : period?.type === 'USAGE_PERIOD_TYPE_MONTHLY' ? 'M' : undefined;
  if (label) return snapshot([window(label, percent(config?.creditUsagePercent), isoTime(period?.end))]);
}

export const xai: Provider = {
  id: 'xai',
  name: 'Grok subscription',
  footerName: 'Grok',
  kind: 'subscription',
  windowLabels: ['W', 'M'],
  async findReader() {
    const stored = await readPiCredential('xai');
    if (stored?.type !== 'oauth') return;
    const token = headerValue(stored.access);
    if (!token && !headerValue(stored.refresh)) return;
    if (!token || typeof stored.expires !== 'number' || !Number.isFinite(stored.expires) || stored.expires <= Date.now()) return null;
    return ctx => read(token, ctx);
  },
};
