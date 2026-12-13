import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isQuotaConnected, readQuota } from '../src/providers/index.ts';
import { registerQuotaStatus } from '../src/surfaces/status-tool.ts';

const now = Date.parse('2026-12-02T12:00:00Z');
const ctx = {
  get modelRegistry() {
    assert.fail('quota readers must not resolve model authentication');
  },
};

async function testProfile(t, { pi, claude } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-readers-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const piDir = join(root, 'pi');
  const claudeDir = join(root, 'claude');
  await Promise.all([mkdir(piDir), mkdir(claudeDir)]);
  for (const [name, value] of Object.entries({
    HOME: root,
    USERPROFILE: root,
    PI_CODING_AGENT_DIR: piDir,
    CLAUDE_CONFIG_DIR: claudeDir,
    DEEPSEEK_API_KEY: undefined,
    COPILOT_GITHUB_TOKEN: undefined,
  })) {
    const previous = process.env[name];
    t.after(() => { setEnv(name, previous); });
    setEnv(name, value);
  }
  t.mock.method(Date, 'now', () => now);

  const piPath = join(piDir, 'auth.json');
  const claudePath = join(claudeDir, '.credentials.json');
  if (pi !== undefined) await writeFile(piPath, JSON.stringify(pi));
  if (claude !== undefined) await writeFile(claudePath, JSON.stringify(claude));
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected request');
  });
  return { piDir, piPath, claudePath, fetch };
}

function setEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

const connectedProviders = ['claude-code', 'openai-codex', 'github-copilot', 'deepseek'];
const futureClaude = { claudeAiOauth: { accessToken: 'fixture-claude-access', expiresAt: now + 60_000 } };
const piCredential = {
  'openai-codex': {
    type: 'oauth', access: 'fixture-codex-access', refresh: 'fixture-codex-refresh',
    expires: now + 60_000, accountId: 'fixture-account',
  },
  'github-copilot': {
    type: 'oauth', access: 'fixture-copilot-inference', refresh: 'fixture-github-oauth', expires: now - 60_000,
  },
  deepseek: { type: 'api_key', key: 'fixture-deepseek-key' },
};

function reply(fetch, data) {
  fetch.mock.mockImplementation(async () => Response.json(data));
}

test('Grok reads included subscription credits, not purchased credits or API keys', async t => {
  const access = `test.${Buffer.from(JSON.stringify({ sub: 'test-user' })).toString('base64url')}.test`;
  const { piPath, fetch } = await testProfile(t, { pi: { xai: { type: 'oauth', access, expires: now + 60000 } } });
  const end = '2026-12-08T00:00:00Z';
  for (const [type, label] of [['WEEKLY', 'W'], ['MONTHLY', 'M']]) {
    reply(fetch, { config: { creditUsagePercent: 42.5, currentPeriod: { type: `USAGE_PERIOD_TYPE_${type}`, end } } });
    assert.deepEqual(await readQuota('xai', ctx), { at: now, windows: [{ label, used: 42.5, resetAt: Date.parse(end) }] });
    assert.equal(assertRequest(fetch, 'https://cli-chat-proxy.grok.com/v1/billing?format=credits', access).get('x-userid'), 'test-user');
    fetch.mock.resetCalls();
  }
  reply(fetch, { config: { prepaidBalance: { val: 0 } } });
  assert.equal(await readQuota('xai', ctx), undefined);
  await writeFile(piPath, JSON.stringify({ xai: { type: 'api_key', key: 'test' } }));
  assert.equal(await isQuotaConnected('xai', ctx), false);
  assert.equal(await readQuota('xai', ctx), undefined);
  assert.equal(fetch.mock.callCount(), 1);
});

