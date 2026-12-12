import assert from 'node:assert/strict';
import { Given, When, Then, type DataTable } from '@cucumber/cucumber';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { detectSubscriptions } from '../../src/providers/index.ts';
import { renderFooter, renderQuotaRow } from '../../src/surfaces/footer.ts';
import type { Snapshot } from '../../src/core/snapshot.ts';
import { present } from './support/present.ts';

const catalog = detectSubscriptions(new Set());
const NOW = Date.UTC(2026, 0, 1, 12);
const MINUTE = 60_000;

interface FooterWorld {
  modelFooter: readonly string[];
  statuses?: [string, string][];
  provider: string;
  snapshot: Snapshot | undefined;
  now: number;
  footer: string;
  footerMarkup: string;
  width: number;
}

const SHORT_LABELS: Record<string, string> = {
  '5-hour': '5h',
  weekly: 'W',
  monthly: 'M',
};

function parseDuration(text: string): number {
  assert.match(text, /^\d+[dhm]( \d+[dhm])*$/);
  const minutes: Record<string, number> = { d: 1440, h: 60, m: 1 };
  return text.split(' ').reduce((ms, part) => ms + Number(part.slice(0, -1)) * present(minutes[part.slice(-1)], 'time unit') * MINUTE, 0);
}

function providerForName(name: string): string {
  const entry = catalog.find(candidate => candidate.name === name);
  assert.ok(entry, `unknown subscription "${name}"`);
  return entry.provider;
}

Given('the current model uses the {string}', function (this: FooterWorld, name: string) {
  this.provider = providerForName(name);
  this.now = NOW;
});

Given('the current model is the local model {string}', function (this: FooterWorld, model: string) {
  this.provider = present(model.split('/')[0], 'provider');
  this.now = NOW;
});

Given('its quota snapshot has these usage windows:', function (this: FooterWorld, table: DataTable) {
  const at = this.now;
  this.snapshot = {
    at,
    windows: table.hashes().map(cells => {
      const window = present(cells['window'], 'window');
      return {
        label: SHORT_LABELS[window] ?? window,
        used: Number(present(cells['used'], 'used').replace('%', '')),
        resetAt: at + parseDuration(present(cells['resets-in'], 'resets-in')),
      };
    }),
  };
});

Given('its {word} usage window has {word} used', function (this: FooterWorld, window: string, used: string) {
  const label = SHORT_LABELS[window] ?? window;
  this.snapshot = {
    at: this.now,
    windows: [{ label, used: Number(used.replace('%', '')), resetAt: this.now + parseDuration('4h 24m') }],
  };
});

Given('its monthly usage window is exhausted and resets in {string}', function (this: FooterWorld, resetsIn: string) {
  this.snapshot = {
    at: this.now,
    windows: [{ label: 'M', used: 100, resetAt: this.now + parseDuration(resetsIn) }],
  };
});

Given('the balance is {float} {word}', function (this: FooterWorld, amount: number, currency: string) {
  this.snapshot = { at: this.now, balance: { amount, currency } };
});

Given('its latest quota snapshot is {int} minutes old', function (this: FooterWorld, minutes: number) {
  this.snapshot = {
    at: this.now - minutes * MINUTE,
    windows: [{ label: '5h', used: 28, resetAt: this.now + parseDuration('4h 24m') }],
  };
});

Given('its quota snapshot cannot be read', function (this: FooterWorld) {
  this.snapshot = undefined;
});

When('the footer is rendered', function (this: FooterWorld) {
  this.footer = renderFooter(this.provider, this.snapshot, this.now, (_color, text) => text);
  this.footerMarkup = renderFooter(this.provider, this.snapshot, this.now, (color, text) => `<${color}>${text}</${color}>`);
});

When('the model footer is displayed in {int} columns', async function (this: FooterWorld, width: number) {
  const { createModelFooter } = await import('../../src/surfaces/model-footer.ts');
  const model = { provider: this.provider, id: 'deepseek-chat', reasoning: false };
  const sessionManager = { getSessionName: () => undefined, getEntries: () => [], getEntryCount: () => 0,
    getBranch: () => [], getLeafId: () => null, getSessionId: () => 'bdd', getCwd: () => '/work' };
  const args = [{ model, cwd: '/work', sessionManager, getContextUsage: () => undefined },
    { getThinkingLevel: () => 'minimal', getSessionName: () => undefined },
    { tui: { requestRender: () => {} }, theme: { fg: (_: string, text: string) => text },
      data: { getGitBranch: () => null, onBranchChange: () => () => {}, getAvailableProviderCount: () => 2,
        getExtensionStatuses: () => new Map(this.statuses ?? []) } },
    (w: number) => renderQuotaRow(this.provider, this.snapshot, this.now, (_, s) => s, w)];
  const component = createModelFooter(...args as unknown as Parameters<typeof createModelFooter>);
  try { this.modelFooter = component.render(width); } finally { component.dispose(); }
});

