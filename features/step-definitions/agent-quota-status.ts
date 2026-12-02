import assert from 'node:assert/strict';
import { mock } from 'node:test';
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Given, When, Then, type DataTable } from '@cucumber/cucumber';
import type { Snapshot } from '../../extensions/quota/footer.ts';
import { detectSubscriptions } from '../../extensions/quota/subscriptions.ts';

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
  quotaStatus?: string;
  serializedResult?: string;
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
    const provider = providerFor(row.subscription);
    const label = labels.get(row.window);
    assert.ok(label, `unknown usage window: ${row.window}`);
    const snapshot = this.snapshots.get(provider) ?? { at: now, windows: [] };
    snapshot.windows!.push({
      label,
      used: 100 - Number.parseFloat(row.remaining),
      resetAt: now + parseDuration(row['resets-in']),
    });
    this.snapshots.set(provider, snapshot);
    (this.connected ??= new Set()).add(provider);
  }
});

Given('the quota snapshot of the {string} cannot be read', function (this: StatusWorld, name: string) {
  this.unreadable = providerFor(name);
  (this.connected ??= new Set()).add(this.unreadable);
});

async function loadTool(world: StatusWorld): Promise<ToolDefinition<any, any>> {
  const reads: string[] = [];
  world.reads = reads;
  const { registerQuotaStatus } = await import('../../extensions/quota/status-tool.ts');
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
  }, async provider => world.connected?.has(provider) ?? false);
  assert.ok(world.tool, 'quota_status was not registered');
  return world.tool;
}

async function ask(world: StatusWorld, provider?: string): Promise<void> {
  const tool = await loadTool(world);
  const clock = mock.method(Date, 'now', () => now);
  try {
    const result = await tool.execute('quota-test', provider === undefined ? {} : { provider }, undefined,
      undefined, {} as ExtensionToolContext);
    const expected = catalog.filter(entry => world.connected?.has(entry.provider) &&
      (provider === undefined || provider === entry.provider)).map(entry => entry.provider);
    assert.deepEqual(world.reads?.sort(), expected.sort());
    world.quotaStatus = result.content.flatMap(item => item.type === 'text' ? [item.text] : []).join('\n');
    world.serializedResult = JSON.stringify(result);
  } finally {
    clock.mock.restore();
  }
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

Then('the quota status does not report {string} as exhausted', function (this: StatusWorld, name: string) {
  assert.doesNotMatch(statusFor(this, name), /\bexhausted\b/);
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

Then('the agent instructions advise checking the quota status before launching a subagent', function (this: StatusWorld) {
  assert.ok(this.tool?.promptGuidelines?.some(guideline => /\bquota_status\b.*\bbefore launching a subagent\b/i.test(guideline)));
});