test('Google AI Ultra reads the pooled monthly allowance from Pi\'s plan sign-in, never a Gemini API key', async t => {
  const ultra = { type: 'oauth', access: 'fixture-ultra-access', refresh: 'fixture-ultra-refresh', expires: now + 60000 };
  const { piPath, fetch } = await testProfile(t, { pi: { 'google-ai-ultra': ultra } });
  const resetTime = '2026-12-20T08:00:00Z';
  reply(fetch, { remainingPercentage: 12.5, resetTime, modelUsages: [{ modelId: 'gemini-4-neon', usedPercentage: 100 }] });
  assert.deepEqual(await readQuota('google-ai-ultra', ctx), { at: now, windows: [{ label: 'M', used: 87.5, resetAt: Date.parse(resetTime) }] });
  const headers = assertRequest(fetch, 'https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota', ultra.access);
  assert.equal(headers.get('dpop'), null);
  for (const data of [{}, { remainingPercentage: 50 }, { remainingPercentage: true, resetTime }, { remainingPercentage: 101, resetTime }]) {
    reply(fetch, data);
    assert.equal(await readQuota('google-ai-ultra', ctx), undefined, JSON.stringify(data));
  }
  await writeFile(piPath, JSON.stringify({ google: { type: 'api_key', key: 'fixture-gemini-key' } }));
  fetch.mock.resetCalls();
  assert.equal(await isQuotaConnected('google-ai-ultra', ctx), false);
  assert.equal(await readQuota('google-ai-ultra', ctx), undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

function assertRequest(fetch, endpoint, token) {
  assert.equal(fetch.mock.callCount(), 1);
  const [url, request] = fetch.mock.calls[0].arguments;
  const headers = new Headers(request.headers);
  assert.equal(url, endpoint);
  assert.equal(request.method, 'GET');
  assert.equal(request.redirect, 'error');
  assert.equal(request.body, undefined);
  assert.ok(request.signal instanceof AbortSignal);
  assert.equal(headers.get('accept'), 'application/json');
  assert.equal(headers.get('authorization'), `Bearer ${token}`);
  return headers;
}

test('unsupported providers and absent credentials do not issue quota requests or write credentials', async t => {
  const { fetch, piDir } = await testProfile(t);
  for (const provider of ['llama.cpp', ...connectedProviders]) {
    assert.equal(await isQuotaConnected(provider, ctx), false, provider);
    assert.equal(await readQuota(provider, ctx), undefined);
  }
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await readdir(piDir), []);
});

test('connection checks recognize the stored credentials without fetching or changing them', async t => {
  const { fetch, piPath, claudePath } = await testProfile(t, { pi: piCredential, claude: futureClaude });
  for (const provider of connectedProviders) assert.equal(await isQuotaConnected(provider, ctx), true, provider);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(await readFile(piPath, 'utf8'), JSON.stringify(piCredential));
  assert.equal(await readFile(claudePath, 'utf8'), JSON.stringify(futureClaude));
});

test('Pi Anthropic and environment-only credentials do not connect quota readers', async t => {
  const { fetch } = await testProfile(t, { pi: {
    anthropic: { ...piCredential['openai-codex'] },
    'openai-codex': { type: 'api_key', key: 'fixture-openai-key' },
  } });
  setEnv('DEEPSEEK_API_KEY', 'fixture-deepseek-env');
  setEnv('COPILOT_GITHUB_TOKEN', 'fixture-copilot-env');
  for (const provider of connectedProviders) assert.equal(await isQuotaConnected(provider, ctx), false, provider);
  assert.equal(await isQuotaConnected('anthropic', ctx), false);
  assert.equal(fetch.mock.callCount(), 0);
});

test('empty credential records do not count as connections', async t => {
  const { fetch } = await testProfile(t, { pi: {
    'openai-codex': { type: 'oauth' },
    'github-copilot': { type: 'oauth' },
    deepseek: { type: 'api_key', key: '' },
  }, claude: { claudeAiOauth: {} } });
  for (const provider of connectedProviders) assert.equal(await isQuotaConnected(provider, ctx), false, provider);
  assert.equal(fetch.mock.callCount(), 0);
});

function quotaStatus(t) {
  let tool;
  const get = t.mock.fn(readQuota);
  registerQuotaStatus({ registerTool(value) { tool = value; } }, get, isQuotaConnected);
  t.after(() => assert.equal(get.mock.callCount(), 0));
  return async (args = {}) => (await tool.execute('fixture-call', args, undefined, undefined, ctx)).content[0].text;
}

function isSanitizedReadError(error) {
  return error instanceof Error && error.message === 'Quota credentials are unreadable.' && error.cause === undefined;
}

test('missing credential files are not connected in quota status', async t => {
  await testProfile(t);
  const status = quotaStatus(t);
  assert.equal(await status({ provider: 'claude-code' }), 'Claude subscription: unknown; not connected');
  assert.equal(await status({ provider: 'openai-codex' }), 'ChatGPT Codex subscription: unknown; not connected');
  assert.equal(await status(), 'No connected quota providers found.');
});

test('malformed Claude credential files produce sanitized unknown quota status', async t => {
  const { fetch, claudePath } = await testProfile(t);
  await writeFile(claudePath, 'fixture-secret@invalid.test');
  const status = quotaStatus(t);
  const unknown = 'Claude subscription: unknown';
  assert.equal(await status({ provider: 'claude-code' }), unknown);
  assert.equal(await status(), unknown);
  await assert.rejects(() => isQuotaConnected('claude-code', ctx), isSanitizedReadError);
  assert.equal(await readQuota('claude-code', ctx), undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test('unreadable Pi credential files produce sanitized unknown quota status', async t => {
  const { fetch, piPath } = await testProfile(t);
  const status = quotaStatus(t);
  const unknown = [
    'ChatGPT Codex subscription: unknown',
    'GitHub Copilot subscription: unknown',
    'Google AI Ultra plan: unknown',
    'Grok subscription: unknown',
    'DeepSeek account balance: quota unknown',
  ];
  await writeFile(piPath, 'fixture-secret@invalid.test');
  assert.equal(await status({ provider: 'openai-codex' }), unknown[0]);
  assert.equal(await status(), unknown.join('\n'));
  await assert.rejects(() => isQuotaConnected('openai-codex', ctx), isSanitizedReadError);
  await rm(piPath);
  await mkdir(piPath); // A non-ENOENT read error without relying on effective permissions.
  assert.equal(await status({ provider: 'deepseek' }), unknown.at(-1));
  assert.equal(await status(), unknown.join('\n'));
  assert.equal(await readQuota('deepseek', ctx), undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test('expired Claude CLI and Codex OAuth credentials remain connected and are never refreshed', async t => {
  const pi = {
    'openai-codex': {
      type: 'oauth', access: 'fixture-codex-access', refresh: 'fixture-codex-refresh',
      expires: now - 1, accountId: 'fixture-account',
    },
  };
  const claude = {
    claudeAiOauth: { accessToken: 'fixture-claude-access', refreshToken: 'fixture-claude-refresh', expiresAt: now },
  };
  const { fetch, piPath, claudePath } = await testProfile(t, { pi, claude });
  assert.equal(await isQuotaConnected('openai-codex', ctx), true);
  assert.equal(await isQuotaConnected('claude-code', ctx), true);
  assert.equal(await readQuota('openai-codex', ctx), undefined);
  assert.equal(await readQuota('claude-code', ctx), undefined);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(await readFile(piPath, 'utf8'), JSON.stringify(pi));
  assert.equal(await readFile(claudePath, 'utf8'), JSON.stringify(claude));
});

test('Claude reads shared CLI windows, preferring valid limits and falling back per window', async t => {
  const { fetch } = await testProfile(t, {
    claude: futureClaude,
    pi: { anthropic: { type: 'oauth', access: 'not-the-claude-cli-token' } },
  });
  const fiveHour = '2026-12-02T17:00:00.000+00:00';
  const weekly = '2026-12-08T03:00:00Z';
  // Adapted from the redacted live reply in nredd/pi-harness, subscription-router/tests/usage.test.ts.
  reply(fetch, {
    five_hour: { utilization: 0, resets_at: fiveHour },
    seven_day: { utilization: 30, resets_at: weekly },
    seven_day_opus: { utilization: 100, resets_at: weekly },
    limits: [
      { kind: 'session', percent: 'invalid', resets_at: fiveHour },
      { kind: 'weekly_all', group: 'weekly', percent: 40, resets_at: weekly, scope: null },
      { kind: 'weekly_scoped', group: 'weekly', percent: 100, resets_at: weekly },
    ],
  });
  assert.deepEqual(await readQuota('claude-code', ctx), { at: now, windows: [
    { label: '5h', used: 0, resetAt: Date.parse(fiveHour) },
    { label: 'W', used: 40, resetAt: Date.parse(weekly) },
  ] });
  const headers = assertRequest(fetch, 'https://api.anthropic.com/api/oauth/usage', 'fixture-claude-access');
  assert.equal(headers.get('anthropic-beta'), 'oauth-2025-04-20');
});

test('Codex identifies shared windows by duration, not position, and converts epoch seconds', async t => {
  const { fetch } = await testProfile(t, { pi: piCredential });
  // Adapted from the public test fixture in singh-gur/pi-usage, test/providers.test.ts.
  reply(fetch, {
    rate_limit: {
      primary_window: { used_percent: 5, limit_window_seconds: 604_800, reset_at: 1_786_624_439 },
      secondary_window: { used_percent: 42, limit_window_seconds: 18_000, reset_at: 1_786_624_000 },
    },
    additional_rate_limits: [{ rate_limit: {
      primary_window: { used_percent: 100, limit_window_seconds: 18_000, reset_at: 1_786_624_439 },
    } }],
  });
  assert.deepEqual(await readQuota('openai-codex', ctx), { at: now, windows: [
    { label: '5h', used: 42, resetAt: 1_786_624_000_000 },
    { label: 'W', used: 5, resetAt: 1_786_624_439_000 },
  ] });
  const headers = assertRequest(fetch, 'https://chatgpt.com/backend-api/wham/usage', 'fixture-codex-access');
  assert.equal(headers.get('chatgpt-account-id'), 'fixture-account');
});

test('Copilot reads monthly premium allowance via the stored GitHub bearer, not inference authentication', async t => {
  const { fetch } = await testProfile(t, { pi: piCredential });
  // Adapted from the public legacy fixture in narumiruna/pi-extensions, pi-usage/test/adapters.test.ts.
  reply(fetch, {
    quota_reset_date_utc: '2027-01-01T00:00:00Z',
    quota_reset_date: '2027-01-01',
    quota_snapshots: {
      premium_interactions: { entitlement: 300, remaining: 0, percent_remaining: 0, unlimited: false },
      chat: { percent_remaining: 100 },
    },
  });
  assert.deepEqual(await readQuota('github-copilot', ctx), { at: now, windows: [
    { label: 'M', used: 100, resetAt: Date.parse('2027-01-01T00:00:00Z') },
  ] });
  assertRequest(fetch, 'https://api.github.com/copilot_internal/user', 'fixture-github-oauth');
});

test('Copilot accepts a measured AI-credit allowance but not an unlimited or ambiguous window', async t => {
  const { fetch } = await testProfile(t, { pi: piCredential });
  // AI-credit fixture shape from narumiruna/pi-extensions, pi-usage/test/adapters.test.ts.
  const premium = { entitlement: 1500, remaining: 1200, token_based_billing: true, unlimited: false };
  const resetAt = '2027-01-01T12:48:24Z';
  reply(fetch, { quota_snapshots: { premium_interactions: premium }, quota_reset_date: resetAt });
  assert.deepEqual(await readQuota('github-copilot', ctx), { at: now, windows: [
    { label: 'M', used: 20, resetAt: Date.parse(resetAt) },
  ] });
  for (const replyBody of [
    { quota_reset_date_utc: resetAt, quota_snapshots: { premium_interactions: { ...premium, unlimited: true } } },
    { quota_reset_date: '2027-01-01', quota_snapshots: { premium_interactions: premium } },
    { quota_reset_date_utc: resetAt, quota_snapshots: { chat: { percent_remaining: 0 } } },
  ]) {
    reply(fetch, replyBody);
    assert.equal(await readQuota('github-copilot', ctx), undefined);
  }
});

test('DeepSeek exposes total balance without a usage window and preserves a real zero', async t => {
  const { fetch } = await testProfile(t, { pi: piCredential });
  // Official response example: https://api-docs.deepseek.com/api/get-user-balance
  const balance = { currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' };
  reply(fetch, { is_available: true, balance_infos: [balance] });
  assert.deepEqual(await readQuota('deepseek', ctx), { at: now, balance: { amount: 110, currency: 'CNY' } });
  assertRequest(fetch, 'https://api.deepseek.com/user/balance', 'fixture-deepseek-key');
  const zero = { currency: 'USD', total_balance: '0.00', granted_balance: '0.00', topped_up_balance: '0.00' };
  reply(fetch, { is_available: false, balance_infos: [zero] });
  assert.deepEqual(await readQuota('deepseek', ctx), { at: now, balance: { amount: 0, currency: 'USD' } });
  reply(fetch, { is_available: true, balance_infos: [balance, zero] });
  assert.equal(await readQuota('deepseek', ctx), undefined);
});

test('unreadable quota for a stored login or key does not cause a request', async t => {
  const { fetch } = await testProfile(t, { pi: {
    anthropic: { type: 'oauth', access: 'not-the-cli-token', expires: now + 60_000 },
    'openai-codex': { ...piCredential['openai-codex'], accountId: 'invalid\nheader' },
    'github-copilot': { ...piCredential['github-copilot'], enterpriseUrl: 'git.example.test' },
    deepseek: { type: 'api_key', key: '!do-not-execute' },
  } });
  assert.equal(await isQuotaConnected('claude-code', ctx), false);
  for (const provider of ['openai-codex', 'github-copilot', 'deepseek']) {
    assert.equal(await isQuotaConnected(provider, ctx), true, provider);
  }
  for (const provider of connectedProviders) assert.equal(await readQuota(provider, ctx), undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test('HTTP errors, malformed payloads, and cancellation keep quota unknown', async t => {
  const { fetch } = await testProfile(t, { pi: piCredential });
  const json = t.mock.fn(async () => ({ balance_infos: [{ currency: 'USD', total_balance: '100' }] }));
  fetch.mock.mockImplementation(async () => ({ ok: false, json }));
  assert.equal(await readQuota('deepseek', ctx), undefined);
  assert.equal(json.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 1);

  fetch.mock.mockImplementation(async () => { throw new Error('unreadable provider reply'); });
  assert.equal(await readQuota('deepseek', ctx), undefined);
  fetch.mock.mockImplementation(async () => new Response('broken JSON'));
  assert.equal(await readQuota('deepseek', ctx), undefined);
  reply(fetch, { rate_limit: { primary_window: { used_percent: null, limit_window_seconds: 18_000, reset_at: 0 } } });
  assert.equal(await readQuota('openai-codex', ctx), undefined);
  reply(fetch, { is_available: true, balance_infos: [{ currency: 'USD', total_balance: ' ' }] });
  assert.equal(await readQuota('deepseek', ctx), undefined);

  const previous = fetch.mock.callCount();
  assert.equal(await readQuota('deepseek', { signal: AbortSignal.abort() }), undefined);
  assert.equal(fetch.mock.callCount(), previous);
});
