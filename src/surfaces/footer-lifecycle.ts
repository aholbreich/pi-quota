import type { ExtensionAPI, ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { isLocalModel, type RouterReachability } from '../core/local-model.ts';
import { providers } from '../providers/index.ts';
import { probeInterval } from '../runtime/local-probe.ts';
import { isGatewayModel, type Gateways } from '../runtime/gateways.ts';
import type { QuotaService } from '../runtime/quota-service.ts';
import type { Probe, WatchedRouter } from '../runtime/router-reachability.ts';
import { renderQuotaRow } from './footer.ts';
import { renderGatewayRow } from './gateway-row.ts';
import { createModelFooter } from './model-footer.ts';
import { renderRouterRow } from './router-row.ts';

type Model = NonNullable<ExtensionContext['model']>;
interface FooterRouter { model: Model; controller: AbortController; status: RouterReachability; pending: boolean }
interface FooterGateway { model: Model; controller: AbortController }
interface Active { provider: string; ctx: ExtensionContext; router?: FooterRouter; gateway?: FooterGateway }

const supported = new Set(providers.map(provider => provider.id));

/** Probe once at a time; a probe that fails is unknown, never offline. Returns false when one was running. */
async function probeRouter(router: FooterRouter, probe: Probe): Promise<boolean> {
  if (router.pending) return false;
  router.pending = true;
  try { router.status = await probe(router.model, router.controller.signal); }
  catch { router.status = 'unknown'; }
  finally { router.pending = false; }
  return true;
}

// Install the footer once per session. Reinstalling on model changes would silently replace a footer
// that another extension set later; Pi supports only one custom footer, and the latest one wins.
function installFooter(pi: ExtensionAPI, ctx: ExtensionContext, renderRow: (width: number, theme: Theme) => string,
  setRepaint: (repaint: (() => void) | undefined) => void) {
  ctx.ui.setFooter((tui, theme, data) => {
    setRepaint(() => tui.requestRender());
    const footer = createModelFooter(ctx, pi, { tui, theme, data }, width => renderRow(width, theme));
    return { render: width => footer.render(width), invalidate: () => footer.invalidate(),
      dispose() { footer.dispose(); setRepaint(undefined); } };
  });
}

/**
 * The footer for the selected model: its quota row, the reachability of its local router, or its company gateway.
 * Pi calls `start`, `select` and `stop` from the session and model events.
 */
class Footer {
  private active: Active | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private repaint: (() => void) | undefined;
  private readonly pi: ExtensionAPI;
  private readonly quota: Pick<QuotaService, 'get' | 'peek'>;
  private readonly probe: Probe;
  private readonly gateways: Gateways;

  constructor(pi: ExtensionAPI, quota: Pick<QuotaService, 'get' | 'peek'>, probe: Probe, gateways: Gateways) {
    this.pi = pi;
    this.quota = quota;
    this.probe = probe;
    this.gateways = gateways;
  }

  /** The router the footer watches, for the quota status to reuse. Safe to pass as a callback. */
  readonly watchedRouter = (): WatchedRouter | undefined => this.active?.router;

  start(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    installFooter(this.pi, ctx, (width, theme) => this.renderRow(width, theme), next => { this.repaint = next; });
    this.select(ctx.model, ctx);
    this.timer = setInterval(() => void this.update(), probeInterval).unref();
  }

  select(model: ExtensionContext['model'], ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    this.abort();
    this.active = { provider: model?.provider ?? '', ctx };
    // RPC exposes UI prompts but does not render a footer.
    if (ctx.mode === 'tui' && model && isLocalModel(model)) {
      this.active.router = { model, controller: new AbortController(), status: 'unknown', pending: false };
    } else if (ctx.mode === 'tui' && isGatewayModel(model)) {
      this.active.gateway = { model, controller: new AbortController() };
    }
    void this.update();
  }

  /** Something new is known about the selected model, e.g. from a provider response. */
  refresh() {
    void this.update();
  }

  stop() {
    clearInterval(this.timer);
    this.abort();
    if (this.repaint) this.active?.ctx.ui.setFooter(undefined);
    this.active = undefined;
  }

  private abort() {
    this.active?.router?.controller.abort();
    this.active?.gateway?.controller.abort();
  }

  private quotaProvider(): string | undefined {
    return this.active && supported.has(this.active.provider) ? this.active.provider : undefined;
  }

  private async update() {
    this.repaint?.();
    const { router, gateway } = this.active ?? {};
    if (router) await this.watchRouter(router);
    else if (gateway) await this.watchGateway(gateway);
    else await this.readQuota();
  }

  private async watchGateway(gateway: FooterGateway) {
    try { await this.gateways.refresh(gateway.model, gateway.controller.signal); } catch { /* stays unknown */ }
    if (this.active?.gateway === gateway) this.repaint?.();
  }

  private async watchRouter(router: FooterRouter) {
    if (await probeRouter(router, this.probe) && this.active?.router === router) this.repaint?.();
  }

  private async readQuota() {
    const provider = this.quotaProvider();
    if (!this.active || !provider) return;
    await this.quota.get(provider, this.active.ctx);
    if (this.active?.provider === provider) this.repaint?.();
  }

  private renderRow(width: number, theme: Theme): string {
    const fg = (colour: Parameters<Theme['fg']>[0], text: string) => theme.fg(colour, text);
    if (this.active?.router) return renderRouterRow(this.active.router.status, fg, width, this.active.provider);
    const gateway = this.active?.gateway && this.gateways.view(this.active.provider);
    if (gateway) return renderGatewayRow(gateway, this.gateways.now(), fg, width);
    const provider = this.quotaProvider();
    return provider ? renderQuotaRow(provider, this.quota.peek(provider), Date.now(), fg, width) : '';
  }
}

export function createFooter(pi: ExtensionAPI, quota: Pick<QuotaService, 'get' | 'peek'>, probe: Probe,
  gateways: Gateways): Footer {
  return new Footer(pi, quota, probe, gateways);
}
