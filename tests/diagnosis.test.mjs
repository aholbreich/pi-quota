import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hostOf, keySource, outcomeOf, QuotaReadFailure, tokenFacts } from '../src/core/diagnosis.ts';
import { attemptQuotaRead, describeCustomProviders, describeStoredLogins } from '../src/providers/index.ts';
import { QuotaDiagnostics } from '../src/runtime/diagnostics.ts';
import { createSharedQuotaReader } from '../src/runtime/disk-cache.ts';

const snap = { at: 1_800_000_000_000, windows: [{ label: '5h', used: 20, resetAt: 1_800_001_000_000 }] };
const jwt = claims => ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-diagnosis-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['PI_CODING_AGENT_DIR', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'CORP_KEY']) {
    const before = process.env[name];
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  process.env.PI_CODING_AGENT_DIR = root;
  process.env.XDG_CACHE_HOME = join(root, 'user-cache');
  process.env.XDG_RUNTIME_DIR = join(root, 'runtime');
  return root;
}

test('read failures are classified by type only', () => {
  assert.equal(outcomeOf(new QuotaReadFailure('HTTP 429')), 'HTTP 429');
  assert.equal(outcomeOf(new DOMException('timeout', 'TimeoutError')), 'timed out');
  assert.equal(outcomeOf(new DOMException('aborted', 'AbortError')), 'cancelled');
  assert.equal(outcomeOf(new TypeError('fetch failed')), 'network failure');
  assert.equal(outcomeOf(new SyntaxError('Unexpected token < in JSON')), 'unexpected reply');
  assert.equal(outcomeOf(new TypeError("Cannot read properties of undefined (reading 'sk-secret')")), 'failed');
  assert.equal(outcomeOf('sk-secret'), 'failed');
});

test('JWT facts keep the expiry and issuer host, nothing else', () => {
  const token = jwt({ exp: 1_800_000_000, iss: 'https://login.microsoftonline.com/tenant-7d3c/v2.0', sub: 'alex' });
  assert.deepEqual(tokenFacts(token), { expiresAt: 1_800_000_000_000, issuer: 'login.microsoftonline.com' });
  assert.deepEqual(tokenFacts(jwt({ iss: 'tenant-7d3c', exp: 'soon' })), {});
  assert.deepEqual(tokenFacts('sk-plain-key'), {});
  assert.deepEqual(tokenFacts('a.%%%.c'), {});
  assert.equal(hostOf('https://user:pw@corp.example:8443/path?q=1'), 'corp.example');
  assert.equal(hostOf('not a url'), undefined);
});

test('key sources name programs and variables, never values or arguments', () => {
  const set = name => name === 'CORP_KEY';
  assert.equal(keySource('!/usr/local/bin/az account get-access-token --tenant t-1', set), 'key from command az');
  assert.equal(keySource('!"C:\\Program Files\\vault.exe" read', set), 'key from command vault.exe');
  assert.equal(keySource('!', set), 'key from command (unnamed)');
  assert.equal(keySource('!TOKEN=prefix/7d3c-tenant az account get-access-token', set), 'key from command (unnamed)');
  assert.equal(keySource('!<secret-file.txt cat', set), 'key from command (unnamed)');
  assert.equal(keySource('!$HOME/bin/get-key', set), 'key from command (unnamed)');
  assert.equal(keySource('$CORP_KEY', set), 'key from environment variable CORP_KEY (set)');
  assert.equal(keySource('Bearer ${OTHER_KEY}', set), 'key from environment variable OTHER_KEY (not set)');
  assert.equal(keySource('sk-$$literal', set), 'literal key');
  assert.equal(keySource(undefined, set), 'no key');
});

test('stored logins and custom providers are described without secrets', async t => {
  const root = await profile(t);
  process.env.CORP_KEY = 'sk-env-value';
  await writeFile(join(root, 'auth.json'), JSON.stringify({
    'openai-codex': { type: 'oauth', access: jwt({ iss: 'https://auth.openai.com/', exp: 1_800_000_000 }), refresh: 'rt-secret', expires: 1_800_000_500_000 },
    deepseek: { type: 'api_key', key: 'sk-deepseek-secret' },
    'bad name/../x': { type: 'weird' },
  }));
  await writeFile(join(root, 'models.json'), JSON.stringify({ providers: { corp: {
    baseUrl: 'https://llm.corp.example/tenant-7d3c/v1?key=sk-url', api: 'openai-completions', apiKey: '$CORP_KEY',
    headers: { 'x-litellm-team': 'team-secret' }, models: [{ id: 'a', headers: { 'Ocp-Apim-Subscription-Key': 'apim-secret' } }, { id: 'b' }],
  }, shell: { apiKey: '!CLIENT_SECRET=s3cret-tenant-7d3c az account get-access-token', models: [] } } }));
  const logins = await describeStoredLogins();
  const providers = await describeCustomProviders();
  assert.deepEqual(logins, [
    { provider: 'openai-codex', kind: 'oauth', expiresAt: 1_800_000_500_000, issuer: 'auth.openai.com', refreshToken: true },
    { provider: 'deepseek', kind: 'api key', key: 'literal key' },
    { provider: '(unnamed provider)', kind: 'other' },
  ]);
  assert.deepEqual(providers, [{
    provider: 'corp', host: 'llm.corp.example', api: 'openai-completions', models: 2,
    headers: ['x-litellm-team', 'Ocp-Apim-Subscription-Key'], key: 'key from environment variable CORP_KEY (set)',
    gateway: { kind: 'azure-apim', reason: 'header Ocp-Apim-Subscription-Key' }, local: false,
  }, {
    provider: 'shell', host: undefined, api: undefined, models: 0, headers: [], key: 'key from command (unnamed)',
    gateway: undefined, local: false,
  }]);
  assert.doesNotMatch(JSON.stringify([logins, providers]), /secret|tenant|sk-|bad name/);
});

