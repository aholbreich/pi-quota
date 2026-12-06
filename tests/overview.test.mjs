import assert from 'node:assert/strict';
import test from 'node:test';
import { registerQuotaCommand, renderOverview } from '../extensions/quota/overview.ts';
import { quotaService } from '../extensions/quota/quota-service.ts';

const now = Date.UTC(2026, 0, 1, 12);
const minute = 60_000;

test('the overview lists subscriptions, balances and missing sign-ins in catalog order', () => {
  const text = renderOverview([
    { provider: 'deepseek', connected: true, snapshot: { at: now - 6 * minute, balance: { amount: 14.2, currency: 'USD' } } },
    { provider: 'claude-code', connected: true, snapshot: { at: now, windows: [
      { label: '5h', used: 99.995, resetAt: now + 190 * minute },
      { label: 'W', used: 18, resetAt: now + 4 * 1440 * minute },
    ] } },
    { provider: 'github-copilot', connected: false },
    { provider: 'openai-codex', connected: true },
  ], now);
  assert.equal(text, [
    'Claude subscription  (just read)',
    '  5-hour: <0.01% left, resets in 3h 10m',
    '  weekly: 82% left, resets in 4d',
    'ChatGPT Codex subscription',
    '  quota unknown',
    'DeepSeek balance 14.20 USD  (6m old)',
    'Not connected: GitHub Copilot',
  ].join('\n'));
});

test('expired, invalid and unexpected windows are never shown', () => {
  const secret = 'fixture-account@example.invalid';
  const text = renderOverview([{ provider: 'github-copilot', connected: true, snapshot: { at: now - 1000, windows: [
    { label: secret, used: 10, resetAt: now + minute },
    { label: 'M', used: 100, resetAt: now - 1 },
    { label: 'M', used: 140, resetAt: now + minute },
  ] } }, { provider: 'deepseek', connected: true, snapshot: { at: now, balance: { amount: 3, currency: secret } } }], now);
  assert.equal(text, 'GitHub Copilot subscription\n  quota unknown\nDeepSeek balance unknown');
});

function command(read, cache = new Map(), connected = async () => true) {
  let registered, shown;
  const quota = quotaService(read, cache, { now: () => now });
  registerQuotaCommand({ registerCommand: (name, options) => { assert.equal(name, 'quota'); registered = options; } },
    quota, connected, () => now);
  const ctx = { hasUI: true, ui: { notify: (text, level) => { shown = { text, level }; } } };
  return { run: async args => { await registered.handler(args, ctx); return shown; }, registered };
}

test('/quota shows the known snapshot while /quota refresh re-reads one older than the interval', async () => {
  const reads = [];
  const cache = new Map([['claude-code', { attempted: now - 6 * minute,
    snapshot: { at: now - 6 * minute, windows: [{ label: '5h', used: 40, resetAt: now + 60 * minute }] } }]]);
  const { run } = command(async provider => { reads.push(provider); }, cache,
    async provider => provider === 'claude-code');
  assert.match((await run('')).text, /^Claude subscription {2}\(6m old\)$/m);
  assert.deepEqual(reads, []);
  await run(' refresh ');
  assert.deepEqual(reads, ['claude-code']);
});

test('a failing sign-in check is unknown, not "not connected", and reveals no error', async () => {
  const { run } = command(async () => undefined, new Map(), async provider => {
    if (provider === 'openai-codex') throw Error('fixture-access-token');
    return false;
  });
  const { text } = await run('');
  assert.match(text, /^ChatGPT Codex subscription\n {2}quota unknown$/m);
  assert.doesNotMatch(text, /Not connected:.*ChatGPT Codex|fixture-access-token/);
});

test('unknown arguments show the usage and completion offers refresh', async () => {
  const { run, registered } = command(async () => assert.fail('no read expected'));
  assert.deepEqual(await run('everything'), { text: 'Usage: /quota [refresh]', level: 'warning' });
  assert.deepEqual(registered.getArgumentCompletions('re'), [{ value: 'refresh', label: 'refresh' }]);
  assert.equal(registered.getArgumentCompletions('x'), null);
});
