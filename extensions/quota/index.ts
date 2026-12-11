import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { renderQuotaRow } from './footer.ts';
import { createModelFooter } from './model-footer.ts';
import { isLocalModel, localHealthUrl, probeLocalRouter, renderRouterRow, type RouterReachability } from './local-router.ts';
import { isQuotaConnected } from './quota-readers.ts';
import { readSharedQuota } from './disk-cache.ts';
import { quotaService, type Cache } from './quota-service.ts';
import type { CatalogModel } from './decide.ts';
import { registerQuotaStatus } from './status-tool.ts';
import { registerQuotaCommand } from './overview.ts';
import { detectSubscriptions } from './subscriptions.ts';

const supported = new Set<string>(detectSubscriptions(new Set()).map(entry => entry.provider));
const footerInterval = 60_000;
export function registerQuotaFooter(pi: ExtensionAPI, read = readSharedQuota, cache: Cache = new Map(),
  probe = probeLocalRouter) {
  const quota = quotaService(read, cache);
  let active: { provider: string; ctx: ExtensionContext; router?: {
    model: NonNullable<ExtensionContext['model']>; controller: AbortController;
    status: RouterReachability; pending: boolean;
  } } | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const toolProbes = new Map<string, { at: number; status: Promise<RouterReachability>; controller: AbortController }>();

  registerQuotaStatus(pi, quota.get, isQuotaConnected, { router: readRouter });
  registerQuotaCommand(pi, quota, isQuotaConnected);

  async function readRouter(models: readonly CatalogModel[], ctx: ExtensionContext, signal?: AbortSignal): Promise<RouterReachability> {
    if (signal?.aborted) return 'unknown';
    const provider = models[0]?.provider;
    const current = ctx.model;
    const selected = current && current.provider === provider && isLocalModel(current) ? current : undefined;
    const selectedEndpoint = selected && localHealthUrl(selected)?.href;
    const footerRouter = active?.router;
    if (selected && footerRouter?.model.provider === provider && localHealthUrl(footerRouter.model)?.href === selectedEndpoint) {
      return footerRouter.status;
    }
    // With no selected endpoint, don't guess between multiple routers for the same provider.
    const endpoints = new Map<string, CatalogModel>();
    for (const model of models) {
      const url = localHealthUrl(model);
      if (url) endpoints.set(url.href, model);
    }
    const endpoint = selected ? selectedEndpoint : endpoints.size === 1 ? endpoints.keys().next().value : undefined;
    const model = selected ?? (endpoint && endpoints.get(endpoint));
    if (!endpoint || !model) return 'unknown';
    const at = Date.now();
    for (const [key, reading] of toolProbes) {
      if (at < reading.at || at - reading.at >= footerInterval) {
        reading.controller.abort();
        toolProbes.delete(key);
      }
    }
    const cached = toolProbes.get(endpoint);
    if (cached) return cached.status;
    const controller = new AbortController();
    const status = Promise.resolve().then(() => probe(model, controller.signal)).catch(() => 'unknown' as const);
    toolProbes.set(endpoint, { at, status, controller });
    return status;
  }

  let repaint: (() => void) | undefined;
  const quotaFor = () => active && supported.has(active.provider) ? active.provider : undefined;

  async function update() {
    repaint?.();
    const router = active?.router;
    if (router) {
      if (router.pending) return;
      router.pending = true;
      try { router.status = await probe(router.model, router.controller.signal); }
      catch { router.status = 'unknown'; }
      finally { router.pending = false; }
      if (active?.router === router) repaint?.();
      return;
    }
    const provider = quotaFor();
    if (!active || !provider) return;
    const { ctx } = active;
    await quota.get(provider, ctx);
    if (active?.provider === provider) repaint?.();
  }

  // Install the footer once per session. Reinstalling on model changes would silently replace a footer
  // that another extension set later; Pi supports only one custom footer, and the latest one wins.
  function install(ctx: ExtensionContext) {
    ctx.ui.setFooter((tui, theme, data) => {
      repaint = () => tui.requestRender();
      const footer = createModelFooter(ctx, pi, theme, data, width => {
        if (active?.router) return renderRouterRow(active.router.status, (c, s) => theme.fg(c, s), width, active.provider);
        const provider = quotaFor();
        return provider
          ? renderQuotaRow(provider, quota.peek(provider), Date.now(), (c, s) => theme.fg(c, s), width)
          : '';
      }, repaint);
      return { render: width => footer.render(width), invalidate: () => footer.invalidate(),
        dispose() { footer.dispose(); repaint = undefined; } };
    });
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
  pi.on('session_start', (_event, ctx) => {
    if (!ctx.hasUI) return;
    install(ctx);
    select(ctx.model, ctx);
    timer = setInterval(() => void update(), footerInterval).unref();
  });
  pi.on('model_select', (event, ctx) => select(event.model, ctx));
  pi.on('session_shutdown', () => {
    clearInterval(timer);
    for (const reading of toolProbes.values()) reading.controller.abort();
    toolProbes.clear();
    active?.router?.controller.abort();
    if (repaint) active?.ctx.ui.setFooter(undefined);
    active = undefined;
  });
}

export default function quotaExtension(pi: ExtensionAPI) {
  // Durable throttling across reloads/processes lives in the profile-scoped disk reader.
  registerQuotaFooter(pi);
}
