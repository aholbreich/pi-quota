import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { localHealthUrl, type RouterReachability, type ServedModel } from '../core/local-model.ts';

/** How often the footer and the quota status probe a local router again. */
export const probeInterval = 60_000;

// Pi's global fetch dispatcher may use an environment proxy. Use direct, non-shared agents.
const httpAgent = new http.Agent();
const httpsAgent = new https.Agent();
const loopbackV4 = { address: '127.0.0.1', family: 4 };
const loopbackAddresses = [loopbackV4, { address: '::1', family: 6 }];
const lookupLoopback: LookupFunction = (_host, options, callback) => {
  const matches = loopbackAddresses.filter(({ family }) => !options.family || options.family === family);
  if (options.all) {
    callback(null, matches);
    return;
  }
  const first = matches[0] ?? loopbackV4;
  callback(null, first.address, first.family);
};

function healthStatus(url: URL, signal: AbortSignal): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const tls = url.protocol === 'https:';
    const transport = tls ? https : http;
    // Numeric loopback hosts skip lookup. Pin localhost to loopback instead of trusting DNS or hosts files.
    transport.get(url, {
      agent: tls ? httpsAgent : httpAgent, lookup: lookupLoopback,
      signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
    }, response => {
      resolve(response.statusCode);
      response.destroy();
    }).once('error', reject);
  });
}

// llama.cpp uses 503 for a reachable server that is not ready to serve inference.
const isAnswer = (status: number | undefined) => status !== undefined && ((status >= 200 && status < 300) || status === 503);

/** Probe the active model's catalog URL, without consulting or resolving any auth. */
export async function probeLocalRouter(model: ServedModel, signal: AbortSignal): Promise<RouterReachability> {
  const url = localHealthUrl(model);
  if (!url || signal.aborted) return 'unknown';
  try {
    const status = await healthStatus(url, signal);
    if (signal.aborted) return 'unknown';
    return isAnswer(status) ? 'reachable' : 'unknown';
  } catch {
    return signal.aborted ? 'unknown' : 'offline';
  }
}
