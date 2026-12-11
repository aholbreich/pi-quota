import type { CatalogModel } from '../core/decide.ts';
import { isLocalModel, localHealthUrl, type RouterReachability, type ServedModel } from '../core/local-model.ts';
import { probeInterval } from './local-probe.ts';

export type Probe = (model: ServedModel, signal: AbortSignal) => Promise<RouterReachability>;
/** The router the footer is already watching, if any. */
export interface WatchedRouter { model: ServedModel; status: RouterReachability }
interface Reading { at: number; status: Promise<RouterReachability>; controller: AbortController }

const endpointOf = (model: ServedModel) => localHealthUrl(model)?.href;

/** The one endpoint to probe: the selected local model's, or the only one the models share. */
function pickEndpoint(models: readonly CatalogModel[], selected: ServedModel | undefined) {
  if (selected) {
    const endpoint = endpointOf(selected);
    return endpoint ? { endpoint, model: selected } : undefined;
  }
  // With no selected endpoint, don't guess between multiple routers for the same provider.
  const endpoints = new Map<string, ServedModel>();
  for (const model of models) {
    const endpoint = endpointOf(model);
    if (endpoint) endpoints.set(endpoint, model);
  }
  const [only, ...others] = endpoints;
  return only && !others.length ? { endpoint: only[0], model: only[1] } : undefined;
}

/** The selected model, when it is a local model of the provider being asked about. */
function selectedLocal(provider: string | undefined, current: ServedModel | undefined): ServedModel | undefined {
  return current && current.provider === provider && isLocalModel(current) ? current : undefined;
}

/** The footer's reading, when it watches the selected model's endpoint. */
function footerReading(selected: ServedModel | undefined, footer: WatchedRouter | undefined) {
  if (!selected || !footer || footer.model.provider !== selected.provider) return undefined;
  return endpointOf(footer.model) === endpointOf(selected) ? footer.status : undefined;
}

/** One probe per endpoint and minute; older probes are cancelled and forgotten. */
function createProbeCache(probe: Probe, now: () => number) {
  const readings = new Map<string, Reading>();
  const forgetOld = (at: number) => {
    for (const [endpoint, reading] of readings) {
      if (at >= reading.at && at - reading.at < probeInterval) continue;
      reading.controller.abort();
      readings.delete(endpoint);
    }
  };
  return {
    probeOnce(endpoint: string, model: ServedModel): Promise<RouterReachability> {
      const at = now();
      forgetOld(at);
      const cached = readings.get(endpoint);
      if (cached) return cached.status;
      const controller = new AbortController();
      const status = Promise.resolve().then(() => probe(model, controller.signal)).catch(() => 'unknown' as const);
      readings.set(endpoint, { at, status, controller });
      return status;
    },
    dispose() {
      for (const reading of readings.values()) reading.controller.abort();
      readings.clear();
    },
  };
}

/** Router reachability for the quota status: reuses the footer's probe and probes each endpoint once a minute. */
export function createRouterReachability(probe: Probe, watched: () => WatchedRouter | undefined, now = Date.now) {
  const probes = createProbeCache(probe, now);
  async function read(models: readonly CatalogModel[], ctx: { model?: ServedModel | undefined },
    signal?: AbortSignal): Promise<RouterReachability> {
    if (signal?.aborted) return 'unknown';
    const selected = selectedLocal(models[0]?.provider, ctx.model);
    const reused = footerReading(selected, watched());
    if (reused) return reused;
    const target = pickEndpoint(models, selected);
    return target ? probes.probeOnce(target.endpoint, target.model) : 'unknown';
  }
  return { read, dispose: () => probes.dispose() };
}
