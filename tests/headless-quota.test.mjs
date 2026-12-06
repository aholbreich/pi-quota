import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import quotaExtension from '../extensions/quota/index.ts';

test('the package entry exposes quota_status in a headless session with no account', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-headless-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const key of ['PI_CODING_AGENT_DIR', 'CLAUDE_CONFIG_DIR']) {
    const original = process.env[key];
    t.after(() => original === undefined ? delete process.env[key] : process.env[key] = original);
    process.env[key] = join(root, key);
    await mkdir(process.env[key]);
  }
  const requests = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request'); });
  const handlers = {}, tools = {}, commands = {};
  quotaExtension({ on: (name, fn) => handlers[name] = fn, registerTool: tool => tools[tool.name] = tool,
    registerCommand: (name, command) => commands[name] = command });
  const ctx = { hasUI: false };
  handlers.session_start({}, ctx);
  const result = await tools.quota_status.execute('call', {}, undefined, undefined, ctx);
  assert.equal(result.content[0].type, 'text');
  assert.ok(result.content[0].text.length);
  assert.equal(requests.mock.callCount(), 0);
  await writeFile(join(process.env.PI_CODING_AGENT_DIR, 'auth.json'), JSON.stringify({
    'openai-codex': { type: 'oauth', access: 'fixture-token', accountId: 'fixture-account', expires: Date.now() + 60_000 },
  }));
  requests.mock.mockImplementation(() => Response.json({ rate_limit: { primary_window: {
    limit_window_seconds: 18000, used_percent: 100, reset_at: Math.floor(Date.now() / 1000) + 600,
  } } }));
  // Without a UI the overview has nowhere to go, so the command must not read a connected provider.
  await commands.quota.handler('refresh', ctx);
  assert.equal(requests.mock.callCount(), 0);
  const status = await tools.quota_status.execute('second', {}, undefined, undefined, ctx);
  assert.match(status.content[0].text, /ChatGPT Codex subscription: exhausted/);
  assert.equal(handlers.tool_call, undefined);
  assert.equal(requests.mock.callCount(), 1);
  handlers.session_shutdown({}, ctx);
});
