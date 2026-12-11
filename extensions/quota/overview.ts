import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Snapshot } from './snapshot.ts';
import type { QuotaService } from './quota-service.ts';
import { quotaDuration, remainingAllowance, windowNames } from './status-tool.ts';
import { detectSubscriptions } from './subscriptions.ts';

const catalog = detectSubscriptions(new Set());
const usage = 'Usage: /quota [refresh]';

export interface Reading { provider: string; connected: boolean; snapshot?: Snapshot }

/** "GitHub Copilot subscription" -> "GitHub Copilot" for lists and balance lines. */
function shortName(name: string): string {
  return name.replace(/ (subscription|account balance)$/, '');
}

function age(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 1) return 'just read';
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'} old`;
  return `${quotaDuration(ms)} old`;
}

function balanceOf(snapshot: Snapshot): string | undefined {
  const { amount, currency } = snapshot.balance ?? {};
  if (amount !== undefined && Number.isFinite(amount) && (currency === 'USD' || currency === 'CNY')) {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function windowsOf(snapshot: Snapshot, now: number): string[] {
  const windows = new Map<string, string>();
  for (const window of Array.isArray(snapshot.windows) ? snapshot.windows : []) {
    if (!window) continue;
    // Labels come from a fixed list, so nothing from a provider reply is shown verbatim.
    const name = windowNames.get(window.label);
    const { used, resetAt } = window;
    if (!name || windows.has(name) || !Number.isFinite(used) || used < 0 || used > 100 ||
        !Number.isFinite(resetAt) || resetAt <= now) continue;
    windows.set(name, `  ${name}: ${remainingAllowance(used)}, resets in ${quotaDuration(resetAt - now)}`);
  }
  return [...windows.values()];
}

/** Plain-text overview of every subscription and balance, in catalog order. */
export function renderOverview(readings: readonly Reading[], now: number): string {
  const lines: string[] = [];
  const missing: string[] = [];
  for (const entry of catalog) {
    const reading = readings.find(reading => reading.provider === entry.provider);
    if (!reading) continue;
    if (!reading.connected) {
      missing.push(shortName(entry.name));
      continue;
    }
    const { snapshot } = reading;
    const valid = snapshot && Number.isFinite(snapshot.at) && snapshot.at <= now ? snapshot : undefined;
    const note = valid ? `  (${age(now - valid.at)})` : '';
    if (entry.kind === 'account balance') {
      const amount = valid && balanceOf(valid);
      lines.push(`${shortName(entry.name)} balance ${amount ? amount + note : 'unknown'}`);
      continue;
    }
    const windows = valid ? windowsOf(valid, now) : [];
    lines.push(`${entry.name}${windows.length ? note : ''}`, ...windows.length ? windows : ['  quota unknown']);
  }
  if (missing.length) lines.push(`Not connected: ${missing.join(', ')}`);
  return lines.join('\n') || 'No quota providers found.';
}

/**
 * `/quota` shows what is known and reads only subscriptions without a snapshot yet.
 * `/quota refresh` reads every subscription whose snapshot is older than the refresh interval.
 */
export function registerQuotaCommand(
  pi: Pick<ExtensionAPI, 'registerCommand'>,
  quota: Pick<QuotaService, 'get' | 'peek'>,
  connected: (provider: string, ctx: ExtensionContext) => Promise<boolean>,
  now: () => number = Date.now,
): void {
  pi.registerCommand('quota', {
    description: 'Show the quota of every subscription (refresh: re-read quota older than 5 minutes)',
    getArgumentCompletions: prefix => 'refresh'.startsWith(prefix.trim()) ? [{ value: 'refresh', label: 'refresh' }] : null,
    async handler(args, ctx) {
      // Without a UI there is nowhere to show the overview, so read nothing.
      if (!ctx.hasUI) return;
      const action = args.trim();
      if (action && action !== 'refresh') {
        ctx.ui.notify(usage, 'warning');
        return;
      }
      const readings = await Promise.all(catalog.map(async ({ provider }): Promise<Reading> => {
        try {
          if (!await connected(provider, ctx)) return { provider, connected: false };
          const known = action ? undefined : quota.peek(provider);
          return { provider, connected: true, snapshot: known ?? await quota.get(provider, ctx) };
        } catch {
          return { provider, connected: true }; // Unknown, never "not connected"; errors stay private.
        }
      }));
      ctx.ui.notify(renderOverview(readings, now()), 'info');
    },
  });
}
