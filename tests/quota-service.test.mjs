import assert from 'node:assert/strict';
import test from 'node:test';
import { quotaService } from '../src/runtime/quota-service.ts';

test('footer and tool join one pending read and reuse its snapshot', async () => {
  let finish, calls = 0;
  const service = quotaService(async () => { calls++; return new Promise(r => { finish = r; }); });
  const footer = service.get('deepseek', {}), tool = service.get('deepseek', {});
  await Promise.resolve();
  const value = { at: Date.now(), balance: { amount: 1, currency: 'USD' } };
  finish(value);
  assert.equal(await footer, value);
  assert.equal(await tool, value);
  assert.equal(await service.get('deepseek', {}), value);
  assert.equal(service.peek('deepseek'), value);
  assert.equal(calls, 1);
});

test('failed reads are throttled too', async () => {
  let calls = 0;
  const service = quotaService(async () => { calls++; throw Error('private'); });
  assert.equal(await service.get('claude-code', {}), undefined);
  assert.equal(await service.get('claude-code', {}), undefined);
  assert.equal(calls, 1);
});

test('the refresh interval and clock are injectable', async () => {
  let calls = 0, clock = 0;
  const service = quotaService(async () => { calls++; return { at: clock }; }, new Map(), { interval: 1000, now: () => clock });
  await service.get('deepseek', {});
  clock = 983;
  await service.get('deepseek', {});
  assert.equal(calls, 1);
  clock = 984; // 1 s of slack per minute of interval
  await service.get('deepseek', {});
  assert.equal(calls, 2);
});

test('a snapshot shared by another process is read again once it is older than the interval', async () => {
  // Session A read at minute 0; this session got that snapshot from the shared cache at minute 4.
  let clock = 4, calls = 0;
  const service = quotaService(async () => { calls++; return { at: calls === 1 ? 0 : clock }; }, new Map(),
    { interval: 5, now: () => clock });
  assert.equal((await service.get('claude-code', {})).at, 0);
  clock = 4.9;
  await service.get('claude-code', {});
  assert.equal(calls, 1, 'a snapshot within the interval is reused');
  clock = 6;
  assert.equal((await service.get('claude-code', {})).at, 6);
  assert.equal(calls, 2);
});
