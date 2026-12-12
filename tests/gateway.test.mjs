import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  describeGateway, gatewayFromConfig, gatewayFromResponse, keyText, requestProblem, tokenExpiry,
} from '../src/core/gateway.ts';
import { findGatewayCredential, readLiteLLMKey } from '../src/providers/index.ts';
import { resolveConfigText } from '../src/providers/shared/credentials.ts';
import { Gateways, isGatewayModel } from '../src/runtime/gateways.ts';

const now = Date.UTC(2026, 11, 12, 9);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
/** An unsigned JWT-shaped fixture: claims only, no real key. */
const jwt = claims => `${encode({ alg: 'none' })}.${encode(claims)}.fixture-signature`;

test('Azure API Management is recognised from its host or its subscription key header', () => {
  assert.equal(gatewayFromConfig('https://corp-llm.azure-api.net/openai/v1', []), 'azure-apim');
  assert.equal(gatewayFromConfig('https://llm.corp.example/v1', ['Ocp-Apim-Subscription-Key']), 'azure-apim');
  assert.equal(gatewayFromConfig('https://llm.corp.example/v1', ['x-team']), undefined);
  assert.equal(gatewayFromConfig('https://azure-api.net.evil.example/v1', []), undefined);
  assert.equal(gatewayFromConfig('not a url', []), undefined);
});

test('LiteLLM is recognised from its version header in any case', () => {
  assert.equal(gatewayFromResponse(['content-type', 'X-LiteLLM-Version']), 'litellm');
  assert.equal(gatewayFromResponse(['apim-request-id']), undefined);
});

test('a refused request is access refused, never a used-up quota', () => {
  assert.equal(requestProblem(403), 'access refused');
  assert.equal(requestProblem(401), 'access refused');
  assert.equal(requestProblem(429), 'rate limited');
  assert.equal(requestProblem(502), 'gateway error');
  assert.equal(requestProblem(200), undefined);
  assert.equal(requestProblem(422), undefined);
});

test('the expiry is read from a JWT access key and anything else has none', () => {
  assert.equal(tokenExpiry(jwt({ exp: 1_797_000_000, iss: 'https://login.microsoftonline.com/tenant/v2.0' })), 1_797_000_000_000);
  assert.equal(tokenExpiry(jwt({ iss: 'no expiry' })), undefined);
  assert.equal(tokenExpiry(jwt({ exp: 'soon' })), undefined);
  assert.equal(tokenExpiry('sk-litellm-plain-key'), undefined);
  assert.equal(tokenExpiry('a.b.c.d'), undefined);
  assert.equal(tokenExpiry('a.%%%.c'), undefined);
});

test('the key validity reads as remaining time, renewal or expiry', () => {
  assert.equal(keyText({ expiresAt: now + 47 * 60_000, renewable: true }, now), 'key valid 47m');
  assert.equal(keyText({ expiresAt: now + 47 * 60_000, renewable: true }, now, true), 'key valid for 47m');
  assert.equal(keyText({ expiresAt: now - 1, renewable: true }, now), 'key renews on use');
  assert.equal(keyText({ expiresAt: now - 1, renewable: false }, now), 'key expired');
  assert.equal(keyText(undefined, now), undefined);
});

test('the quota status line for a gateway not checked yet says so', () => {
  assert.equal(describeGateway({ provider: 'corp-llm', reach: 'unknown' }, now), 'corp-llm (gateway): not checked yet');
});