test('missing settings are none, broken settings are unreadable', async t => {
  const root = await profile(t);
  assert.equal(await describeStoredLogins(), undefined);
  await writeFile(join(root, 'models.json'), '{ "providers": sk-broken');
  assert.equal(await describeCustomProviders(), 'unreadable');
});

test('a read without a stored login is not connected', async t => {
  await profile(t);
  await assert.rejects(attemptQuotaRead('deepseek', {}), { message: 'not connected' });
});

test('diagnostics record outcomes and cache tiers without changing results', async t => {
  const root = await profile(t);
  const diagnostics = new QuotaDiagnostics(() => 42);
  let answer = snap;
  const shared = createSharedQuotaReader(async () => { if (answer instanceof Error) throw answer; return answer; }, Date.now,
    { observe: diagnostics.observeCache, tmp: join(root, 'missing') });
  const read = diagnostics.track(shared);
  assert.deepEqual(await read('claude-code', {}), snap);
  assert.deepEqual(diagnostics.lastRead('claude-code'), { at: 42, outcome: 'success' });
  assert.equal(diagnostics.cache.tier, 'Pi profile');

  await mkdir(join(root, '.git'));
  answer = new QuotaReadFailure('HTTP 401');
  assert.equal(await read('openai-codex', {}), undefined);
  assert.deepEqual(diagnostics.lastRead('openai-codex'), { at: 42, outcome: 'HTTP 401' });
  assert.equal(diagnostics.cache.tier, 'memory only');
  assert.deepEqual(diagnostics.cache.skipped.map(({ tier }) => tier), ['Pi profile', 'user cache', 'runtime directory', 'temporary directory']);
  assert.equal(diagnostics.cache.skipped[0].reason, 'a parent directory is not private or is in a git repository');
  assert.doesNotMatch(JSON.stringify(diagnostics.cache), /\//);

  const direct = diagnostics.track(async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(direct('deepseek', {}));
  assert.equal(diagnostics.lastRead('deepseek').outcome, 'network failure');
});

test('without SQLite the cache reports memory only and the read still succeeds', async t => {
  await profile(t);
  let facts;
  const read = createSharedQuotaReader(async () => snap, Date.now,
    { sqlite: () => Promise.reject(new Error('/home/alex/secret path')), observe: value => { facts = value; } });
  let outcome;
  assert.deepEqual(await read('claude-code', { report: value => { outcome = value; } }), snap);
  assert.deepEqual(facts, { tier: 'memory only', skipped: [], problem: 'SQLite unavailable', groupWritable: false });
  assert.equal(outcome, 'success');
});

test('a session inside the refresh interval tells a finished empty read from a pending or cancelled one', async t => {
  await profile(t);
  const outcomeFrom = async (reader, signal) => {
    let outcome;
    await reader('openai-codex', { signal, report: value => { outcome = value; } });
    return outcome;
  };
  const failing = createSharedQuotaReader(async () => { throw new QuotaReadFailure('HTTP 500'); });
  assert.equal(await outcomeFrom(failing), 'HTTP 500');
  assert.equal(await outcomeFrom(createSharedQuotaReader(async () => assert.fail('no second live read'))),
    'recent read found no quota');

  let release;
  const slow = createSharedQuotaReader(async () => { await new Promise(resolve => { release = resolve; }); return snap; });
  const pending = slow('claude-code', {});
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  let outcome;
  const waiting = createSharedQuotaReader(async () => assert.fail('no second live read'))('claude-code',
    { signal: AbortSignal.abort(), report: value => { outcome = value; } });
  assert.equal(await waiting, undefined);
  assert.equal(outcome, 'cancelled');
  release();
  assert.deepEqual(await pending, snap);
});
