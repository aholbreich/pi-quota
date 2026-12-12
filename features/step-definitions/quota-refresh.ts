import assert from 'node:assert/strict';
import { Given, When, Then } from '@cucumber/cucumber';
import { QuotaReadFailure } from '../../src/core/diagnosis.ts';
import { decide, type Verdict } from '../../src/core/decide.ts';
import type { Snapshot } from '../../src/core/snapshot.ts';
import { detectSubscriptions, providerById, quotaCatalog } from '../../src/providers/index.ts';
import { createSharedQuotaReader } from '../../src/runtime/disk-cache.ts';
import { quotaService, type QuotaService } from '../../src/runtime/quota-service.ts';
import { piProfile, type ProfileWorld } from './support/profile.ts';

const catalog = detectSubscriptions(new Set());
const now = Date.UTC(2026, 0, 1, 12);
const minute = 60_000;
const labels = new Map([['5-hour', '5h'], ['weekly', 'W'], ['monthly', 'M']]);

interface RefreshWorld extends ProfileWorld {
  clock?: number;
  reads?: number;
  used?: Map<string, number>;
  session?: QuotaService;
  rateLimit?: { provider: string; ago: number; retryAfter?: number; done?: boolean };
  verdict?: Verdict;
}

function providerFor(name: string): string {
  const entry = catalog.find(entry => entry.name === name);
  assert.ok(entry, `unknown subscription: ${name}`);
  return entry.provider;
}

/** Recorded-style readings reduced to their usage windows or balance; no account data. */
function fixture(world: RefreshWorld, provider: string, at: number): Snapshot {
  const known = providerById(provider);
  assert.ok(known, provider);
  if (known.kind === 'account balance') return { at, balance: { amount: 14.2, currency: 'USD' } };
  return { at, windows: known.windowLabels.map(label => ({ label, used: world.used?.get(label) ?? 20, resetAt: at + 72 * 60 * minute })) };
}

/** One Pi session: its own in-memory snapshots, sharing the Pi profile's quota cache with other sessions. */
async function newSession(world: RefreshWorld): Promise<QuotaService> {
  await piProfile(world);
  const read = async (provider: string) => {
    world.reads = (world.reads ?? 0) + 1;
    const limit = world.rateLimit;
    if (limit && !limit.done) throw new QuotaReadFailure('HTTP 429', limit.retryAfter);
    return fixture(world, provider, world.clock ?? now);
  };
  return quotaService(createSharedQuotaReader(read, () => world.clock ?? now), new Map(), { now: () => world.clock ?? now });
}

async function lookUp(world: RefreshWorld, provider: string, session?: QuotaService): Promise<void> {
  const limit = world.rateLimit;
  if (limit && !limit.done) {
    world.session ??= await newSession(world);
    world.clock = now - limit.ago;
    await world.session.get(limit.provider, {});
    limit.done = true;
    world.clock = now;
    world.reads = 0;
  }
  await (session ?? (world.session ??= await newSession(world))).get(provider, {});
}

Given('the latest quota snapshot of the {string} was read {int} minute(s) ago', async function (
  this: RefreshWorld, name: string, minutes: number,
) {
  this.clock = now - minutes * minute;
  await lookUp(this, providerFor(name));
  this.clock = now;
  this.reads = 0;
});

Given('the {string} has {int}% used allowance in its {word} usage window', function (
  this: RefreshWorld, _name: string, used: number, window: string,
) {
  const label = labels.get(window);
  assert.ok(label, `unknown usage window: ${window}`);
  (this.used ??= new Map()).set(label, used);
});

Given('the provider of the {string} rate-limited the quota read {int} minute(s) ago', function (
  this: RefreshWorld, name: string, minutes: number,
) {
  this.rateLimit = { provider: providerFor(name), ago: minutes * minute };
});

Given('the provider asked to wait {int} minutes before the next quota read', function (this: RefreshWorld, minutes: number) {
  assert.ok(this.rateLimit, 'no rate-limited read');
  this.rateLimit.retryAfter = minutes * minute;
});

When('Pi looks up the quota of the {string}', async function (this: RefreshWorld, name: string) {
  await lookUp(this, providerFor(name));
});

When('another Pi session looks up the quota of the {string}', async function (this: RefreshWorld, name: string) {
  const provider = providerFor(name);
  await lookUp(this, provider, await newSession(this));
});

When('the quota verdict of the {string} is decided', async function (this: RefreshWorld, name: string) {
  const provider = providerFor(name);
  await lookUp(this, provider);
  this.verdict = decide(provider, this.session?.peek(provider), now, quotaCatalog);
});

Then('the quota of the {string} is reused', function (this: RefreshWorld, _name: string) {
  assert.equal(this.reads, 0);
});

Then('the quota of the {string} is not read', function (this: RefreshWorld, _name: string) {
  assert.equal(this.reads, 0);
});

Then('the quota of the {string} is read again', function (this: RefreshWorld, _name: string) {
  assert.equal(this.reads, 1);
});

Then('the {string} has the verdict {string}', function (this: RefreshWorld, _name: string, status: string) {
  assert.equal(this.verdict?.status, status);
});
