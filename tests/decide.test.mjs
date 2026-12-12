import assert from 'node:assert/strict';
import test from 'node:test';
import { alternatives as alternativesIn, decide as decideIn } from '../src/core/decide.ts';
import { quotaCatalog } from '../src/providers/index.ts';

const decide = (provider, snapshot, now, catalog = quotaCatalog) => decideIn(provider, snapshot, now, catalog);
const alternatives = (models, verdicts, catalog = quotaCatalog) => alternativesIn(models, verdicts, catalog);

const now = Date.UTC(2026, 0, 1);
const window = { label: '5h', used: 100, resetAt: now + 60_000 };
const snapshot = { at: now, windows: [window] };

test('the verdict uses fresh valid windows and the latest still-active exhausted reset', () => {
  // An exhausted 5-hour window is read every minute, so its snapshot is fresh for 1 + 2 minutes.
  assert.deepEqual(decide('openai-codex', { ...snapshot, at: now - 180_000 }, now),
    { status: 'exhausted', resetAt: window.resetAt });
  // A calm window is read every 2 minutes and stays fresh for 4.
  assert.deepEqual(decide('openai-codex', { ...snapshot, at: now - 240_000, windows: [{ ...window, used: 20 }] }, now),
    { status: 'usable' });
  assert.deepEqual(decide('openai-codex', { ...snapshot, windows: [window, { label: 'W', used: 100, resetAt: now + 600_000 }] }, now),
    { status: 'exhausted', resetAt: now + 600_000 });
  for (const used of [0, 99.999]) {
    assert.deepEqual(decide('openai-codex', { ...snapshot, windows: [{ ...window, used }] }, now), { status: 'usable' });
  }
});

test('missing, stale, future-dated, expired, unsupported and malformed readings are unknown', () => {
  for (const reading of [undefined, { ...snapshot, at: now - 180_001 }, { at: now - 240_001, windows: [{ ...window, used: 20 }] }, { ...snapshot, at: now + 1 },
    ...[{}, [], [null], [{ ...window, used: 101 }], [{ ...window, resetAt: Infinity }],
      [{ ...window, resetAt: now }], [{ ...window, label: 'M' }]].map(windows => ({ ...snapshot, windows }))]) {
    assert.deepEqual(decide('openai-codex', reading, now), { status: 'unknown' });
  }
  assert.deepEqual(decide('anthropic', snapshot, now), { status: 'unknown' });
});

test('local models and account balances are never limited by a subscription window', () => {
  for (const provider of ['deepseek', 'llama.cpp']) {
    assert.deepEqual(decide(provider, undefined, now), { status: 'usable' });
    assert.deepEqual(decide(provider, snapshot, now), { status: 'usable' });
  }
});

test('alternatives are deduplicated safe catalog IDs; local candidates do not imply readiness', () => {
  const local = { provider: 'llama.cpp', id: 'org/qwen:latest', baseUrl: 'http://user:secret@localhost' };
  const codex = { provider: 'openai-codex', id: 'gpt' };
  const result = alternatives([local, local, codex,
    { provider: 'llama.cpp', id: 'https://example.invalid/private' },
    { provider: 'llama.cpp', id: 'account@example.invalid' },
    { provider: 'llama.cpp', id: 'qwen\n' },
    { provider: 'claude-code', id: 'claude' }, { provider: 'github-copilot', id: 'opus' },
    { provider: 'deepseek', id: 'deepseek-chat' }], new Map([
    ['openai-codex', { status: 'usable' }], ['claude-code', { status: 'unknown' }],
    ['github-copilot', { status: 'exhausted', resetAt: now + 1 }], ['deepseek', { status: 'usable' }],
  ]));
  assert.deepEqual(result, { local: ['llama.cpp/org/qwen:latest'], subscription: [{ provider: 'openai-codex', models: ['openai-codex/gpt'] }] });
});

test('the subscription catalog can be injected', () => {
  const catalog = [{ provider: 'example', kind: 'subscription', windowLabels: ['5h', 'W'] }, { provider: 'prepaid', kind: 'account balance' }];
  assert.deepEqual(decide('example', { at: now, windows: [window] }, now, catalog), { status: 'exhausted', resetAt: window.resetAt });
  assert.deepEqual(decide('openai-codex', snapshot, now, catalog), { status: 'unknown' });
  assert.deepEqual(decide('prepaid', undefined, now, catalog), { status: 'usable' });
  assert.deepEqual(alternatives([{ provider: 'example', id: 'm' }], new Map([['example', { status: 'usable' }]]), catalog),
    { local: [], subscription: [{ provider: 'example', models: ['example/m'] }] });
});
