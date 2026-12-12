import assert from 'node:assert/strict';
import { After, Given, Then } from '@cucumber/cucumber';
import { VERSION } from '@earendil-works/pi-coding-agent';
import { detectSubscriptions } from '../../src/providers/index.ts';
import type { DiagnosisWorld } from './support/diagnosis.ts';
import { writeProfileFile, type ProfileWorld } from './support/profile.ts';

const catalog = detectSubscriptions(new Set());
const now = Date.UTC(2026, 0, 1, 12);
const hour = 3_600_000;

interface CustomProvider { baseUrl: string; api: string; models: { id: string }[]; apiKey?: string; headers?: Record<string, string> }

interface World extends ProfileWorld, DiagnosisWorld {
  connected?: Set<string>;
  overview?: string;
  auth?: Record<string, unknown>;
  models?: { providers: Record<string, CustomProvider> };
  /** Values the report must never contain. */
  secrets?: string[];
  env?: Map<string, string | undefined>;
  fetch?: typeof fetch;
}

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256', typ: 'JWT' })}.${part(claims)}.c2lnbmF0dXJlLWZpeHR1cmU`;
}

function secret(world: World, ...values: string[]): void {
  (world.secrets ??= []).push(...values.filter(Boolean));
}

function providerFor(name: string): string {
  const entry = catalog.find(entry => entry.name === name);
  assert.ok(entry, `unknown subscription: ${name}`);
  return entry.provider;
}

async function storeLogin(world: World, provider: string, login: Record<string, unknown>): Promise<void> {
  (world.auth ??= {})[provider] = login;
  await writeProfileFile(world, 'auth.json', world.auth);
}

async function changeProvider(world: World, name: string, change: (provider: CustomProvider) => void): Promise<void> {
  const provider = world.models?.providers[name];
  assert.ok(provider, `no custom provider ${name}`);
  change(provider);
  await writeProfileFile(world, 'models.json', world.models);
}

function reportLines(world: World): string[] {
  assert.ok(world.overview !== undefined, 'no report was shown');
  return world.overview.split('\n');
}

function subscriptionParts(world: World, name: string): string[] {
  const line = reportLines(world).find(line => line.trimStart().startsWith(`${name}: `));
  assert.ok(line, world.overview);
  return line.trimStart().slice(name.length + 2).split('; ');
}

After(function (this: World) {
  if (this.fetch) globalThis.fetch = this.fetch;
  for (const [name, value] of this.env ?? []) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

Given('SQLite is unavailable', function (this: World) {
  this.sqliteUnavailable = true;
});

Given('the developer stored a DeepSeek API key in Pi', async function (this: World) {
  const key = 'sk-deepseek-fixture-4f9a0c';
  secret(this, key);
  await storeLogin(this, 'deepseek', { type: 'api_key', key });
  (this.connected ??= new Set()).add('deepseek');
});

const balance = { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '14.20' }] };
const answers = new Map<string, () => Promise<Response>>([
  ['a refusal', async () => Response.json({ error: { message: 'Authentication Fails (sk-deepseek-fixture-4f9a0c)' } }, { status: 401 })],
  ['a server error', async () => new Response('upstream connect error at 10.2.3.4', { status: 503 })],
  ['no answer in time', async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); }],
  ['no connection', async () => { throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND api.deepseek.com') }); }],
  ['an unknown reply', async () => Response.json({ account: 'alex@corp.example', credits: 'plenty' })],
  ['its balance', async () => Response.json(balance)],
]);

Given('DeepSeek answers the quota read with {string}', function (this: World, answer: string) {
  const respond = answers.get(answer);
  assert.ok(respond, `unknown answer: ${answer}`);
  secret(this, 'alex@corp.example', '10.2.3.4', 'ENOTFOUND');
  // Only a scenario with a recorded answer reads DeepSeek through its real reader; nothing reaches the network.
  (this.live ??= new Set()).add('deepseek');
  this.fetch ??= globalThis.fetch;
  globalThis.fetch = async () => respond();
});

Given('the latest quota read of the {string} failed', function (this: World, name: string) {
  (this.failed ??= new Set()).add(providerFor(name));
});

Given('Pi stores a ChatGPT login that expires in {int} hours and was issued by {string}', async function (
  this: World, hours: number, issuer: string,
) {
  const access = jwt({ iss: issuer, sub: 'auth0|alex', exp: Math.floor((now + hours * hour) / 1000) });
  secret(this, access, 'refresh-fixture-9b1e', 'auth0|alex');
  await storeLogin(this, 'openai-codex', { type: 'oauth', access, refresh: 'refresh-fixture-9b1e', expires: now + hours * hour });
});