test('only custom providers served from elsewhere are company gateways', () => {
  assert.ok(isGatewayModel({ provider: 'corp-llm', baseUrl: 'https://llm.corp.example/v1' }));
  assert.ok(!isGatewayModel({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com' }));
  assert.ok(!isGatewayModel({ provider: 'openai-codex', baseUrl: 'https://chatgpt.com/backend-api' }));
  assert.ok(!isGatewayModel({ provider: 'local-qwen4', baseUrl: 'http://127.0.0.1:8081/v1' }));
  assert.ok(!isGatewayModel({ provider: 'corp-llm' }));
});

test('the gateway is checked once per refresh interval unless a response reveals its type', async () => {
  let checks = 0;
  let clock = now;
  const gateways = new Gateways({
    credential: async () => undefined, probe: async () => { checks++; return 'reachable'; },
    keyInfo: async () => undefined, now: () => clock,
  });
  const model = { provider: 'corp-llm', baseUrl: 'https://llm.corp.example/v1', headers: {} };
  await gateways.refresh(model);
  await gateways.refresh(model);
  assert.equal(checks, 1);
  assert.equal(gateways.observe(model, 200, { 'x-litellm-version': '1.81.3' }), true);
  await gateways.refresh(model);
  assert.equal(checks, 2);
  assert.equal(gateways.view('corp-llm')?.kind, 'litellm');
  clock += 5 * 60_000;
  await gateways.refresh(model);
  assert.equal(checks, 3);
  assert.equal(gateways.observe({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com' }, 200, {}), false);
});

test('an unreadable credential hides the key validity but not whether the gateway answers', async () => {
  const gateways = new Gateways({
    credential: async () => { throw new Error('unreadable auth file'); }, probe: async () => 'reachable',
    keyInfo: async () => undefined, now: () => now,
  });
  const view = await gateways.refresh({ provider: 'corp-llm', baseUrl: 'https://llm.corp.example/v1' });
  assert.equal(view?.reach, 'reachable');
  assert.equal(view?.key, undefined);
});

test('a failing probe leaves the gateway unknown, not offline', async () => {
  const gateways = new Gateways({
    credential: async () => undefined, probe: async () => { throw new Error('probe crashed'); },
    keyInfo: async () => undefined, now: () => now,
  });
  const view = await gateways.refresh({ provider: 'corp-llm', baseUrl: 'https://llm.corp.example/v1' });
  assert.equal(view?.reach, 'unknown');
});

async function withAgentDir(files, run) {
  const previous = process.env.PI_CODING_AGENT_DIR;
  const dir = await mkdtemp(join(tmpdir(), 'pi-quota-gateway-'));
  process.env.PI_CODING_AGENT_DIR = dir;
  try {
    for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), JSON.stringify(content));
    await run();
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
}

test("the key validity comes from Pi's sign-in for the provider", () => withAgentDir({
  'auth.json': { 'corp-llm': { type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', expires: now } },
}, async () => {
  const credential = await findGatewayCredential('corp-llm');
  assert.deepEqual(credential?.key, { expiresAt: now, renewable: true });
}));

test('a JWT key in models.json gives its expiry and a command key is never run', () => withAgentDir({
  'models.json': { providers: {
    'corp-llm': { apiKey: jwt({ exp: 1_797_000_000 }) },
    'az-llm': { apiKey: '!az account get-access-token --query accessToken -o tsv' },
  } },
}, async () => {
  assert.deepEqual((await findGatewayCredential('corp-llm'))?.key, { expiresAt: 1_797_000_000_000, renewable: false });
  assert.equal(await findGatewayCredential('az-llm'), undefined);
  assert.equal(await findGatewayCredential('unknown-llm'), undefined);
}));

test('a key from an environment variable is read, a missing variable is no key', () => withAgentDir({
  'models.json': { providers: { 'team-llm': { apiKey: '$PI_QUOTA_TEST_TEAM_KEY' } } },
}, async () => {
  assert.equal(await findGatewayCredential('team-llm'), undefined);
  process.env.PI_QUOTA_TEST_TEAM_KEY = 'sk-fixture-team-key';
  try { assert.equal((await findGatewayCredential('team-llm'))?.token, 'sk-fixture-team-key'); }
  finally { delete process.env.PI_QUOTA_TEST_TEAM_KEY; }
}));

test("LiteLLM's key info gives the budget and expiry, asked only on the gateway's own host", async t => {
  const calls = [];
  // Recorded shape of GET /key/info for a virtual key; identifiers and secrets replaced.
  const reply = { key: 'hashed-fixture', info: {
    key_alias: 'fixture-alias', spend: 31.25, max_budget: 50, budget_duration: '30d',
    budget_reset_at: '2026-12-21T09:00:00', expires: '2026-12-24T09:00:00Z', models: [],
  } };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.authorization });
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const info = await readLiteLLMKey('https://llm.corp.example/v1/', 'sk-fixture');
  assert.deepEqual(info, {
    budget: { spend: 31.25, limit: 50, currency: 'USD', resetAt: Date.UTC(2026, 11, 21, 9) },
    expiresAt: Date.UTC(2026, 11, 24, 9),
  });
  assert.deepEqual(calls, [{ url: 'https://llm.corp.example/key/info', auth: 'Bearer sk-fixture' }]);
  assert.equal(await readLiteLLMKey('http://llm.corp.example/v1', 'sk-fixture'), undefined);
  assert.equal(calls.length, 1, 'a key is never sent over plain HTTP to another machine');
});

test('a cancelled caller stops waiting without recording the gateway as offline', async () => {
  let answer;
  const gateways = new Gateways({
    credential: async () => undefined, probe: () => new Promise(resolve => { answer = resolve; }),
    keyInfo: async () => undefined, now: () => now,
  });
  const model = { provider: 'corp-llm', baseUrl: 'https://llm.corp.example/v1' };
  const controller = new AbortController();
  const waiting = gateways.refresh(model, controller.signal);
  controller.abort();
  assert.equal((await waiting)?.reach, 'unknown');
  answer('reachable');
  assert.equal((await gateways.refresh(model))?.reach, 'reachable');
});

test("keys in Pi's settings resolve like Pi resolves them, without running commands", () => {
  process.env.PI_QUOTA_TEST_PART = 'abc';
  try {
    assert.equal(resolveConfigText('sk-$PI_QUOTA_TEST_PART-${PI_QUOTA_TEST_PART}'), 'sk-abc-abc');
    assert.equal(resolveConfigText('$$literal$!bang'), '$literal!bang');
    assert.equal(resolveConfigText('${not a name}'), '${not a name}');
    assert.equal(resolveConfigText('cost $5'), 'cost $5');
    assert.equal(resolveConfigText('$PI_QUOTA_TEST_MISSING'), undefined);
    assert.equal(resolveConfigText('!az account get-access-token'), undefined);
  } finally { delete process.env.PI_QUOTA_TEST_PART; }
});
