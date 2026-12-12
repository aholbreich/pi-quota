import type { Snapshot } from '../core/snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, isoTime, notExpired, percent, record, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

const periodLabels = new Map([['USAGE_PERIOD_TYPE_WEEKLY', 'W'], ['USAGE_PERIOD_TYPE_MONTHLY', 'M']]);

function userOf(token: string): string | undefined {
  const [, claims] = token.split('.');
  if (claims === undefined || token.split('.').length !== 3) return undefined;
  const decoded = record(JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')));
  return headerValue(decoded?.['sub']) ?? headerValue(decoded?.['principal_id']);
}

async function read(token: string, signal: AbortSignal | undefined): Promise<Snapshot | undefined> {
  const user = userOf(token);
  if (!user) return undefined;
  const payload = await getQuotaJson('https://cli-chat-proxy.grok.com/v1/billing?format=credits', token, signal, {
    'X-XAI-Token-Auth': 'xai-grok-cli', 'x-userid': user,
    'x-grok-client-version': 'pi-quota', 'x-grok-client-mode': 'headless',
  });
  const config = record(payload?.['config']);
  const period = record(config?.['currentPeriod']);
  const label = typeof period?.['type'] === 'string' ? periodLabels.get(period['type']) : undefined;
  return label ? snapshot([window(label, percent(config?.['creditUsagePercent']), isoTime(period?.['end']))]) : undefined;
}

export const xai: Provider = {
  id: 'xai',
  name: 'Grok subscription',
  footerName: 'Grok',
  kind: 'subscription',
  windowLabels: ['W', 'M'],
  refresh: { minutes: 10 },
  async findReader() {
    const stored = await readPiCredential('xai');
    if (stored?.['type'] !== 'oauth') return undefined;
    const token = headerValue(stored['access']);
    if (!token && !headerValue(stored['refresh'])) return undefined;
    if (!token || !notExpired(stored['expires'])) return null;
    return signal => read(token, signal);
  },
};
