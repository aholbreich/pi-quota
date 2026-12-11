import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { isQuotaConnected } from './providers/index.ts';
import { readSharedQuota } from './runtime/disk-cache.ts';
import { probeLocalRouter } from './runtime/local-probe.ts';
import { quotaService, type Cache, type Reader } from './runtime/quota-service.ts';
import { createRouterReachability, type Probe } from './runtime/router-reachability.ts';
import { createFooter } from './surfaces/footer-lifecycle.ts';
import { registerQuotaCommand } from './surfaces/overview.ts';
import { registerQuotaStatus } from './surfaces/status-tool.ts';

/** Wire the footer, `/quota` and the quota status to one shared quota snapshot per provider. */
export function registerQuota(pi: ExtensionAPI, read: Reader = readSharedQuota, cache: Cache = new Map(),
  probe: Probe = probeLocalRouter): void {
  const quota = quotaService(read, cache);
  const footer = createFooter(pi, quota, probe);
  const routers = createRouterReachability(probe, footer.watchedRouter);

  registerQuotaStatus(pi, quota.get, isQuotaConnected, { router: routers.read });
  registerQuotaCommand(pi, quota, isQuotaConnected);

  pi.on('session_start', (_event, ctx) => footer.start(ctx));
  pi.on('model_select', (event, ctx) => footer.select(event.model, ctx));
  pi.on('session_shutdown', () => {
    footer.stop();
    routers.dispose();
  });
}

export default function quotaExtension(pi: ExtensionAPI): void {
  // Durable throttling across reloads and processes lives in the profile-scoped disk reader.
  registerQuota(pi);
}
