import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Snapshot } from '../core/snapshot.ts';
import { readCredentialFile } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, isoTime, notExpired, percent, record, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

// Claude Code's own login is independent of Pi's `anthropic` credential.
const configDir = () => process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude');

const lanes = [
  ['5h', 'session', 'five_hour'],
  ['W', 'weekly_all', 'seven_day'],
] as const;

async function read(token: string, signal: AbortSignal | undefined): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://api.anthropic.com/api/oauth/usage', token, signal, {
    'anthropic-beta': 'oauth-2025-04-20',
  });
  const limits = Array.isArray(payload?.['limits']) ? payload['limits'].map(record) : [];
  return snapshot(lanes.map(([label, kind, legacy]) => {
    for (const limit of limits) {
      if (limit?.['kind'] !== kind) continue;
      const entry = window(label, percent(limit['percent']), isoTime(limit['resets_at']));
      if (entry) return entry;
    }
    const limit = record(payload?.[legacy]);
    return window(label, percent(limit?.['utilization']), isoTime(limit?.['resets_at']));
  }));
}

export const claudeCode: Provider = {
  id: 'claude-code',
  name: 'Claude subscription',
  footerName: 'Claude',
  kind: 'subscription',
  windowLabels: ['5h', 'W'],
  refresh: { minutes: 2, fast: [{ label: '5h', used: 80 }, { label: 'W', used: 96 }] },
  cacheScope: () => resolve(configDir()),
  async findReader() {
    const stored = await readCredentialFile(join(configDir(), '.credentials.json'));
    const oauth = record(stored?.['claudeAiOauth']);
    const token = headerValue(oauth?.['accessToken']);
    if (!token && !headerValue(oauth?.['refreshToken'])) return undefined;
    if (!token || !notExpired(oauth?.['expiresAt'])) return null;
    return signal => read(token, signal);
  },
};
