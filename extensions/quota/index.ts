import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { renderQuotaRow } from './footer.ts';
import { createModelFooter } from './model-footer.ts';
import { isQuotaConnected } from './quota-readers.ts';
import { readSharedQuota } from './disk-cache.ts';
import { quotaService, type Cache } from './quota-service.ts';
import { registerQuotaStatus } from './status-tool.ts';
import { detectSubscriptions } from './subscriptions.ts';

const supported = new Set<string>(detectSubscriptions(new Set()).map(entry => entry.provider));
export function registerQuotaFooter(pi: ExtensionAPI, read = readSharedQuota, cache: Cache = new Map()) {
  const quota = quotaService(read, cache);
  registerQuotaStatus(pi, quota.get, isQuotaConnected);
  let active: { provider: string; ctx: ExtensionContext } | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  let repaint: (() => void) | undefined;
  const quotaFor = () => active && supported.has(active.provider) ? active.provider : undefined;

  async function update() {
    repaint?.();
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
        const provider = quotaFor();
        return provider
          ? renderQuotaRow(provider, quota.peek(provider), Date.now(), (c, s) => theme.fg(c, s), width)
          : '';
      }, repaint);
      return { render: width => footer.render(width), invalidate: () => footer.invalidate(),
        dispose() { footer.dispose(); repaint = undefined; } };
    });
  }

  function select(provider: string | undefined, ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    active = { provider: provider ?? '', ctx };
    void update();
  }
  pi.on('session_start', (_event, ctx) => {
    if (!ctx.hasUI) return;
    install(ctx);
    select(ctx.model?.provider, ctx);
    timer = setInterval(() => void update(), 60_000).unref();
  });
  pi.on('model_select', (event, ctx) => select(event.model.provider, ctx));
  pi.on('session_shutdown', () => {
    clearInterval(timer);
    if (repaint) active?.ctx.ui.setFooter(undefined);
    active = undefined;
  });
}

export default function quotaExtension(pi: ExtensionAPI) {
  // Durable throttling across reloads/processes lives in the profile-scoped disk reader.
  registerQuotaFooter(pi);
}
