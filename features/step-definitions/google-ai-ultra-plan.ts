import assert from 'node:assert/strict';
import { After, Given, Then, When } from '@cucumber/cucumber';
import type { Snapshot } from '../../src/core/snapshot.ts';
import { readQuota } from '../../src/providers/index.ts';
import { writeProfileFile, type ProfileWorld } from './support/profile.ts';

const day = 86_400_000;

interface UltraWorld extends ProfileWorld {
  originalFetch?: typeof fetch;
  googleReply?: Record<string, unknown>;
  quotaRequests?: string[];
  ultraSnapshot?: Snapshot | undefined;
}

/** Answers quota requests with the scenario's recorded-style reply; counts them without keeping credentials. */
function replyWithFixture(world: UltraWorld): void {
  world.quotaRequests = [];
  world.originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    world.quotaRequests?.push(String(url));
    return Response.json(world.googleReply ?? {});
  };
}

async function signIn(world: UltraWorld, expiresIn: number): Promise<void> {
  await writeProfileFile(world, 'auth.json', { 'google-ai-ultra': {
    type: 'oauth', access: 'fixture-ultra-access', refresh: 'fixture-ultra-refresh',
    expires: Date.now() + expiresIn, dpopKey: { kty: 'EC', crv: 'P-256', x: 'fixture', y: 'fixture', d: 'fixture' },
  } });
  replyWithFixture(world);
}

After(function (this: UltraWorld) {
  if (this.originalFetch) globalThis.fetch = this.originalFetch;
});

Given('the developer is signed in to Pi with the Google AI Ultra plan', async function (this: UltraWorld) {
  await signIn(this, day);
});
Given('the developer\'s Google AI Ultra plan sign-in in Pi has expired', async function (this: UltraWorld) {
  await signIn(this, -60_000);
});
Given('the developer has only a Gemini API key stored in Pi', async function (this: UltraWorld) {
  await writeProfileFile(this, 'auth.json', { google: { type: 'api_key', key: 'fixture-gemini-key' } });
  replyWithFixture(this);
});
Given('Google reports {float}% of the monthly allowance remaining, resetting in {int} days',
  function (this: UltraWorld, remaining: number, days: number) {
    const resetTime = new Date(Date.now() + days * day + 60_000).toISOString();
    this.googleReply = {
      remainingPercentage: remaining, resetTime,
      modelUsages: [{ modelId: 'gemini-4-neon', usedPercentage: 80 }, { modelId: 'gemini-3.5-flash-lite', usedPercentage: 20 }],
    };
  });
Given('Google reports no monthly allowance', function (this: UltraWorld) {
  this.googleReply = {};
});
When('the Google AI Ultra plan quota is read', async function (this: UltraWorld) {
  this.ultraSnapshot = await readQuota('google-ai-ultra', {});
});
Then('the monthly usage window has {float}% used and resets in {int} days', function (this: UltraWorld, used: number, days: number) {
  const window = this.ultraSnapshot?.windows?.find(entry => entry.label === 'M');
  assert.equal(window?.used, used);
  assert.equal(Math.floor((window.resetAt - Date.now()) / day), days);
});
Then('the Google AI Ultra plan quota is unknown', function (this: UltraWorld) {
  assert.equal(this.ultraSnapshot, undefined);
});
Then('no quota request was made', function (this: UltraWorld) {
  assert.deepEqual(this.quotaRequests, []);
});
