import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSharedQuotaReader } from '../extensions/quota/disk-cache.ts';

const ttl = 300_000;
const ctx = {};
const snap = { at: 1_800_000_000_000, windows: [{ label: '5h', used: 20, resetAt: 1_800_001_000_000 }] };

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-disk-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['PI_CODING_AGENT_DIR', 'CLAUDE_CONFIG_DIR']) {
    const before = process.env[name];
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  process.env.PI_CODING_AGENT_DIR = root;
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude-fixture');
  return root;
}

test('five-minute TTL covers successes, exceptions and unknowns; failed refresh keeps original age', async t => {
  await profile(t);
  let now = snap.at;
  let result;
  let attempts = 0;
  const read = async () => { attempts++; if (result instanceof Error) throw result; return result; };
  // A fresh reader on every call: the only state they can share is on disk.
  const get = () => createSharedQuotaReader(read, () => now)('openai-codex', ctx);
  assert.equal(await get(), undefined);
  result = snap;
  now += ttl - 1;
  assert.equal(await get(), undefined);
  assert.equal(attempts, 1);
  now++;
  assert.deepEqual(await get(), snap);
  result = new Error('fixture-secret');
  now += ttl;
  assert.deepEqual(await get(), snap);
  assert.deepEqual(await get(), snap);
  assert.equal(attempts, 3);
});

test('different Pi profiles and Claude config directories never share quota', async t => {
  const root = await profile(t);
  let reads = 0;
  const get = createSharedQuotaReader(async () => ({ ...snap, windows: [{ ...snap.windows[0], used: ++reads }] }));
  const used = async provider => (await get(provider, ctx)).windows[0].used;
  assert.equal(await used('claude-code'), 1);
  assert.equal(await used('openai-codex'), 2);
  const claudeDir = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(root, 'second@private.example');
  assert.equal(await used('claude-code'), 3);
  assert.equal(await used('openai-codex'), 2);
  process.env.CLAUDE_CONFIG_DIR = claudeDir;
  assert.equal(await used('claude-code'), 1);
  const other = join(root, 'pi2');
  await mkdir(other);
  process.env.PI_CODING_AGENT_DIR = other;
  assert.equal(await used('claude-code'), 4);
});

test('cache persists only allowlisted fields, labels and currencies with private permissions', async t => {
  const root = await profile(t);
  const secret = 'private@fixture.invalid';
  process.env.CLAUDE_CONFIG_DIR = join(root, secret);
  let value = { ...snap, email: secret, windows: [{ ...snap.windows[0], token: secret }] };
  const read = createSharedQuotaReader(async () => value);
  assert.deepEqual(await read('claude-code', ctx), snap);
  value = { ...snap, windows: [{ ...snap.windows[0], label: secret }] };
  assert.equal(await read('openai-codex', ctx), undefined);
  value = { at: snap.at, balance: { currency: secret, amount: 10 } };
  assert.equal(await read('deepseek', ctx), undefined);
  const files = await readdir(root, { recursive: true });
  assert.ok(files.length);
  for (const name of files) {
    assert.ok(!name.includes(secret));
    const st = await lstat(join(root, name));
    assert.equal(st.mode & 0o077, 0);
    if (st.isFile()) assert.ok(!(await readFile(join(root, name))).includes(secret));
  }
});

test('rejects unsupported keys and never creates cache data in repositories or writable profiles', async t => {
  const root = await profile(t);
  const read = createSharedQuotaReader(async () => snap);
  assert.equal(await read('../unsafe', ctx), undefined);
  assert.deepEqual(await readdir(root), []);
  const project = join(root, 'project');
  const dir = join(project, '.pi');
  await mkdir(dir, { recursive: true });
  await mkdir(join(project, '.git'));
  process.env.PI_CODING_AGENT_DIR = dir;
  assert.equal(await read('claude-code', ctx), undefined);
  assert.deepEqual(await readdir(dir), []);
  process.env.PI_CODING_AGENT_DIR = root;
  await chmod(root, 0o777);
  assert.equal(await read('claude-code', ctx), undefined);
  assert.deepEqual(await readdir(root), ['project']);
});

test('does not follow a substituted cache directory', async t => {
  const root = await profile(t);
  const read = createSharedQuotaReader(async () => snap);
  await read('claude-code', ctx);
  const [name] = await readdir(root);
  const cache = join(root, name);
  const target = join(root, 'unrelated');
  await rm(cache, { recursive: true });
  await mkdir(target);
  await symlink(target, cache);
  assert.equal(await read('claude-code', ctx), undefined);
  assert.deepEqual(await readdir(target), []);
});

test('another process waits for the refresh owner instead of issuing a duplicate live read', async t => {
  await profile(t);
  const module = new URL('../extensions/quota/disk-cache.ts', import.meta.url).href;
  const js = `import {createSharedQuotaReader} from ${JSON.stringify(module)};
    const read = createSharedQuotaReader(async () => {
      process.send('reading'); await new Promise(resolve => process.once('message', resolve));
      return ${JSON.stringify(snap)};
    });
    process.send(await read('openai-codex', {})); process.disconnect();`;
  const child = fork(new URL(import.meta.url), [], { execArgv: ['--import', 'tsx', '--input-type=module', '-e', js] });
  t.after(() => child.kill());
  assert.equal((await once(child, 'message'))[0], 'reading');
  let reads = 0;
  const get = createSharedQuotaReader(async () => { reads++; });
  const pending = get('openai-codex', ctx);
  const done = once(child, 'message');
  setTimeout(() => child.send('release'), 100);
  assert.deepEqual((await done)[0], snap);
  assert.deepEqual(await pending, snap);
  assert.equal(reads, 0);
});