Given('Pi stores a company login issued by {string}', async function (this: World, issuer: string) {
  const access = jwt({ iss: issuer, sub: 'alex@corp.example', aud: 'api://corp-llm', exp: Math.floor((now + hour) / 1000) });
  const tenant = new URL(issuer).pathname.split('/').find(part => part.includes('tenant')) ?? '';
  secret(this, access, issuer, tenant, 'alex@corp.example', 'api://corp-llm', 'refresh-corp-31c7');
  await storeLogin(this, 'corp-llm', { type: 'oauth', access, refresh: 'refresh-corp-31c7', expires: now + hour });
});

Given('Pi has a custom provider {string} at {string}', async function (this: World, name: string, baseUrl: string) {
  const url = new URL(baseUrl);
  secret(this, baseUrl, url.pathname === '/' ? '' : url.pathname, url.search);
  (this.models ??= { providers: {} }).providers[name] = { baseUrl, api: 'openai-completions', models: [{ id: 'gpt-4o' }] };
  await writeProfileFile(this, 'models.json', this.models);
});

Given('the {string} provider sends its key in the {string} header', async function (this: World, name: string, header: string) {
  const value = 'apim-subscription-key-fixture-77d2';
  secret(this, value);
  await changeProvider(this, name, provider => { provider.headers = { ...provider.headers, [header]: value }; });
});

Given('the {string} provider gets its key from the command {string}', async function (this: World, name: string, command: string) {
  const args = command.split(' ').slice(1);
  secret(this, args.join(' '), ...args.filter(arg => arg.length >= 8));
  await changeProvider(this, name, provider => { provider.apiKey = `!${command}`; });
});

Given('the {string} provider gets its key from the environment variable {string}', async function (
  this: World, name: string, variable: string,
) {
  await changeProvider(this, name, provider => { provider.apiKey = `$${variable}`; });
});

Given('the environment variable {string} is set', function (this: World, name: string) {
  const env = this.env ??= new Map();
  if (!env.has(name)) env.set(name, process.env[name]);
  process.env[name] = 'sk-corp-environment-fixture-5e21';
  secret(this, process.env[name]);
});

Then('the report shows the Pi version', function (this: World) {
  assert.ok(reportLines(this).some(line => line.startsWith(`Pi ${VERSION},`)), this.overview);
});

Then('the report shows the Node version', function (this: World) {
  assert.ok(reportLines(this).some(line => line.includes(`Node ${process.version},`)), this.overview);
});

Then('the report shows the quota cache {string}', function (this: World, tier: string) {
  assert.ok(reportLines(this).includes(`Quota cache: ${tier}`), this.overview);
});

Then('the report shows the quota cache {string} because {string}', function (this: World, tier: string, reason: string) {
  assert.ok(reportLines(this).includes(`Quota cache: ${tier} (${reason})`), this.overview);
});

Then('the report shows the latest read of the {string} as {string}', function (this: World, name: string, outcome: string) {
  const read = subscriptionParts(this, name).find(part => part.startsWith('latest read'));
  assert.ok(read?.endsWith(`: ${outcome}`), this.overview);
});

Then('the report shows the {string} as {string}', function (this: World, name: string, status: string) {
  assert.equal(subscriptionParts(this, name)[0], status, this.overview);
});

Then('the report shows the quota snapshot of the {string} as {string}', function (this: World, name: string, text: string) {
  assert.ok(subscriptionParts(this, name).includes(`snapshot ${text}`), this.overview);
});

Then('the report describes the stored login of {string} as {string}', function (this: World, provider: string, text: string) {
  assert.ok(reportLines(this).includes(`  ${provider}: ${text}`), this.overview);
});

Then('the report describes the custom provider {string} as {string}', function (this: World, provider: string, text: string) {
  const lines = reportLines(this);
  const start = lines.indexOf('Custom providers:');
  const line = lines.slice(start + 1).find(line => line.startsWith(`  ${provider}: `));
  assert.ok(start >= 0 && line?.includes(text), this.overview);
});

Then('the report contains no stored key, token, header value, command argument, tenant ID or full address', function (
  this: World,
) {
  const report = reportLines(this).join('\n');
  assert.ok(this.secrets?.length, 'the scenario stored no secrets');
  for (const value of this.secrets) assert.ok(!report.includes(value), `the report contains ${value}:\n${report}`);
});
