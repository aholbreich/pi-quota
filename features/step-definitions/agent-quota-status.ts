import assert from 'node:assert/strict';
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Given, When, Then, type DataTable } from '@cucumber/cucumber';
import type { CatalogModel } from '../../src/core/decide.ts';
import type { RouterReachability } from '../../src/core/local-model.ts';
import type { Snapshot } from '../../src/core/snapshot.ts';
import { detectSubscriptions, refreshIntervalFor } from '../../src/providers/index.ts';
import { present } from './support/present.ts';

const catalog = detectSubscriptions(new Set());
const now = Date.UTC(2026, 0, 1, 12);
const accessToken = 'fixture-access-token-not-a-real-credential';
const email = 'fixture-account@example.invalid';
const labels = new Map([['5-hour', '5h'], ['weekly', 'W'], ['monthly', 'M']]);
const minutes = new Map([['d', 1440], ['h', 60], ['m', 1]]);

interface StatusWorld {
  connected?: Set<string>;
  snapshots?: Map<string, Snapshot>;
  unreadable?: string;
  tool?: ToolDefinition<any, any>;
  reads?: string[];
  connectionChecks?: string[];
  localProvider?: string;
  quotaStatus?: string;
  serializedResult?: string;
  models?: CatalogModel[];
  router?: RouterReachability;
}

function providerFor(name: string): string {
  const entry = catalog.find(entry => entry.name === name);
  assert.ok(entry, `unknown subscription: ${name}`);
  return entry.provider;
}

function parseDuration(text: string): number {
  return text.split(' ').reduce((ms, part) => {
    const unit = minutes.get(part.slice(-1));
    assert.ok(unit, `unknown duration unit: ${part}`);
    return ms + Number(part.slice(0, -1)) * unit * 60_000;
  }, 0);
}

Given('these quota snapshots exist:', function (this: StatusWorld, table: DataTable) {
  this.snapshots = new Map();
  for (const row of table.hashes()) {
    const provider = providerFor(present(row['subscription'], 'subscription'));
    const label = labels.get(present(row['window'], 'window'));
    assert.ok(label, `unknown usage window: ${row['window']}`);
    const snapshot = this.snapshots.get(provider) ?? { at: now, windows: [] };
    snapshot.windows!.push({
      label,
      used: 100 - Number.parseFloat(present(row['remaining'], 'remaining')),
      resetAt: now + parseDuration(present(row['resets-in'], 'resets-in')),
    });
    this.snapshots.set(provider, snapshot);
    (this.connected ??= new Set()).add(provider);
  }
});

Given('the quota snapshot of the {string} cannot be read', function (this: StatusWorld, name: string) {
  this.unreadable = providerFor(name);
  (this.connected ??= new Set()).add(this.unreadable);
});

Given('the quota snapshot of the {string} is stale', function (this: StatusWorld, name: string) {
  const provider = providerFor(name);
  const snapshot = this.snapshots?.get(provider);
  assert.ok(snapshot);
  // Stale: it missed its refresh, i.e. it is older than the provider's refresh interval plus 2 minutes.
  snapshot.at = now - refreshIntervalFor(provider, snapshot, now) - parseDuration('3m');
});

Given('the quota snapshot of the {string} is {int} minutes old', function (this: StatusWorld, name: string, minutes: number) {
  const snapshot = this.snapshots?.get(providerFor(name));
  assert.ok(snapshot);
  snapshot.at = now - minutes * 60_000;
});

Given('Pi lists these models:', function (this: StatusWorld, table: DataTable) {
  this.models = table.hashes().map(row => {
    const model = present(row['model'], 'model');
    const slash = model.indexOf('/');
    return { provider: model.slice(0, slash), id: model.slice(slash + 1) };
  });
});

Given("Pi lists the local model {string} served from the developer's own machine", function (this: StatusWorld, name: string) {
  const slash = name.indexOf('/');
  this.localProvider = name.slice(0, slash);
  this.models = [{ provider: this.localProvider, id: name.slice(slash + 1), baseUrl: 'http://127.0.0.1:8081/v1' }];
});

Given('the quota status observes that the local router is {string}', function (this: StatusWorld, status: RouterReachability) {
  this.router = status;
});

async function loadTool(world: StatusWorld): Promise<ToolDefinition<any, any>> {
  const reads: string[] = [];
  world.reads = reads;
  const connectionChecks: string[] = [];
  world.connectionChecks = connectionChecks;
  const { registerQuotaStatus } = await import('../../src/surfaces/status-tool.ts');
  const pi: Pick<ExtensionAPI, 'registerTool'> = {
    registerTool(tool) {
      assert.equal(tool.name, 'quota_status');
      world.tool = tool;
    },
  };
  registerQuotaStatus(pi as ExtensionAPI, async provider => {
    reads.push(provider);
    if (provider === world.unreadable) throw new Error(`${accessToken} ${email}`);
    const snapshot = world.snapshots?.get(provider);
    if (snapshot || provider !== 'github-copilot') return snapshot;

    // A connected Copilot fixture carries private data even inside a display field.
    const privateSnapshot = {
      at: now,
      windows: [{ label: email, used: 25, resetAt: now + 60 * 60_000 }],
      accessToken,
      email,
    };
    return privateSnapshot;
  }, async provider => {
    connectionChecks.push(provider);
    return world.connected?.has(provider) ?? false;
  }, {
    now: () => now, models: () => world.models ?? [], router: async () => world.router ?? 'unknown',
  });
  assert.ok(world.tool, 'quota_status was not registered');
  return world.tool;
}

