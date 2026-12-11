import assert from 'node:assert/strict';
import test from 'node:test';
import { registerQuotaFooter } from '../extensions/quota/index.ts';

const local = { provider: 'llama.cpp', id: 'qwen-local' };
const remote = { provider: 'openai-codex', id: 'gpt' };
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup(t, probe) {
  const events = {}, quotaReads = [], tools = {};
  let tick, component, renders = 0;
  const timer = { unref: () => timer };
  t.mock.method(globalThis, 'setInterval', (callback, ms) => {
    assert.equal(ms, 60_000);
    tick = callback;
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', () => { tick = undefined; });
  const ctx = { hasUI: true, cwd: '/work',
    sessionManager: { getEntries: () => [], getSessionId: () => 'test', getLeafId: () => null, getSessionName: () => undefined },
    getContextUsage: () => undefined,
    ui: { setFooter(factory) {
      component?.dispose();
      component = factory?.({ requestRender() { renders++; } }, { fg: (_colour, text) => text }, {
        onBranchChange: () => () => {}, getGitBranch: () => null, getAvailableProviderCount: () => 2,
        getExtensionStatuses: () => new Map(),
      });
    } },
  };
  registerQuotaFooter({ registerTool: tool => { tools[tool.name] = tool; }, registerCommand() {}, on: (event, handler) => { events[event] = handler; } },
    async provider => { quotaReads.push(provider); }, new Map(), probe);
  return {
    start(model, mode = 'tui') {
      ctx.model = model;
      ctx.mode = mode;
      ctx.hasUI = mode === 'tui' || mode === 'rpc';
      events.session_start({}, ctx);
    },
    select(model) { ctx.model = model; events.model_select({ model }, ctx); },
    shutdown: () => events.session_shutdown({}, ctx),
    tick: () => tick?.(), timerActive: () => !!tick,
    async status(models = [], params = { provider: 'llama.cpp' }) {
      const result = await tools.quota_status.execute('router-test', params, undefined, undefined,
        { ...ctx, modelRegistry: { getAvailable: () => models } });
      return result.content[0].text;
    },
    row: () => component?.render(80)[2]?.trimStart(), renders: () => renders, quotaReads,
  };
}

test('the footer probes on initial local model, local selection and each existing tick, never on other models', async t => {
  const requests = [];
  let reply = 'reachable';
  const footer = setup(t, async model => { requests.push(model.id); return reply; });
  t.after(footer.shutdown);
  footer.start(local);
  assert.equal(footer.row(), 'llama.cpp ? router');
  await settle();
  assert.equal(footer.row(), 'llama.cpp ● router');
  assert.equal(await footer.status([local]), 'llama.cpp router: reachable\nLocal candidates: llama.cpp/qwen-local');
  assert.deepEqual(requests, ['qwen-local'], 'the tool reuses the current footer observation');
  assert.deepEqual(footer.quotaReads, []);
  reply = 'offline';
  footer.tick();
  await settle();
  assert.equal(footer.row(), 'llama.cpp ○ router offline');
  footer.select(remote);
  footer.tick();
  await settle();
  assert.equal(footer.row(), 'Codex quota unknown');
  footer.select({ ...local, id: 'second-local' });
  await settle();
  assert.deepEqual(requests, ['qwen-local', 'qwen-local', 'second-local']);
});

test('router status is scoped to the requested provider even while a different router is in the footer', async t => {
  const qwen = { provider: 'local-qwen4', id: 'qwen4', baseUrl: 'http://127.0.0.1:8081/v1' };
  const llama = { ...local, baseUrl: 'http://localhost:9931/v1' };
  const requests = [];
  const footer = setup(t, async model => {
    requests.push(model.baseUrl);
    return model === qwen ? 'reachable' : 'offline';
  });
  t.after(footer.shutdown);
  footer.start(qwen);
  await settle();
  assert.equal(footer.row(), 'local-qwen4 ● router');
  const qwenStatus = 'local-qwen4 router: reachable\nLocal candidates: local-qwen4/qwen4';
  assert.equal(await footer.status([qwen, llama], { provider: qwen.provider }), qwenStatus);
  assert.equal(await footer.status([], { provider: qwen.provider }), qwenStatus);
  assert.equal(await footer.status([qwen, llama]), 'llama.cpp router: offline\nLocal candidates: llama.cpp/qwen-local');
  assert.match(await footer.status([qwen, llama], {}), /local-qwen4 router: reachable\nllama\.cpp router: offline/);
  assert.deepEqual(requests, [qwen.baseUrl, llama.baseUrl]);
});

test('late probes cannot repaint a new model or an ended session', async t => {
  const pending = [];
  const footer = setup(t, (_model, signal) => new Promise(resolve => { pending.push({ resolve, signal }); }));
  footer.start(local);
  footer.tick();
  assert.equal(pending.length, 1, 'a tick does not overlap a pending probe');
  footer.select({ ...local, id: 'second-local' });
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve('offline');
  await settle();
  const before = footer.renders();
  pending[0].resolve('reachable');
  await settle();
  assert.equal(footer.renders(), before);
  assert.equal(footer.row(), 'llama.cpp ○ router offline');
  footer.tick();
  footer.shutdown();
  assert.equal(pending[2].signal.aborted, true);
  assert.equal(footer.timerActive(), false);
  pending[2].resolve('reachable');
  await settle();
  assert.equal(footer.row(), undefined);
});

test('the router is not probed in print or RPC sessions', t => {
  let calls = 0;
  const footer = setup(t, async () => { calls++; });
  for (const mode of ['print', 'rpc']) {
    footer.start(local, mode);
    footer.select(local);
    footer.tick();
    assert.equal(footer.row(), undefined);
    footer.shutdown();
  }
  assert.equal(calls, 0);
});

test('an explicit local status query shares one bounded fallback probe when the footer is not checking', async t => {
  const calls = [];
  const footer = setup(t, async model => { calls.push(model.baseUrl); return 'offline'; });
  t.after(footer.shutdown);
  footer.start(remote, 'print');
  const catalog = [{ ...local, baseUrl: 'http://localhost:9931/v1' }];
  assert.equal(await footer.status([...catalog, { ...local, baseUrl: 'http://localhost:9999/v1' }]),
    'llama.cpp router: unknown\nLocal candidates: llama.cpp/qwen-local');
  const result = 'llama.cpp router: offline\nLocal candidates: llama.cpp/qwen-local';
  assert.deepEqual(await Promise.all([footer.status(catalog), footer.status(catalog)]), [result, result]);
  assert.equal(await footer.status(catalog), result);
  assert.deepEqual(calls, ['http://localhost:9931/v1']);
});
