import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getAgentDir, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from './footer.ts';

type UsageWindow = NonNullable<Snapshot['windows']>[number];

function record(input: unknown): Record<string, unknown> | undefined {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input as Record<string, unknown>;
}

function headerValue(input: unknown): string | undefined {
  if (typeof input === 'string' && /^[\x21-\x7e]+$/.test(input)) return input;
}

function percent(input: unknown): number | undefined {
  if (typeof input === 'number' && input >= 0 && input <= 100) return input;
}

function isoTime(input: unknown): number | undefined {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(input)) return;
  const at = Date.parse(input);
  if (Number.isFinite(at) && at > 0) return at;
}

function epochSeconds(input: unknown): number | undefined {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input <= 0) return;
  const at = input * 1000;
  if (at <= 8.64e15) return at;
}

function window(label: UsageWindow['label'], used: number | undefined, resetAt: number | undefined): UsageWindow | undefined {
  if (used !== undefined && resetAt !== undefined) return { label, used, resetAt };
}

function snapshot(entries: (UsageWindow | undefined)[]): Snapshot | undefined {
  const windows = entries.filter(entry => entry !== undefined);
  if (windows.length) return { at: Date.now(), windows };
}

async function getQuotaJson(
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

async function readClaude(token: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://api.anthropic.com/api/oauth/usage', token, ctx, {
    'anthropic-beta': 'oauth-2025-04-20',
  });
  const limits = Array.isArray(payload?.limits) ? payload.limits.map(record) : [];
  return snapshot(([
    ['5h', 'session', 'five_hour'],
    ['W', 'weekly_all', 'seven_day'],
  ] as const).map(([label, kind, legacy]) => {
    for (const limit of limits) {
      if (limit?.kind !== kind) continue;
      const entry = window(label, percent(limit.percent), isoTime(limit.resets_at));
      if (entry) return entry;
    }
    const limit = record(payload?.[legacy]);
    return window(label, percent(limit?.utilization), isoTime(limit?.resets_at));
  }));
}

async function readCodex(token: string, accountId: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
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

async function readCopilot(token: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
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

async function readGrok(token: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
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

async function readDeepSeek(token: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  const payload = await getQuotaJson('https://api.deepseek.com/user/balance', token, ctx);
  const balances = payload?.balance_infos;
  // Snapshot describes a single balance; never combine currencies or hide another balance.
  if (!Array.isArray(balances) || balances.length !== 1) return;
  const { currency, total_balance: total } = record(balances[0]) ?? {};
  if (currency !== 'USD' && currency !== 'CNY') return;
  if (typeof total !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(total)) return;
  const amount = Number(total);
  if (Number.isFinite(amount)) return { at: Date.now(), balance: { amount, currency } };
}

type QuotaReader = (ctx: ExtensionContext) => Promise<Snapshot | undefined>;

async function readCredentialFile(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const contents = await readFile(path, 'utf8');
    const data = record(JSON.parse(contents.replace(/^\uFEFF/, '')));
    if (!data) throw new Error('Expected a credential record.');
    return data;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
}

async function readPiCredential(provider: string): Promise<Record<string, unknown> | undefined> {
  // The SDK's readStoredCredential collapses read and parse failures into missing credentials.
  const auth = await readCredentialFile(join(getAgentDir(), 'auth.json'));
  return record(auth?.[provider]);
}

// undefined: no recognized credential; null: registered, but not usable for a quota request.
async function quotaReader(provider: string): Promise<QuotaReader | null | undefined> {
  switch (provider) {
    case 'claude-code': {
      // Claude Code's own login is independent of Pi's `anthropic` credential.
      const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
      const stored = await readCredentialFile(join(dir, '.credentials.json'));
      const oauth = record(stored?.claudeAiOauth);
      const token = headerValue(oauth?.accessToken);
      if (!token && !headerValue(oauth?.refreshToken)) return;
      const expires = oauth?.expiresAt;
      if (!token || typeof expires !== 'number' || !Number.isFinite(expires) || expires <= Date.now()) return null;
      return ctx => readClaude(token, ctx);
    }
    case 'openai-codex': {
      const stored = await readPiCredential(provider);
      if (stored?.type !== 'oauth') return;
      const token = headerValue(stored.access);
      if (!token && !headerValue(stored.refresh)) return;
      const accountId = headerValue(stored.accountId);
      const expires = stored.expires;
      if (!token || !accountId || typeof expires !== 'number' || !Number.isFinite(expires) || expires <= Date.now()) return null;
      return ctx => readCodex(token, accountId, ctx);
    }
    case 'xai': {
      const stored = await readPiCredential(provider);
      if (stored?.type !== 'oauth') return;
      const token = headerValue(stored.access);
      if (!token && !headerValue(stored.refresh)) return;
      if (!token || typeof stored.expires !== 'number' || !Number.isFinite(stored.expires) || stored.expires <= Date.now()) return null;
      return ctx => readGrok(token, ctx);
    }
    case 'github-copilot': {
      const stored = await readPiCredential(provider);
      if (stored?.type !== 'oauth') return;
      // Pi stores the original GitHub bearer in `refresh`; `access` is a separate inference token.
      const token = headerValue(stored.refresh);
      if (!token && !headerValue(stored.access)) return;
      if (!token || (stored.enterpriseUrl != null && stored.enterpriseUrl !== 'github.com')) return null;
      return ctx => readCopilot(token, ctx);
    }
    case 'deepseek': {
      const stored = await readPiCredential(provider);
      if (stored?.type !== 'api_key' || typeof stored.key !== 'string' || !stored.key.trim()) return;
      // A stored key may require resolution, but the quota reader never resolves it.
      const token = headerValue(stored.key);
      if (!token || token.startsWith('!') || token.includes('$')) return null;
      return ctx => readDeepSeek(token, ctx);
    }
  }
}

/** Check for a stored quota credential; reject with a safe error when discovery fails. */
export async function isQuotaConnected(provider: string, _ctx: ExtensionContext): Promise<boolean> {
  try {
    return await quotaReader(provider) !== undefined;
  } catch {
    // File and parse errors can include account details or credentials.
    throw new Error('Quota credentials are unreadable.');
  }
}

/** Read a provider's quota using only already-stored credentials, without resolving or refreshing auth. */
export async function readQuota(provider: string, ctx: ExtensionContext): Promise<Snapshot | undefined> {
  try {
    const read = await quotaReader(provider);
    return await read?.(ctx);
  } catch {
    // Credential and provider errors can contain secrets; an unreadable snapshot is unknown.
  }
}
