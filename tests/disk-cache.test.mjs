import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSharedQuotaReader } from '../src/runtime/disk-cache.ts';

// The refresh interval of a ChatGPT Codex snapshot with a calm 5-hour window.
const ttl = 120_000;
// A read is due 1 second per minute early; see isDue.
const due = ttl - ttl / 60;
const ctx = {};
const snap = { at: 1_800_000_000_000, windows: [{ label: '5h', used: 20, resetAt: 1_800_001_000_000 }] };

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-disk-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['PI_CODING_AGENT_DIR', 'CLAUDE_CONFIG_DIR', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR']) {
    const before = process.env[name];
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  process.env.PI_CODING_AGENT_DIR = root;
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude-fixture');
  process.env.XDG_CACHE_HOME = join(root, 'user-cache');
  process.env.XDG_RUNTIME_DIR = join(root, 'runtime');
  return root;
}

test('the refresh interval covers successes, exceptions and unknowns; failed refresh keeps original age', async t => {
  await profile(t);
  let now = snap.at;
  let result;
  let attempts = 0;
  const read = async () => { attempts++; if (result instanceof Error) throw result; return result; };
  // A fresh reader on every call: the only state they can share is on disk.
  const get = () => createSharedQuotaReader(read, () => now)('openai-codex', ctx);
  assert.equal(await get(), undefined);
  result = snap;
  now += due - 1;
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

test('rejects unsupported keys and never creates cache data in repositories or world-writable profiles', async t => {
  const root = await profile(t);
  const read = createSharedQuotaReader(async () => snap, Date.now, { tmp: join(root, 'missing') });
  assert.equal(await read('../unsafe', ctx), undefined);
  assert.deepEqual(await readdir(root), []);
  const project = join(root, 'project');
  const dir = join(project, '.pi');
  await mkdir(dir, { recursive: true });
  await mkdir(join(project, '.git'));
  process.env.PI_CODING_AGENT_DIR = dir;
  assert.deepEqual(await read('claude-code', ctx), snap);
  assert.deepEqual(await readdir(dir), []);
  process.env.PI_CODING_AGENT_DIR = root;
  await chmod(root, 0o777);
  assert.deepEqual(await read('claude-code', ctx), snap);
  assert.deepEqual((await readdir(root)).sort(), ['project', 'user-cache']);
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
  assert.deepEqual(await read('claude-code', ctx), snap);
  assert.deepEqual(await readdir(target), []);
});

test('user cache, runtime and temp share per profile; unsafe temp falls back to direct reads', async t => {
  const root = await profile(t);
  const runtime = process.env.XDG_RUNTIME_DIR, temp = join(root, 'temp');
  await mkdir(runtime, { mode: 0o700 });
  await mkdir(temp); await chmod(temp, 0o1777);
  let calls = 0;
  const get = createSharedQuotaReader(async () => { calls++; return snap; }, Date.now, { tmp: temp });
  const read = () => get('openai-codex', ctx);
  for (const id of ['first', 'second']) {
    const dir = join(root, id);
    await mkdir(dir); await mkdir(join(dir, '.git'));
    process.env.PI_CODING_AGENT_DIR = dir;
    await read(); await read();
  }
  assert.equal(calls, 2);
  assert.equal((await readdir(join(process.env.XDG_CACHE_HOME, 'pi-quota'))).length, 2);
  assert.deepEqual(await readdir(runtime), []);
  process.env.XDG_CACHE_HOME = 'relative';
  await read(); await read(); assert.equal(calls, 3);
  assert.deepEqual(await readdir(temp), []);
  await chmod(runtime, 0o755);
  await read(); await read(); assert.equal(calls, 4);
  const [privateTemp] = await readdir(temp);
  assert.equal((await lstat(join(temp, privateTemp))).mode & 0o777, 0o700);
  await chmod(join(temp, privateTemp), 0o755);
  assert.deepEqual(await read(), snap); assert.equal(calls, 5);
});

test('missing SQLite reads directly; failed refresh of a stale result is throttled in memory', async t => {
  await profile(t);
  const { quotaService } = await import('../src/runtime/quota-service.ts');
  let now = snap.at, calls = 0;
  const reader = createSharedQuotaReader(async () => ++calls === 1 ? snap : undefined, () => now,
    { sqlite: async () => { throw Error('unavailable'); } });
  const service = quotaService(reader, new Map(), { now: () => now });
  const get = () => service.get('openai-codex', ctx);
  assert.deepEqual(await get(), snap);
  now += ttl;
  assert.deepEqual(await get(), snap);
  assert.deepEqual(await get(), snap);
  assert.equal(calls, 2);
});

test('SQLite update failure still returns the fresh reading exactly once', async t => {
  const root = await profile(t);
  const { DatabaseSync } = await import('node:sqlite');
  let calls = 0;
  const read = createSharedQuotaReader(async () => {
    calls++;
    const db = new DatabaseSync(join(root, 'pi-quota-cache-v1', 'quota.sqlite'));
    try { db.exec("CREATE TRIGGER fail BEFORE UPDATE ON quota BEGIN SELECT RAISE(ABORT, 'fixture'); END"); }
    finally { db.close(); }
    return snap;
  });
  assert.deepEqual(await read('openai-codex', ctx), snap);
  assert.equal(calls, 1);
});

test('another process waits for the refresh owner instead of issuing a duplicate live read', async t => {
  await profile(t);
  const module = new URL('../src/runtime/disk-cache.ts', import.meta.url).href;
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