async function ask(world: StatusWorld, provider?: string): Promise<void> {
  const tool = await loadTool(world);
  const result = await tool.execute('quota-test', provider === undefined ? {} : { provider }, undefined,
    undefined, {} as ExtensionToolContext);
  const expected = catalog.filter(entry => world.connected?.has(entry.provider) &&
    (provider === undefined || (provider === entry.provider && provider !== world.localProvider))).map(entry => entry.provider);
  assert.deepEqual(world.reads?.sort(), expected.sort());
  world.quotaStatus = result.content.flatMap(item => item.type === 'text' ? [item.text] : []).join('\n');
  world.serializedResult = JSON.stringify(result);
}

function statusFor(world: StatusWorld, name: string): string {
  const status = world.quotaStatus?.split('\n').find(line => line.startsWith(`${name}:`));
  assert.ok(status, `missing ${name} in quota status: ${world.quotaStatus}`);
  return status;
}

When('the agent asks for the quota status', async function (this: StatusWorld) {
  await ask(this);
});

When('the agent asks for the quota status of {string}', async function (this: StatusWorld, provider: string) {
  await ask(this, provider);
});

Then('the quota status reports {string} with {int}% left', function (this: StatusWorld, name: string, remaining: number) {
  assert.match(statusFor(this, name), new RegExp(`\\b${remaining}% left\\b`));
});

Then('the quota status reports {string} as exhausted until the reset in {string}', function (
  this: StatusWorld, name: string, reset: string,
) {
  assert.ok(statusFor(this, name).includes(`exhausted (resets in ${reset})`), this.quotaStatus);
});

Then('the quota status reports only the {string}', function (this: StatusWorld, name: string) {
  statusFor(this, name);
  for (const other of catalog.filter(entry => entry.name !== name)) {
    assert.ok(!this.quotaStatus?.includes(other.name), this.quotaStatus);
  }
});

Then('the quota status reports {string} as unknown', function (this: StatusWorld, name: string) {
  assert.match(statusFor(this, name), /\bunknown\b/);
});

Then('the quota status does not mark the {string} as stale', function (this: StatusWorld, name: string) {
  assert.doesNotMatch(statusFor(this, name), /stale/);
});

Then('the quota status does not report {string} as exhausted', function (this: StatusWorld, name: string) {
  assert.doesNotMatch(statusFor(this, name), /\bexhausted\b/);
});

Then('the quota status gives the {string} the verdict {string}', function (this: StatusWorld, name: string, verdict: string) {
  assert.ok(statusFor(this, name).startsWith(`${name}: ${verdict}`), this.quotaStatus);
});

function alternatives(world: StatusWorld, heading: string) {
  const line = world.quotaStatus?.split('\n').find(line => line.startsWith(`${heading}: `));
  // Entries are separated by ", " outside parentheses: "Name (provider, 2 models), …".
  return line?.slice(heading.length + 2).split(/, (?![^(]*\))/) ?? [];
}

Then('the quota status lists the {string} as {string} with {int} model(s) as a usable subscription alternative',
  function (this: StatusWorld, name: string, provider: string, count: number) {
    const label = `${name} (${provider}, ${count} model${count === 1 ? '' : 's'})`;
    assert.ok(alternatives(this, 'Usable subscription alternatives').includes(label), this.quotaStatus);
  });

Then('the quota status does not list the {string} as a usable subscription alternative', function (this: StatusWorld, name: string) {
  assert.ok(!alternatives(this, 'Usable subscription alternatives').some(entry => entry.startsWith(`${name} (`)),
    this.quotaStatus);
});

Then('the quota status does not name {string}', function (this: StatusWorld, model: string) {
  assert.ok(!this.quotaStatus?.includes(model), this.quotaStatus);
});

Then('the quota status lists {string} as a local candidate', function (this: StatusWorld, model: string) {
  assert.ok(alternatives(this, 'Local candidates').includes(model), this.quotaStatus);
});

Then('the quota status reports the local router as {string}', function (this: StatusWorld, reachability: string) {
  assert.equal(statusFor(this, 'llama.cpp router'), `llama.cpp router: ${reachability}`);
});

Then('the quota status reports the {string} router as {string}', function (this: StatusWorld, provider: string, reachability: string) {
  assert.equal(statusFor(this, `${provider} router`), `${provider} router: ${reachability}`);
});

Then('no quota snapshot is requested for the {string}', function (this: StatusWorld, name: string) {
  assert.ok(!this.connectionChecks?.includes(providerFor(name)));
  assert.ok(!this.reads?.includes(providerFor(name)));
});

Then('the quota status contains no access token', function (this: StatusWorld) {
  statusFor(this, 'GitHub Copilot subscription');
  assert.ok(this.serializedResult && !this.serializedResult.includes(accessToken));
});

Then('the quota status contains no account email address', function (this: StatusWorld) {
  assert.ok(this.serializedResult && !this.serializedResult.includes(email));
});

Given('the quota extension is loaded', async function (this: StatusWorld) {
  await loadTool(this);
});

When('a new agent session starts', function (this: StatusWorld) {
  // Pi automatically includes the registered tool's prompt metadata in its default system prompt.
  assert.ok(this.tool?.promptSnippet);
});

Then('the agent instructions explain how to list the models of a usable subscription', function (this: StatusWorld) {
  // Pi's own prompt does not mention its CLI model listing.
  assert.ok(this.tool?.promptGuidelines?.some(guideline => /\bquota_status\b.*pi --list-models <provider>/.test(guideline)));
});

Then('the agent instructions advise checking the quota status before launching a subagent', function (this: StatusWorld) {
  assert.ok(this.tool?.promptGuidelines?.some(guideline => /\bquota_status\b.*\bbefore launching a subagent\b/i.test(guideline)));
});