Then('the quota row is immediately below the current model and shares its right edge', function (this: FooterWorld) {
  const i = this.modelFooter.findIndex(line => line.endsWith('deepseek-chat'));
  assert.notEqual(i, -1);
  const quota = present(this.modelFooter[i + 1], 'quota row');
  assert.ok(quota.endsWith('DeepSeek 14.20 USD'), quota);
  assert.equal(visibleWidth(quota), visibleWidth(present(this.modelFooter[i], 'model row')));
});

Given('another extension shows the status {string}', function (this: FooterWorld, text: string) {
  this.statuses = [['tl', text]];
});

function quotaRowIndex(world: FooterWorld) {
  return world.modelFooter.findIndex(line => line.endsWith('deepseek-chat')) + 1;
}

Then('the quota row starts with {string}', function (this: FooterWorld, text: string) {
  const row = present(this.modelFooter[quotaRowIndex(this)], 'quota row');
  assert.ok(row.startsWith(text), row);
  assert.ok(row.endsWith('DeepSeek 14.20 USD'), row);
});

Then('the footer has {int} rows', function (this: FooterWorld, rows: number) {
  assert.equal(this.modelFooter.length, rows);
});

Then('the row below the quota row shows {string}', function (this: FooterWorld, text: string) {
  const i = quotaRowIndex(this);
  assert.equal(present(this.modelFooter[i], 'quota row').trimStart(), 'DeepSeek 14.20 USD');
  assert.equal(this.modelFooter[i + 1], text);
});

Then('the footer shows {string}', function (this: FooterWorld, expected: string) {
  assert.equal(this.footer, expected);
});

Then('the footer shows no quota entry', function (this: FooterWorld) {
  assert.equal(this.footer, '');
});

Then('the footer entry shows no age', function (this: FooterWorld) {
  assert.doesNotMatch(this.footer, /\bold$/);
});

Then('the footer entry ends with {string}', function (this: FooterWorld, suffix: string) {
  assert.ok(this.footer.endsWith(suffix), `"${this.footer}" does not end with "${suffix}"`);
});

Then('the used part of the 5-hour bar is drawn with {string}', function (this: FooterWorld, cell: string) {
  const usedBar = this.footer.match(/\b5h (\S+) /)?.[1]?.slice(0, 2);
  assert.equal(usedBar, cell.repeat(2));
});

Then('the unused part of the 5-hour bar is drawn dimmed with {string}', function (this: FooterWorld, cell: string) {
  assert.ok(this.footerMarkup.includes(`<dim>${cell.repeat(6)}</dim>`), this.footerMarkup);
});

Then('the 5-hour bar and its percentage are coloured {string}', function (this: FooterWorld, colour: string) {
  const [, barColour, percentageColour] = this.footerMarkup.match(/\b5h <(\w+)>━+<\/\1>.*? <(\w+)>\d+%<\/\2>/) ?? [];
  assert.equal(barColour, colour, this.footerMarkup);
  assert.equal(percentageColour, colour, this.footerMarkup);
});

Given('the footer is {int} columns wide', function (this: FooterWorld, columns: number) {
  this.width = columns;
});

const ansiColours = { accent: 35, success: 32, warning: 33, error: 31, dim: 90 };

function style(color: keyof typeof ansiColours, text: string): string {
  return `\x1b[${ansiColours[color]}m${text}\x1b[39m`;
}

When('the quota row is rendered', function (this: FooterWorld) {
  this.footerMarkup = renderQuotaRow(this.provider, this.snapshot, this.now, style, this.width);
  this.footer = stripTerminalSequences(this.footerMarkup);
});

Then('the quota row is right-aligned within {int} columns', function (this: FooterWorld, columns: number) {
  const content = this.footer.trimStart();
  assert.equal(visibleWidth(this.footerMarkup), columns, this.footer);
  assert.equal(this.footer, ' '.repeat(columns - visibleWidth(content)) + content);
});

Then('the quota row shows {string}', function (this: FooterWorld, expected: string) {
  assert.equal(this.footer.trimStart(), expected);
});

Then('{string} is drawn with the accent colour', function (this: FooterWorld, provider: string) {
  assert.ok(this.footerMarkup.trimStart().startsWith(style('accent', provider)), this.footerMarkup);
});
