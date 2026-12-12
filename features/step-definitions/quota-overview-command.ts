import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import { createSharedQuotaReader } from '../../src/runtime/disk-cache.ts';
import { QuotaDiagnostics } from '../../src/runtime/diagnostics.ts';
import { renderDiagnosis } from '../../src/surfaces/diagnose.ts';
import type { ExtensionAPI, ExtensionCommandContext, RegisteredCommand } from '@earendil-works/pi-coding-agent';
import { After, Given, When, Then, type DataTable } from '@cucumber/cucumber';
import type { Snapshot } from '../../src/core/snapshot.ts';
import { detectSubscriptions } from '../../src/providers/index.ts';
import { diagnosisSources, diagnosisWorld, liveRead, type DiagnosisWorld } from './support/diagnosis.ts';
import { present } from './support/present.ts';
import { piProfile, removePiProfile, type ProfileWorld } from './support/profile.ts';

const catalog = detectSubscriptions(new Set());
const now = Date.UTC(2026, 0, 1, 12);
const minute = 60_000;
const units = new Map([['second', 1000], ['seconds', 1000], ['minute', minute], ['minutes', minute]]);

// Recorded-style readings, reduced to the parsed usage windows; no credentials or account data.
const fixtures = new Map<string, Snapshot['windows']>([
  ['claude-code', [
    { label: '5h', used: 60, resetAt: now + 190 * minute },
    { label: 'W', used: 18, resetAt: now + (4 * 24 + 3) * 60 * minute },
  ]],
  ['openai-codex', [
    { label: '5h', used: 43, resetAt: now + 247 * minute },
    { label: 'W', used: 26, resetAt: now + (6 * 24 + 10) * 60 * minute },
  ]],
  ['github-copilot', [{ label: 'M', used: 75, resetAt: now + (6 * 24 + 4) * 60 * minute }]],
]);
const expectedWindows = new Map([
  ['Claude subscription', ['5-hour: 40% left, resets in 3h 10m', 'weekly: 82% left, resets in 4d 3h']],
  ['ChatGPT Codex subscription', ['5-hour: 57% left, resets in 4h 7m', 'weekly: 74% left, resets in 6d 10h']],
  ['GitHub Copilot subscription', ['monthly: 25% left, resets in 6d 4h']],
]);

interface OverviewWorld extends ProfileWorld, DiagnosisWorld {
  connected?: Set<string>;
  snapshots?: Map<string, Snapshot>;
  latestAge?: Map<string, number>;
  interval?: number;
  reads?: string[];
  overview?: string;
  warning?: string;
}

Given("the developer's group can write to the Pi profile", async function (this: OverviewWorld) {
  await chmod(await piProfile(this), 0o775);
});

After(async function (this: OverviewWorld) {
  await removePiProfile(this);
});

Then('the developer sees a warning about group write access', function (this: OverviewWorld) {
  assert.match(this.warning ?? '', /group-writable/);
});

function providerFor(name: string): string {
  const entry = catalog.find(entry => entry.name === name);
  assert.ok(entry, `unknown subscription: ${name}`);
  return entry.provider;
}

function fixture(provider: string, at: number): Snapshot | undefined {
  const windows = fixtures.get(provider);
  return windows ? { at, windows: windows.map(window => ({ ...window })) } : undefined;
}

function overviewLines(world: OverviewWorld): string[] {
  assert.ok(world.overview !== undefined, 'the overview was not shown');
  return world.overview.split('\n');
}

Given('the developer is signed in to these providers:', function (this: OverviewWorld, table: DataTable) {
  for (const row of table.hashes()) (this.connected ??= new Set()).add(present(row['provider'], 'provider'));
});

Given('the {string} is {float} {word}', function (this: OverviewWorld, name: string, amount: number, currency: string) {
  const provider = providerFor(name);
  (this.snapshots ??= new Map()).set(provider, { at: now, balance: { amount, currency } });
  (this.connected ??= new Set()).add(provider);
});

Given('the latest quota snapshot of the {string} is {int} {word} old', function (
  this: OverviewWorld, name: string, count: number, unit: string,
) {
  const ms = units.get(unit);
  assert.ok(ms, `unknown time unit: ${unit}`);
  const provider = providerFor(name);
  (this.latestAge ??= new Map()).set(provider, count * ms);
  (this.connected ??= new Set()).add(provider);
});

