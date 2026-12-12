import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { isQuotaConnected } from './providers/index.ts';
import { createSharedQuotaReader } from './runtime/disk-cache.ts';
import { gatewayStatusReader, Gateways } from './runtime/gateways.ts';
import { probeLocalRouter } from './runtime/local-probe.ts';
import { quotaService, type Cache, type Reader } from './runtime/quota-service.ts';
import { createRouterReachability, type Probe } from './runtime/router-reachability.ts';
import { createFooter } from './surfaces/footer-lifecycle.ts';
import { registerQuotaCommand } from './surfaces/overview.ts';
import { registerQuotaStatus } from './surfaces/status-tool.ts';

/** Wire the footer, `/quota` and the quota status to one shared quota snapshot per provider. */
export function registerQuota(pi: ExtensionAPI, read?: Reader, cache: Cache = new Map(),
  probe: Probe = probeLocalRouter, gateways: Gateways = new Gateways()): void {
  let warn: ((message: string) => void) | undefined;
  const quota = quotaService(read ?? createSharedQuotaReader(undefined, undefined, { warn: message => {
    const notify = warn;
    warn = undefined;
    notify?.(message);
  } }), cache);
  const footer = createFooter(pi, quota, probe, gateways);
  const routers = createRouterReachability(probe, footer.watchedRouter);

  registerQuotaStatus(pi, quota.get, isQuotaConnected, { router: routers.read, gateway: gatewayStatusReader(gateways) });
  registerQuotaCommand(pi, quota, isQuotaConnected);

  pi.on('session_start', (_event, ctx) => {
    warn = ctx.hasUI ? message => ctx.ui.notify(message, 'warning') : undefined;
    footer.start(ctx);
  });
  pi.on('model_select', (event, ctx) => footer.select(event.model, ctx));
  pi.on('after_provider_response', (event, ctx) => {
    if (gateways.observe(ctx.model, event.status, event.headers)) footer.refresh();
  });
  pi.on('session_shutdown', () => {
    warn = undefined;
    footer.stop();
    routers.dispose();
  });
}

export default function quotaExtension(pi: ExtensionAPI): void {
  // Durable throttling across reloads and processes lives in the profile-scoped disk reader.
  registerQuota(pi);
}
