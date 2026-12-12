import type { Snapshot } from '../core/snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, isoTime, percent, record, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

const editorHeaders = {
  'User-Agent': 'GitHubCopilotChat/0.35.0',
  'Editor-Version': 'vscode/1.107.0',
  'Editor-Plugin-Version': 'copilot-chat/0.35.0',
  'Copilot-Integration-Id': 'vscode-chat',
};

/** Percent of the premium allowance left: reported directly, or measured from entitlement and remainder. */
function percentLeft(premium: Record<string, unknown>): number | undefined {
  if (premium['percent_remaining'] !== undefined) return percent(premium['percent_remaining']);
  const { entitlement, remaining } = premium;
  if (typeof entitlement !== 'number' || !Number.isFinite(entitlement) || entitlement <= 0) return undefined;
  return typeof remaining === 'number' ? percent((remaining / entitlement) * 100) : undefined;
}

async function read(token: string, signal: AbortSignal | undefined): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://api.github.com/copilot_internal/user', token, signal, editorHeaders);
  const premium = record(record(payload?.['quota_snapshots'])?.['premium_interactions']);
  if (!premium || premium['unlimited'] === true) return undefined;
  const left = percentLeft(premium);
  // Date-only replies don't identify the time of day for every Copilot billing mode.
  const resetAt = isoTime(payload?.['quota_reset_date_utc']) ?? isoTime(payload?.['quota_reset_date']);
  return snapshot([window('M', left === undefined ? undefined : 100 - left, resetAt)]);
}

export const githubCopilot: Provider = {
  id: 'github-copilot',
  name: 'GitHub Copilot subscription',
  footerName: 'Copilot',
  kind: 'subscription',
  windowLabels: ['M'],
  refresh: { minutes: 15 },
  async findReader() {
    const stored = await readPiCredential('github-copilot');
    if (stored?.['type'] !== 'oauth') return undefined;
    // Pi stores the original GitHub bearer in `refresh`; `access` is a separate inference token.
    const token = headerValue(stored['refresh']);
    if (!token && !headerValue(stored['access'])) return undefined;
    const enterprise = stored['enterpriseUrl'];
    if (!token || (enterprise != null && enterprise !== 'github.com')) return null;
    return signal => read(token, signal);
  },
};
