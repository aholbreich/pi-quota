import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { QuotaReadFailure } from '../src/core/diagnosis.ts';
import { backoffAfterRateLimit, refreshIntervalOf } from '../src/core/refresh.ts';
import { isSnapshotStale, refreshIntervalFor } from '../src/providers/index.ts';
import { getQuotaJson } from '../src/providers/shared/http.ts';
import { openTable } from '../src/runtime/cache-reader.ts';
import { createSharedQuotaReader } from '../src/runtime/disk-cache.ts';
import { quotaService } from '../src/runtime/quota-service.ts';
import { renderQuotaRow } from '../src/surfaces/footer.ts';

const minute = 60_000;
const now = Date.UTC(2026, 0, 1, 12);
const windows = (fiveHour, weekly, resetAt = now + 60 * minute) =>
  ({ at: now, windows: [{ label: '5h', used: fiveHour, resetAt }, { label: 'W', used: weekly, resetAt }] });

test('each provider has its own refresh interval in whole minutes', () => {
  const calm = windows(20, 20);
  assert.equal(refreshIntervalFor('claude-code', calm, now), 2 * minute);
  assert.equal(refreshIntervalFor('openai-codex', calm, now), 2 * minute);
  assert.equal(refreshIntervalFor('xai', undefined, now), 10 * minute);
  assert.equal(refreshIntervalFor('github-copilot', undefined, now), 15 * minute);
  assert.equal(refreshIntervalFor('deepseek', undefined, now), 5 * minute);
  assert.equal(refreshIntervalFor('corp-gateway', undefined, now), 5 * minute);
  assert.equal(refreshIntervalOf({ minutes: 0.2 }, undefined, now), minute);
  assert.equal(refreshIntervalOf({ minutes: NaN }, undefined, now), 5 * minute);
});

test('a nearly used up 5-hour or weekly window is read every minute while it is live', () => {
  for (const [fiveHour, weekly, expected] of [[80, 0, 1], [79.9, 95.9, 2], [0, 96, 1], [100, 100, 1]]) {
    assert.equal(refreshIntervalFor('claude-code', windows(fiveHour, weekly), now), expected * minute, `${fiveHour}/${weekly}`);
  }
  assert.equal(refreshIntervalFor('openai-codex', windows(90, 0, now), now), 2 * minute, 'an expired window no longer counts');
  assert.equal(refreshIntervalFor('github-copilot', { at: now, windows: [{ label: 'M', used: 99, resetAt: now + minute }] }, now),
    15 * minute);
});

test('a snapshot is stale once it missed its refresh by more than 2 minutes', () => {
  const at = (ms, snapshot = windows(20, 20)) => ({ ...snapshot, at: now - ms });
  assert.equal(isSnapshotStale('claude-code', at(4 * minute), now), false);
  assert.equal(isSnapshotStale('claude-code', at(4 * minute + 1), now), true);
  assert.equal(isSnapshotStale('claude-code', at(3 * minute + 1, windows(85, 0)), now), true);
  assert.equal(isSnapshotStale('github-copilot', { at: now - 17 * minute, windows: [] }, now), false);
});

test('a rate limit waits as asked, at most 30 minutes, or twice the interval', () => {
  assert.equal(backoffAfterRateLimit(10 * minute, 2 * minute), 10 * minute);
  assert.equal(backoffAfterRateLimit(undefined, 2 * minute), 4 * minute);
  assert.equal(backoffAfterRateLimit(0, minute), 2 * minute);
  assert.equal(backoffAfterRateLimit(4 * 60 * minute, 2 * minute), 30 * minute);
  assert.equal(backoffAfterRateLimit(undefined, 15 * minute), 30 * minute);
});

