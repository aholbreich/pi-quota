import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { probeLocalRouter, renderRouterRow } from '../extensions/quota/local-router.ts';

const model = baseUrl => ({ provider: 'llama.cpp', baseUrl });
const signal = () => new AbortController().signal;

test('the probe uses the configured chat base URL and public health endpoint without authentication', async t => {
  const cancel = t.mock.fn();
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, body: {
    cancel: async () => cancel(),
  } }));
  for (const [base, health] of [
    ['http://127.0.0.1:9931/v1', 'http://127.0.0.1:9931/v1/health'],
    ['https://localhost:3210/llama/v1/', 'https://localhost:3210/llama/v1/health'],
    ['http://[::1]:9931', 'http://[::1]:9931/health'],
  ]) {
    assert.equal(await probeLocalRouter(model(base), signal()), 'reachable');
    const [url, options] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url.href, health);
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers, undefined);
  }
  assert.equal(cancel.mock.callCount(), 3);
});

test('missing or unsafe endpoints and nonlocal models are unknown without a request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  for (const base of [undefined, 'invalid', 'file:///health', 'https://router.example/v1', 'http://192.168.1.8:9931/v1',
    'http://localhost.attacker.invalid:9931/v1', 'http://127.0.0.1.example/v1',
    'http://user:secret@localhost/v1', 'http://localhost/v1?token=secret', 'http://localhost/v1#secret']) {
    assert.equal(await probeLocalRouter(model(base), signal()), 'unknown');
  }
  assert.equal(await probeLocalRouter({ provider: 'openai-codex', baseUrl: 'http://localhost/v1' }, signal()), 'unknown');
  assert.equal(fetch.mock.callCount(), 0);
});

test('HTTP responses distinguish llama.cpp startup from ambiguous proxies; transport failures are offline', async t => {
  let status = 503;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!status) throw new TypeError('private transport message');
    return new Response(null, { status });
  });
  const local = model('http://127.0.0.1:9931/v1');
  assert.equal(await probeLocalRouter(local, signal()), 'reachable');
  for (status of [302, 401, 404, 500]) assert.equal(await probeLocalRouter(local, signal()), 'unknown');
  status = 0;
  assert.equal(await probeLocalRouter(local, signal()), 'offline');
});

test('the request uses a one-second deadline and can also be cancelled on selection changes', async t => {
  let deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', ms => { assert.equal(ms, 1000); return deadline.signal; });
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  }));
  const local = model('http://localhost:9931/v1');
  const timed = probeLocalRouter(local, signal());
  deadline.abort();
  assert.equal(await timed, 'offline');
  deadline = new AbortController();
  const selection = new AbortController();
  const cancelled = probeLocalRouter(local, selection.signal);
  selection.abort();
  assert.equal(await cancelled, 'unknown');
  assert.equal(await probeLocalRouter(local, selection.signal), 'unknown');
  assert.equal(fetch.mock.callCount(), 2);
});

test('the indicator is right-aligned and fits even in narrow footers', () => {
  const style = (colour, text) => `\x1b[${colour === 'error' ? 31 : 39}m${text}\x1b[39m`;
  for (const width of [1, 6, 17, 25, 80]) assert.equal(visibleWidth(renderRouterRow('offline', style, width)), width);
  assert.equal(renderRouterRow('unknown', style, 0), '');
});
