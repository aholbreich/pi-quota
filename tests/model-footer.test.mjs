import assert from 'node:assert/strict';
import test from 'node:test';
import { stripVTControlCharacters as plain } from 'node:util';
import { visibleWidth } from '@earendil-works/pi-tui';
import { createModelFooter } from '../src/surfaces/model-footer.ts';
import { renderQuotaRow } from '../src/surfaces/footer.ts';

const theme = { fg: (_, text) => `\x1b[36m${text}\x1b[39m` };
const quota = width => renderQuotaRow('openai-codex', {
  at: 0, windows: [{ label: '5h', used: 28, resetAt: 60000 }],
}, 0, theme.fg, width);

test('the model and quota rows share a right edge, before other extension statuses', () => {
  let scans = 0, contextReads = 0, leaf = 'a', thinking = 'high', renderRequests = 0;
  let hasQuota = true;
  const ctx = {
    cwd: '/work', model: { provider: 'openai-codex', id: 'モデル', reasoning: true },
    getContextUsage: () => { contextReads++; return { contextWindow: 128000, percent: 25 }; },
    sessionManager: {
      getSessionId: () => 'session', getLeafId: () => leaf, getSessionName: () => 'review',
      getEntries: () => {
        scans++;
        return [{ type: 'message', message: { role: 'assistant', usage: {
          input: 1200, output: 37, cacheRead: 0, cacheWrite: 0, cost: { total: 0.024 },
        } } }];
      },
    },
  };
  let onBranchChange;
  const footer = createModelFooter(ctx, { getThinkingLevel: () => thinking }, {
    tui: { requestRender: () => { renderRequests++; } }, theme, data: {
      getAvailableProviderCount: () => 2, getGitBranch: () => 'topic',
      getExtensionStatuses: () => new Map([['z', 'last'], ['a', 'first\nstatus']]),
      onBranchChange: cb => { onBranchChange = cb; return () => { onBranchChange = undefined; }; },
    } }, width => hasQuota ? quota(width) : '');

  const wide = footer.render(100).map(plain);
  assert.equal(wide[0], '/work (topic) • review');
  assert.match(wide[1], /^↑1\.2k ↓37 \$0\.024 25\.0%\/128k\s+\(openai-codex\) モデル • high$/);
  assert.match(wide[2], /^first status last\s{2,}Codex 5h /); // Statuses share the quota row.
  assert.equal(wide.length, 3);
  for (const width of [52, 26, 18, 9, 3, 1]) {
    const rows = footer.render(width);
    assert.ok(rows.length === 3 || rows.length === 4);
    assert.ok(rows.every(line => visibleWidth(line) <= width));
    assert.equal(visibleWidth(rows[1]), width);
    assert.ok(!plain(rows[1]).endsWith(' '));
    if (width >= 18) assert.ok(plain(rows[1]).endsWith('モデル • high'));
    // The quota keeps its exact styled tail and right edge, merged or not.
    assert.ok(rows[2].endsWith(quota(width).replace(/^ +/, '')));
    assert.equal(visibleWidth(rows[2]), width);
    if (rows.length === 4) assert.equal(rows[2], quota(width));
    assert.equal(visibleWidth(rows[2]), width);
  }
  assert.equal(scans, 1);
  assert.equal(contextReads, 1);
  thinking = 'off';
  assert.match(plain(footer.render(100)[1]), /モデル • thinking off$/);
  leaf = 'b';
  footer.render(100);
  assert.equal(scans, 2);
  assert.equal(contextReads, 2);
  hasQuota = false;
  ctx.model = { provider: 'llama.cpp', id: 'local', reasoning: false };
  const local = footer.render(100).map(plain);
  assert.equal(local.length, 3);
  assert.match(local[1], /\(llama\.cpp\) local$/);
  assert.equal(local[2], 'first status last');
  onBranchChange();
  assert.equal(renderRequests, 1);
  footer.dispose();
  assert.equal(onBranchChange, undefined);
});
