import type { ExtensionAPI, ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { isLocalModel, type RouterReachability } from '../core/local-model.ts';
import { providers } from '../providers/index.ts';
import { probeInterval } from '../runtime/local-probe.ts';
import type { QuotaService } from '../runtime/quota-service.ts';
import type { Probe, WatchedRouter } from '../runtime/router-reachability.ts';
import { renderQuotaRow } from './footer.ts';
import { createModelFooter } from './model-footer.ts';
import { renderRouterRow } from './router-row.ts';

type Model = NonNullable<ExtensionContext['model']>;
interface FooterRouter { model: Model; controller: AbortController; status: RouterReachability; pending: boolean }
interface Active { provider: string; ctx: ExtensionContext; router?: FooterRouter }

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
    const repaint = () => tui.requestRender();
    setRepaint(repaint);
    const footer = createModelFooter(ctx, pi, theme, data, width => renderRow(width, theme), repaint);
    return { render: width => footer.render(width), invalidate: () => footer.invalidate(),
      dispose() { footer.dispose(); setRepaint(undefined); } };
  });
}

/**
 * The footer for the selected model: its quota row, or the reachability of its local router.
 * Pi calls `start`, `select` and `stop` from the session and model events.
 */
export function createFooter(pi: ExtensionAPI, quota: Pick<QuotaService, 'get' | 'peek'>, probe: Probe) {
  let active: Active | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let repaint: (() => void) | undefined;
  const quotaFor = () => active && supported.has(active.provider) ? active.provider : undefined;

  async function watchRouter(router: FooterRouter) {
    if (await probeRouter(router, probe) && active?.router === router) repaint?.();
  }

  async function readQuota() {
    const provider = quotaFor();
    if (!active || !provider) return;
    await quota.get(provider, active.ctx);
    if (active?.provider === provider) repaint?.();
  }

  async function update() {
    repaint?.();
    const router = active?.router;
    await (router ? watchRouter(router) : readQuota());
  }

  function renderRow(width: number, theme: Theme): string {
    const fg = (colour: Parameters<Theme['fg']>[0], text: string) => theme.fg(colour, text);
    if (active?.router) return renderRouterRow(active.router.status, fg, width, active.provider);
    const provider = quotaFor();
    return provider ? renderQuotaRow(provider, quota.peek(provider), Date.now(), fg, width) : '';
  }

  function select(model: ExtensionContext['model'], ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    active?.router?.controller.abort();
    active = { provider: model?.provider ?? '', ctx };
    // RPC exposes UI prompts but does not render a footer.
    if (ctx.mode === 'tui' && model && isLocalModel(model)) {
      active.router = { model, controller: new AbortController(), status: 'unknown', pending: false };
    }
    void update();
  }

  return {
    select,
    watchedRouter: (): WatchedRouter | undefined => active?.router,
    start(ctx: ExtensionContext) {
      if (!ctx.hasUI) return;
      installFooter(pi, ctx, renderRow, next => { repaint = next; });
      select(ctx.model, ctx);
      timer = setInterval(() => void update(), probeInterval).unref();
    },
    stop() {
      clearInterval(timer);
      active?.router?.controller.abort();
      if (repaint) active?.ctx.ui.setFooter(undefined);
      active = undefined;
    },
  };
}
