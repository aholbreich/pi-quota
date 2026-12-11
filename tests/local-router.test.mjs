import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import test from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { isLocalModel } from '../src/core/local-model.ts';
import { probeLocalRouter } from '../src/runtime/local-probe.ts';
import { renderRouterRow } from '../src/surfaces/router-row.ts';

const model = baseUrl => ({ provider: 'llama.cpp', baseUrl });
const signal = () => new AbortController().signal;

function mockGet(t, transport, handler) {
  return t.mock.method(transport, 'get', (_url, options, receive) => {
    const request = new EventEmitter();
    handler(options, receive, request);
    return request;
  });
}

test('the probe uses a direct agent and the public health endpoint without authentication', async t => {
  const destroy = t.mock.fn();
  const receiveOk = (_options, receive) => receive({ statusCode: 200, destroy });
  const requests = { 'http:': mockGet(t, http, receiveOk), 'https:': mockGet(t, https, receiveOk) };
  for (const [base, health] of [
    ['http://127.0.0.1:9931/v1', 'http://127.0.0.1:9931/v1/health'],
    ['https://localhost:3210/llama/v1/', 'https://localhost:3210/llama/v1/health'],
    ['http://[::1]:9931', 'http://[::1]:9931/health'],
  ]) {
    assert.equal(await probeLocalRouter(model(base), signal()), 'reachable');
    const { protocol } = new URL(base);
    const [url, options] = requests[protocol].mock.calls.at(-1).arguments;
    assert.equal(url.href, health);
    const transport = protocol === 'https:' ? https : http;
    assert.ok(options.agent instanceof transport.Agent);
    assert.notEqual(options.agent, transport.globalAgent);
    assert.equal(options.agent.options.proxyEnv, undefined);
    assert.equal(options.headers, undefined);
    assert.equal(options.auth, undefined);
    options.lookup('localhost', { all: true }, (error, addresses) => {
      assert.ifError(error);
      assert.deepEqual(addresses, [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }]);
    });
  }
  const custom = { provider: 'local-qwen4', baseUrl: 'http://127.42.0.1:8081/v1' };
  assert.equal(isLocalModel(custom), true);
  assert.equal(await probeLocalRouter(custom, signal()), 'reachable');
  assert.equal(requests['http:'].mock.calls.at(-1).arguments[0].href, 'http://127.42.0.1:8081/v1/health');
  assert.equal(destroy.mock.callCount(), 4);
});

test('missing or unsafe endpoints and nonlocal models are unknown without a request', async t => {
  const fail = () => { throw new Error('unexpected request'); };
  const plain = mockGet(t, http, fail);
  const tls = mockGet(t, https, fail);
  for (const base of [undefined, 'invalid', 'file:///health', 'https://router.example/v1', 'http://192.168.1.8:9931/v1',
    'http://localhost.attacker.invalid:9931/v1', 'http://127.0.0.1.example/v1',
    'http://user:secret@localhost/v1', 'http://localhost/v1?token=secret', 'http://localhost/v1#secret']) {
    assert.equal(await probeLocalRouter(model(base), signal()), 'unknown');
    const custom = { provider: 'local-qwen4', baseUrl: base };
    assert.equal(isLocalModel(custom), false);
    assert.equal(await probeLocalRouter(custom, signal()), 'unknown');
  }
  assert.equal(plain.mock.callCount() + tls.mock.callCount(), 0);
});

test('HTTP responses distinguish llama.cpp startup from ambiguous proxies; transport failures are offline', async t => {
  let status = 503;
  const get = mockGet(t, http, (_options, receive, request) => {
    if (status) receive({ statusCode: status, destroy() {} });
    else queueMicrotask(() => request.emit('error', new TypeError('private transport message')));
  });
  const local = model('http://127.0.0.1:9931/v1');
  assert.equal(await probeLocalRouter(local, signal()), 'reachable');
  for (status of [302, 401, 404, 500]) assert.equal(await probeLocalRouter(local, signal()), 'unknown');
  status = 0;
  assert.equal(await probeLocalRouter(local, signal()), 'offline');
  assert.equal(get.mock.callCount(), 6, 'the redirect did not cause another request');
});

test('the request uses a one-second deadline and can also be cancelled on selection changes', async t => {
  let deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', ms => { assert.equal(ms, 1000); return deadline.signal; });
  const get = mockGet(t, http, (options, _receive, request) => {
    options.signal.addEventListener('abort', () => request.emit('error', options.signal.reason), { once: true });
  });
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
  assert.equal(get.mock.callCount(), 2);
});

test('the indicator is right-aligned and fits even in narrow footers', () => {
  const style = (colour, text) => `\x1b[${colour === 'error' ? 31 : 39}m${text}\x1b[39m`;
  for (const width of [1, 6, 17, 25, 80]) assert.equal(visibleWidth(renderRouterRow('offline', style, width)), width);
  assert.equal(renderRouterRow('unknown', style, 0), '');
});