Given('the refresh interval is {int} minutes', function (this: OverviewWorld, minutes: number) {
  this.interval = minutes * minute;
});

When('the developer runs the {string} command', async function (this: OverviewWorld, text: string) {
  const [, name, args = ''] = text.match(/^\/(\S+)(?: (.*))?$/) ?? [];
  const { quotaService } = await import('../../src/runtime/quota-service.ts');
  const { registerQuotaCommand } = await import('../../src/surfaces/overview.ts');

  const cache = new Map();
  for (const [provider, age] of this.latestAge ?? []) {
    cache.set(provider, { attempted: now - age, snapshot: fixture(provider, now - age) });
  }
  const reads: string[] = this.reads = [];
  const read = liveRead(this, async (provider: string) => {
    reads.push(provider);
    if (this.failed?.has(provider)) throw new Error('quota endpoint unavailable');
    return this.snapshots?.get(provider) ?? fixture(provider, now);
  });
  if (args === 'diagnose') await piProfile(this);
  const diagnostics = new QuotaDiagnostics(() => now);
  const reader = this.profile ? createSharedQuotaReader(read, () => now, {
    warn: msg => { this.warning = msg; }, observe: diagnostics.observeCache, ...diagnosisWorld(this),
  }) : read;
  const quota = quotaService(diagnostics.track(reader), cache, { interval: this.interval, now: () => now });
  const connected = async (provider: string) => this.connected?.has(provider) ?? false;

  const commands = new Map<string, Omit<RegisteredCommand, 'name' | 'sourceInfo'>>();
  const pi: Pick<ExtensionAPI, 'registerCommand'> = { registerCommand: (command, options) => commands.set(command, options) };
  registerQuotaCommand(pi as ExtensionAPI, quota, connected, () => now,
    ctx => renderDiagnosis(diagnosisSources(this, { quota, connected, diagnostics, now }), ctx));
  const command = commands.get(present(name, 'command name'));
  assert.ok(command, `command not registered: ${text}`);
  const ctx = { hasUI: true, ui: { notify: (message: string) => { this.overview = message; } } };
  await command.handler(args, ctx as unknown as ExtensionCommandContext);
});

Then('the overview shows a section for each of these subscriptions:', function (this: OverviewWorld, table: DataTable) {
  const lines = overviewLines(this);
  for (const { name } of table.hashes()) {
    assert.ok(lines.some(line => line === name || line.startsWith(`${name}  (`)), this.overview);
  }
});

Then('every usage window shows its remaining allowance and reset time', function (this: OverviewWorld) {
  const lines = overviewLines(this);
  let sections = 0;
  for (const [name, windows] of expectedWindows) {
    const heading = lines.findIndex(line => line === name || line.startsWith(`${name}  (`));
    if (heading === -1) continue;
    sections++;
    const end = lines.findIndex((line, i) => i > heading && !line.startsWith('  '));
    const shown = lines.slice(heading + 1, end === -1 ? undefined : end).map(line => line.trim());
    assert.deepEqual(shown, windows, this.overview);
  }
  assert.ok(sections > 0, this.overview);
});

Then('the overview shows {string}', function (this: OverviewWorld, text: string) {
  assert.ok(overviewLines(this).some(line => line.startsWith(text)), this.overview);
});

Then('the overview lists {string} under {string}', function (this: OverviewWorld, name: string, heading: string) {
  const line = overviewLines(this).find(line => line.toLowerCase().startsWith(`${heading.toLowerCase()}: `));
  assert.ok(line?.slice(heading.length + 2).split(', ').includes(name), this.overview);
});

Then('a new quota snapshot of the {string} is read', function (this: OverviewWorld, name: string) {
  assert.ok(this.reads?.includes(providerFor(name)), `reads: ${this.reads}`);
});

Then('no new quota snapshot is read', function (this: OverviewWorld) {
  assert.deepEqual(this.reads, []);
});

Then('the overview notes that the data is {int} seconds old', function (this: OverviewWorld, seconds: number) {
  assert.ok(this.overview?.includes(`${seconds} seconds old`), this.overview);
});