test('HTTP 429 carries the Retry-After wait, in seconds or as a date, and nothing else', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const failure = async (status, headers) => {
    globalThis.fetch = async () => new Response('{"error":"sk-secret"}', { status, headers });
    return getQuotaJson('https://quota.example/usage', 'token', undefined).then(() => assert.fail('no rejection'), error => error);
  };
  assert.equal((await failure(429, { 'retry-after': '120' })).retryAfter, 120_000);
  const dated = (await failure(429, { 'retry-after': new Date(Date.now() + 600_000).toUTCString() })).retryAfter;
  assert.ok(dated > 590_000 && dated <= 600_000, String(dated));
  for (const header of ['soon', '-5', '0', '']) assert.equal((await failure(429, { 'retry-after': header })).retryAfter, undefined);
  const other = await failure(503, { 'retry-after': '120' });
  assert.deepEqual([other.message, other.retryAfter], ['HTTP 503', undefined]);
});

test('in memory, a rate-limited provider is not read again before its wait ends', async () => {
  let clock = now, reads = 0, answer;
  const read = async (_provider, ctx) => {
    reads++;
    if (answer === 'reported') { ctx.rateLimited(undefined); return undefined; }
    if (answer) throw new QuotaReadFailure('HTTP 429', answer);
    return windows(20, 20);
  };
  const service = quotaService(read, new Map(), { now: () => clock });
  answer = 10 * minute;
  await service.get('claude-code', {});
  clock += 9 * minute;
  await service.get('claude-code', {});
  assert.equal(reads, 1, 'Retry-After overrides the 2-minute interval');
  clock += minute;
  answer = 'reported';
  await service.get('claude-code', {});
  assert.equal(reads, 2);
  clock += 4 * minute - 1;
  await service.get('claude-code', {});
  assert.equal(reads, 2, 'without Retry-After: twice the interval');
  clock += 1;
  answer = undefined;
  await service.get('claude-code', {});
  assert.equal(reads, 3);
});

test('the shared cache keeps the rate limit for every session and clears it after a good read', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-refresh-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const before = process.env.PI_CODING_AGENT_DIR;
  t.after(() => { if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before; });
  process.env.PI_CODING_AGENT_DIR = root;
  let clock = now, reads = 0, limited = true;
  const read = async () => { reads++; if (limited) throw new QuotaReadFailure('HTTP 429', 6 * minute); return { ...windows(20, 20), at: clock }; };
  const session = () => createSharedQuotaReader(read, () => clock);
  let outcome;
  await session()('openai-codex', { report: value => { outcome = value; } });
  assert.equal(outcome, 'HTTP 429');
  clock += 5 * minute;
  await session()('openai-codex', { report: value => { outcome = value; } });
  assert.deepEqual([reads, outcome], [1, 'waiting after HTTP 429']);
  clock += minute;
  limited = false;
  await session()('openai-codex', {});
  clock += 2 * minute;
  await session()('openai-codex', {});
  assert.equal(reads, 3, 'after a good read the normal interval applies again');
});

test('a cache from an older version gains the rate-limit column and keeps its rows', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-refresh-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const before = process.env.PI_CODING_AGENT_DIR;
  t.after(() => { if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before; });
  process.env.PI_CODING_AGENT_DIR = root;
  await mkdir(join(root, 'pi-quota-cache-v1'), { mode: 0o700 });
  const file = join(root, 'pi-quota-cache-v1', 'quota.sqlite');
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE quota (key TEXT PRIMARY KEY, attempted INTEGER, pending INTEGER, snapshot TEXT)');
  const snapshot = { ...windows(20, 20), at: now - minute };
  old.prepare('INSERT INTO quota VALUES (?, ?, 0, ?)').run('openai-codex', now - minute, JSON.stringify(snapshot));
  old.close();
  await chmod(file, 0o600);
  let reads = 0;
  const shared = await createSharedQuotaReader(async () => { reads++; }, () => now)('openai-codex', {});
  assert.deepEqual([shared, reads], [snapshot, 0]);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  assert.ok(db.prepare('PRAGMA table_info(quota)').all().some(column => column.name === 'not_before'));
});

