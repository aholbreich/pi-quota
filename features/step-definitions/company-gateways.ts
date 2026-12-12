import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { GatewayReach } from '../../src/core/gateway.ts';
import type { GatewayCredential, LiteLLMKey } from '../../src/providers/index.ts';
import { Gateways, type GatewayModel } from '../../src/runtime/gateways.ts';

const now = Date.UTC(2026, 11, 12, 9);
const minute = 60_000;
const units = new Map([['minute', minute], ['minutes', minute], ['day', 1440 * minute], ['days', 1440 * minute]]);
const accessKey = 'fixture-gateway-access-key-not-a-real-credential';
const colours = new Map([['success', 32], ['warning', 33], ['error', 31], ['dim', 90]]);
const style = (colour: string, text: string) => `\x1b[${colours.get(colour) ?? 39}m${text}\x1b[39m`;

interface Response { status: number; headers: Record<string, string> }
type Model = GatewayModel & { id: string; baseUrl: string };
/** Shares `routerModel`, `gateways`, `responses` and `lines` with the model footer steps. */
interface GatewayWorld {
  routerModel?: Model;
  gateways?: Gateways;
  reach?: GatewayReach;
  credential?: GatewayCredential;
  keyInfo?: LiteLLMKey;
  responses?: Response[];
  lines?: string[];
  gatewayStatus?: string;
}

function fakeGateways(world: GatewayWorld): Gateways {
  return new Gateways({
    credential: async () => world.credential,
    probe: async () => world.reach ?? 'unknown',
    keyInfo: async (_baseUrl, token) => token === accessKey ? world.keyInfo : undefined,
    now: () => now,
  });
}

function useModel(world: GatewayWorld, model: Model) {
  world.routerModel = model;
  world.gateways = fakeGateways(world);
}

async function askQuotaStatus(world: GatewayWorld, provider: string) {
  const { registerQuota } = await import('../../src/index.ts');
  const handlers = new Map<string, (...args: any[]) => unknown>();
  let tool: ToolDefinition<any, any> | undefined;
  const pi = {
    registerCommand() {},
    registerTool(definition: ToolDefinition<any, any>) { tool = definition; },
    on: (event: string, handler: (...args: any[]) => unknown) => handlers.set(event, handler),
  };
  const ctx = { hasUI: false, model: world.routerModel, modelRegistry: { getAvailable: () => [] } } as unknown as ExtensionToolContext;
  registerQuota(pi as unknown as ExtensionAPI, async () => undefined, new Map(), async () => 'unknown', world.gateways);
  for (const response of world.responses ?? []) handlers.get('after_provider_response')?.(response, ctx);
  assert.ok(tool, 'quota_status was not registered');
  return await tool.execute('gateway-test', { provider }, undefined, undefined, ctx);
}

function signIn(world: GatewayWorld, expiresAt: number, renewable: boolean) {
  world.credential = { token: accessKey, key: { expiresAt, renewable } };
}

Given('the current model uses the custom provider {string} served from {string}', function (
  this: GatewayWorld, provider: string, host: string,
) {
  useModel(this, { provider, id: 'corp-gpt-5', baseUrl: `https://${host}/v1`, headers: {} });
});

Given("the current model uses Pi's built-in provider {string}", function (this: GatewayWorld, provider: string) {
  useModel(this, { provider, id: 'claude-sonnet-5-5', baseUrl: 'https://api.anthropic.com', headers: {} });
});

Given('the provider sends an API Management subscription key', function (this: GatewayWorld) {
  assert.ok(this.routerModel);
  this.routerModel.headers = { 'Ocp-Apim-Subscription-Key': '$CORP_APIM_KEY' };
});

Given('the gateway answers', function (this: GatewayWorld) {
  this.reach = 'reachable';
});

Given('the gateway does not answer', function (this: GatewayWorld) {
  this.reach = 'offline';
});

Given('the developer signed in to {string} through Pi with an access key valid for {int} {word}', function (
  this: GatewayWorld, _provider: string, amount: number, unit: string,
) {
  const length = units.get(unit);
  assert.ok(length, `unknown unit: ${unit}`);
  signIn(this, now + amount * length, false);
});

Given('the developer signed in to {string} through Pi with an access key that expired {int} minutes ago', function (
  this: GatewayWorld, _provider: string, ago: number,
) {
  signIn(this, now - ago * minute, false);
});

Given('the developer signed in to {string} through Pi with a renewable access key that expired {int} minutes ago',
  function (this: GatewayWorld, _provider: string, ago: number) {
    signIn(this, now - ago * minute, true);
  });

Given('the gateway reports that the key spent {int} of {int} USD with the budget resetting in {int} days', function (
  this: GatewayWorld, spend: number, limit: number, days: number,
) {
  this.keyInfo = { budget: { spend, limit, currency: 'USD', resetAt: now + days * 1440 * minute } };
});

Given('the latest model response from {string} came from LiteLLM', function (this: GatewayWorld, _provider: string) {
  (this.responses ??= []).push({ status: 200, headers: { 'X-LiteLLM-Version': '1.81.3', 'x-litellm-key-spend': '31.0' } });
});

Given('the gateway has refused the latest model request from {string}', function (this: GatewayWorld, _provider: string) {
  (this.responses ??= []).push({ status: 403, headers: { 'content-type': 'application/json' } });
});

When('the agent asks for the gateway status of {string}', async function (this: GatewayWorld, provider: string) {
  const result = await askQuotaStatus(this, provider);
  assert.ok(!JSON.stringify(result).includes(accessKey), 'the access key leaked into the quota status');
  const text: string = result.content.flatMap((item: { type: string; text?: string }) => item.text ?? []).join('\n');
  this.gatewayStatus = text.split('\n').find(line => line.startsWith(`${provider} (`)) ?? text;
});

function gatewayEntry(world: GatewayWorld): string | undefined {
  return world.lines?.map(line => stripTerminalSequences(line).trim())
    .find(line => / (?:gateway|Azure APIM|LiteLLM) [●○?]/.test(` ${line}`));
}

Then('the gateway entry shows {string}', function (this: GatewayWorld, expected: string) {
  assert.equal(gatewayEntry(this), expected, `footer:\n${this.lines?.map(stripTerminalSequences).join('\n')}`);
});

Then('{string} is shown in the {string} colour', function (this: GatewayWorld, text: string, colour: string) {
  assert.ok(this.lines?.some(line => line.includes(style(colour, text))), `"${text}" is not ${colour}`);
});

Then('the footer shows no gateway entry', function (this: GatewayWorld) {
  assert.ok(this.lines?.length, 'the footer rendered nothing');
  assert.equal(gatewayEntry(this), undefined);
});

Then('the gateway status reads {string}', function (this: GatewayWorld, expected: string) {
  assert.equal(this.gatewayStatus, expected);
});

Then('the gateway status starts with {string}', function (this: GatewayWorld, expected: string) {
  assert.ok(this.gatewayStatus?.startsWith(expected), this.gatewayStatus);
});

Then('the gateway status includes {string}', function (this: GatewayWorld, expected: string) {
  assert.ok(this.gatewayStatus?.includes(expected), this.gatewayStatus);
});

Then('the gateway status ends with {string}', function (this: GatewayWorld, expected: string) {
  assert.ok(this.gatewayStatus?.endsWith(expected), this.gatewayStatus);
});

Then('the gateway status does not contain the access key', function (this: GatewayWorld) {
  assert.ok(this.gatewayStatus && !this.gatewayStatus.includes(accessKey));
  assert.match(this.gatewayStatus, /key valid for 47m$/);
});
