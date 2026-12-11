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

/** Router reachability for the quota status: reuses the footer's probe and probes each endpoint once a minute. */
export function createRouterReachability(probe: Probe, watched: () => WatchedRouter | undefined, now = Date.now) {
  const readings = new Map<string, Reading>();

  function forgetOld(at: number) {
    for (const [endpoint, reading] of readings) {
      if (at >= reading.at && at - reading.at < probeInterval) continue;
      reading.controller.abort();
      readings.delete(endpoint);
    }
  }

  function probeOnce(endpoint: string, model: ServedModel): Promise<RouterReachability> {
    const at = now();
    forgetOld(at);
    const cached = readings.get(endpoint);
    if (cached) return cached.status;
    const controller = new AbortController();
    const status = Promise.resolve().then(() => probe(model, controller.signal)).catch(() => 'unknown' as const);
    readings.set(endpoint, { at, status, controller });
    return status;
  }

  async function read(models: readonly CatalogModel[], ctx: { model?: ServedModel | undefined },
    signal?: AbortSignal): Promise<RouterReachability> {
    if (signal?.aborted) return 'unknown';
    const provider = models[0]?.provider;
    const current = ctx.model;
    const selected = current?.provider === provider && current && isLocalModel(current) ? current : undefined;
    const footer = watched();
    if (selected && footer && footer.model.provider === provider && endpointOf(footer.model) === endpointOf(selected)) {
      return footer.status;
    }
    const target = pickEndpoint(models, selected);
    return target ? probeOnce(target.endpoint, target.model) : 'unknown';
  }

  function dispose() {
    for (const reading of readings.values()) reading.controller.abort();
    readings.clear();
  }

  return { read, dispose };
}
