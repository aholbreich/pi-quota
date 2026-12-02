import assert from 'node:assert/strict';
import test from 'node:test';
import { quotaService } from '../extensions/quota/quota-service.ts';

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
