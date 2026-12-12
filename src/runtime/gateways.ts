import { getBuiltinProviders } from '@earendil-works/pi-ai/providers/all';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import {
  describeGateway, gatewayFromConfig, gatewayFromResponse, requestProblem, type GatewayReach, type GatewayView,
} from '../core/gateway.ts';
import { isLocalModel } from '../core/local-model.ts';
import { defaultRefreshInterval } from '../core/refresh.ts';
import {
  findGatewayCredential, probeGateway, providers, readLiteLLMKey, type GatewayCredential, type LiteLLMKey,
} from '../providers/index.ts';

/** The part of a Pi model that says where and how it is served. */
export interface GatewayModel { provider: string; baseUrl?: string; headers?: Record<string, string> | undefined }

/** Everything that reaches outside the process; tests replace these. */
export interface GatewayDeps {
  credential(provider: string): Promise<GatewayCredential | undefined>;
  probe(baseUrl: string): Promise<GatewayReach>;
  keyInfo(baseUrl: string, token: string): Promise<LiteLLMKey | undefined>;
  now?: () => number;
}

interface State { view: GatewayView; baseUrl: string; checkedAt?: number; dirty: boolean; pending?: Promise<void> | undefined }

const defaults: GatewayDeps = { credential: findGatewayCredential, probe: probeGateway, keyInfo: readLiteLLMKey };
const notGateways = new Set<string>([...getBuiltinProviders(), ...providers.map(provider => provider.id)]);

/** A custom provider served from somewhere else: not built into Pi, not a subscription, not a local model. */
export function isGatewayModel(model: GatewayModel | undefined): model is GatewayModel & { baseUrl: string } {
  return !!model?.baseUrl && !notGateways.has(model.provider) && !isLocalModel(model);
}

/** Resolves when the caller stops waiting; never for a caller without a signal. */
function stopped(signal: AbortSignal | undefined): Promise<void> {
  return new Promise(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
}

function headerNumber(headers: Record<string, string>, name: string): number | undefined {
  const value = Number(headers[name]);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Company gateways seen in this session, one state per provider, refreshed at most once per refresh interval. */
export class Gateways {
  private readonly states = new Map<string, State>();
  private readonly deps: GatewayDeps;
  readonly now: () => number;

  constructor(deps: GatewayDeps = defaults) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  view(provider: string): GatewayView | undefined {
    return this.states.get(provider)?.view;
  }

  /**
   * Check the gateway when its state is older than the refresh interval or something changed. The check is shared
   * by the footer and the quota status and bounded by its own timeouts; `signal` only stops this caller waiting,
   * so a cancelled caller never records the gateway as offline.
   */
  async refresh(model: GatewayModel | undefined, signal?: AbortSignal): Promise<GatewayView | undefined> {
    if (!isGatewayModel(model)) return undefined;
    const state = this.stateFor(model);
    await Promise.race([this.start(state), stopped(signal)]);
    return state.view;
  }

  /** Learn from a real model response. Returns true when the model is served by a company gateway. */
  observe(model: GatewayModel | undefined, status: number, headers: Record<string, string>): boolean {
    if (!isGatewayModel(model)) return false;
    const state = this.stateFor(model);
    const lower = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
    state.view.reach = 'reachable';
    state.view.problem = requestProblem(status);
    const spend = headerNumber(lower, 'x-litellm-key-spend');
    if (spend !== undefined && state.view.budget) state.view.budget.spend = spend;
    const kind = gatewayFromResponse(Object.keys(lower));
    if (!state.view.kind && kind) {
      state.view.kind = kind;
      state.dirty = true;
    }
    return true;
  }

  private stateFor(model: GatewayModel & { baseUrl: string }): State {
    const known = this.states.get(model.provider);
    if (known && known.baseUrl === model.baseUrl) return known;
    const kind = gatewayFromConfig(model.baseUrl, Object.keys(model.headers ?? {}));
    const state: State = { view: { provider: model.provider, kind, reach: 'unknown' }, baseUrl: model.baseUrl, dirty: true };
    this.states.set(model.provider, state);
    return state;
  }

  /** The running check, a new one when due, or nothing to wait for. */
  private start(state: State): Promise<void> | undefined {
    if (state.pending) return state.pending;
    const due = state.checkedAt === undefined || this.now() - state.checkedAt >= defaultRefreshInterval;
    if (!state.dirty && !due) return undefined;
    state.dirty = false;
    state.checkedAt = this.now();
    state.pending = this.check(state)
      .catch(() => { state.view.reach = 'unknown'; })
      .finally(() => { state.pending = undefined; });
    return state.pending;
  }

  private async check(state: State) {
    const { view } = state;
    const credential = this.deps.credential(view.provider).catch(() => undefined); // unreadable: validity unknown
    const [reach, found] = await Promise.all([this.deps.probe(state.baseUrl), credential]);
    view.reach = reach;
    view.key = found?.key;
    if (view.kind !== 'litellm' || !found?.token) return;
    const info = await this.deps.keyInfo(state.baseUrl, found.token);
    view.budget = info?.budget;
    if (!view.key && info?.expiresAt) view.key = { expiresAt: info.expiresAt, renewable: false };
  }
}

function availableModels(ctx: ExtensionContext): readonly GatewayModel[] {
  try { return ctx.modelRegistry.getAvailable(); } catch { return []; }
}

/**
 * The quota status line for a company gateway: the requested provider, or the selected model in the overview.
 * Undefined when the provider is not a company gateway.
 */
export function gatewayStatusReader(gateways: Gateways) {
  return async (provider: string | undefined, ctx: ExtensionContext, signal?: AbortSignal): Promise<string | undefined> => {
    const candidates = provider === undefined ? [ctx.model] : [ctx.model, ...availableModels(ctx)];
    const model = candidates.find(item => isGatewayModel(item) && (provider === undefined || item.provider === provider));
    const view = await gateways.refresh(model, signal);
    return view && describeGateway(view, gateways.now());
  };
}