test('a 1-minute interval checked by a 60-second timer that fires a little early stays 1 minute', async () => {
  let clock = now, reads = 0;
  const service = quotaService(async () => { reads++; return { ...windows(90, 0), at: clock }; }, new Map(), { now: () => clock });
  await service.get('claude-code', {});
  clock += 59_500;
  await service.get('claude-code', {});
  assert.equal(reads, 2);
  clock += 58_000;
  await service.get('claude-code', {});
  assert.equal(reads, 2);
});

async function freshProfile(t) {
  const root = await mkdtemp(join(tmpdir(), 'pi-quota-refresh-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const before = process.env.PI_CODING_AGENT_DIR;
  t.after(() => { if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before; });
  process.env.PI_CODING_AGENT_DIR = root;
  return root;
}

test('the footer row marks age by the provider\'s own refresh interval', () => {
  const fg = (_colour, text) => text;
  const row = (provider, snapshot, ageMs) => renderQuotaRow(provider, { ...snapshot, at: now - ageMs }, now, fg, 80);
  const calm = windows(20, 20);
  assert.doesNotMatch(row('claude-code', calm, 4 * minute), /old/);
  assert.match(row('claude-code', calm, 4 * minute + 1), /4m old$/);
  assert.match(row('claude-code', windows(85, 0), 3 * minute + 1), /3m old$/);
  const monthly = { windows: [{ label: 'M', used: 40, resetAt: now + 9 * 24 * 60 * minute }] };
  assert.doesNotMatch(row('github-copilot', monthly, 16 * minute), /old/);
  assert.match(row('github-copilot', monthly, 17 * minute + 1), /17m old$/);
});

test('a session that lost the race to add the rate-limit column keeps using the cache', () => {
  let added = false;
  const db = {
    exec(sql) {
      if (!sql.startsWith('ALTER')) return;
      added = true; // The other session got there first.
      throw new Error('duplicate column name: not_before');
    },
    prepare: () => ({ all: () => [{ name: 'key' }, ...added ? [{ name: 'not_before' }] : []] }),
  };
  assert.doesNotThrow(() => openTable(db));
  const broken = { exec(sql) { if (sql.startsWith('ALTER')) throw new Error('disk I/O error'); }, prepare: () => ({ all: () => [] }) };
  assert.throws(() => openTable(broken), /disk I\/O error/);
});

test('a long-running session reads as soon as another session\'s rate limit ends', async t => {
  await freshProfile(t);
  let clock = now, reads = 0, limited = true;
  const read = async () => { reads++; if (limited) throw new QuotaReadFailure('HTTP 429', 6 * minute); return { ...windows(20, 20), at: clock }; };
  await createSharedQuotaReader(read, () => clock)('openai-codex', {});
  limited = false;
  const session = quotaService(createSharedQuotaReader(read, () => clock), new Map(), { now: () => clock });
  clock = now + 5 * minute;
  await session.get('openai-codex', {});
  assert.equal(reads, 1);
  clock = now + 6 * minute;
  await session.get('openai-codex', {});
  assert.equal(reads, 2, 'not a full interval after the blocked lookup');
});

test('a shared snapshot is read again at the same moment the shared cache allows it', async t => {
  await freshProfile(t);
  let clock = now, reads = 0;
  // 85% of the 5-hour window used: a 1-minute refresh interval, due 1 second early.
  const read = async () => { reads++; return { ...windows(85, 0), at: clock }; };
  await createSharedQuotaReader(read, () => clock)('claude-code', {});
  const session = quotaService(createSharedQuotaReader(read, () => clock), new Map(), { now: () => clock });
  clock = now + 30_000;
  assert.equal((await session.get('claude-code', {})).at, now);
  clock = now + 59_500;
  await session.get('claude-code', {});
  assert.equal(reads, 2);
});

test('a clock set back does not stretch a rate-limit wait', async () => {
  let clock = now, reads = 0;
  const read = async () => { reads++; if (reads === 1) throw new QuotaReadFailure('HTTP 429', 4 * minute); return windows(20, 20); };
  const service = quotaService(read, new Map(), { now: () => clock });
  await service.get('openai-codex', {});
  clock = now - 60 * minute;
  await service.get('openai-codex', {});
  assert.equal(reads, 2);
});
