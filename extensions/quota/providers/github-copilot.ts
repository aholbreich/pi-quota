import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from '../snapshot.ts';
import { readPiCredential } from './shared/credentials.ts';
import { getQuotaJson } from './shared/http.ts';
import { headerValue, isoTime, percent, record, snapshot, window } from './shared/parse.ts';
import type { Provider } from './shared/types.ts';

async function read(token: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://api.github.com/copilot_internal/user', token, ctx, {
    'User-Agent': 'GitHubCopilotChat/0.35.0',
    'Editor-Version': 'vscode/1.107.0',
    'Editor-Plugin-Version': 'copilot-chat/0.35.0',
    'Copilot-Integration-Id': 'vscode-chat',
  });
  const premium = record(record(payload?.quota_snapshots)?.premium_interactions);
  if (!premium || premium.unlimited === true) return;
  let left = percent(premium.percent_remaining);
  if (premium.percent_remaining === undefined) {
    const { entitlement, remaining } = premium;
    if (typeof entitlement === 'number' && Number.isFinite(entitlement) && entitlement > 0 && typeof remaining === 'number') {
      left = percent((remaining / entitlement) * 100);
    }
  }
  // Date-only replies don't identify the time of day for every Copilot billing mode.
  const resetAt = isoTime(payload?.quota_reset_date_utc) ?? isoTime(payload?.quota_reset_date);
  return snapshot([window('M', left === undefined ? undefined : 100 - left, resetAt)]);
}

export const githubCopilot: Provider = {
  id: 'github-copilot',
  name: 'GitHub Copilot subscription',
  footerName: 'Copilot',
  kind: 'subscription',
  windowLabels: ['M'],
  async findReader() {
    const stored = await readPiCredential('github-copilot');
    if (stored?.type !== 'oauth') return;
    // Pi stores the original GitHub bearer in `refresh`; `access` is a separate inference token.
    const token = headerValue(stored.refresh);
    if (!token && !headerValue(stored.access)) return;
    if (!token || (stored.enterpriseUrl != null && stored.enterpriseUrl !== 'github.com')) return null;
    return ctx => read(token, ctx);
  },
};
