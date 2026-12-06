import test from 'node:test';
import assert from 'node:assert/strict';
import { registerQuotaFooter } from '../extensions/quota/index.ts';

import { renderFooter } from '../extensions/quota/footer.ts';

test('an expired cached window no longer claims the allowance is exhausted', () => {
  const snapshot = { at: 0, windows: [{ label: 'W', used: 100, resetAt: 60000 }] };
  assert.equal(renderFooter('claude-code', snapshot, 60001, (_, s) => s), 'Claude quota unknown');
});

const settle = () => new Promise(resolve => setImmediate(resolve));
test('the active model owns the footer, even when a previous read finishes late', async () => {
  const handlers = {}, entries = [], requests = [];
  let finish, component, installs = 0;
  const ctx = { hasUI: true, mode: 'tui', cwd: '/work', model: { provider: 'deepseek', id: 'deepseek-chat' },
    sessionManager: { getEntries: () => [], getBranch: () => [], getEntryCount: () => 0, getCwd: () => '/work',
      getSessionName: () => undefined, getLeafId: () => null, getSessionId: () => 'test' },
    getContextUsage: () => undefined,
    ui: { setFooter(factory) {
      installs++;
      component?.dispose();
      if (!factory) { component = undefined; entries.push(undefined); return; }
      component = factory({ requestRender() {
        const lines = component.render(80);
        const model = lines.findIndex(line => line.endsWith('deepseek-chat'));
        assert.notEqual(model, -1);
        entries.push(lines[model + 1]?.trimStart());
      } }, { fg: (_color, text) => text }, { onBranchChange: () => () => {}, getGitBranch: () => null,
        getExtensionStatuses: () => new Map(), getAvailableProviderCount: () => 2 });
    } } }; 
  const sharedCache = new Map();
  const bind = () => registerQuotaFooter({ registerTool() {}, registerCommand() {}, getSessionName: () => undefined, getThinkingLevel: () => 'off', on: (event, fn) => { handlers[event] = fn; } }, provider => {
    requests.push(provider);
    return new Promise(resolve => { finish = resolve; });
  }, sharedCache, async () => 'unknown');
  bind();
  try {
    handlers.session_start({}, ctx);
    assert.equal(entries.at(-1), 'DeepSeek quota unknown');
    handlers.model_select({ model: { provider: 'llama.cpp' } }, ctx);
    await Promise.resolve();
    finish({ at: Date.now(), balance: { amount: 14.2, currency: 'USD' } });
    await settle();
    assert.equal(entries.at(-1), 'llama.cpp ? router');
    handlers.model_select({ model: ctx.model }, ctx);
    assert.equal(entries.at(-1), 'DeepSeek 14.20 USD');
    assert.equal(installs, 1, 'model switches must not replace the footer');
    handlers.session_shutdown({}, ctx);
    bind();
    handlers.session_start({}, ctx);
    assert.equal(entries.at(-1), 'DeepSeek 14.20 USD');
    assert.deepEqual(requests, ['deepseek']);
  } finally { handlers.session_shutdown({}, ctx); }
});
