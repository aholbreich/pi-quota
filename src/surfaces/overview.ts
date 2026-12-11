import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { formatDuration, plural, remainingAllowance, windowNames } from '../core/format.ts';
import { balanceText, liveWindows, readInThePast, type Snapshot } from '../core/snapshot.ts';
import { detectSubscriptions } from '../providers/index.ts';
import type { QuotaService } from '../runtime/quota-service.ts';

const catalog = detectSubscriptions();
type Entry = (typeof catalog)[number];
const usage = 'Usage: /quota [refresh]';

export interface Reading { provider: string; connected: boolean; snapshot?: Snapshot | undefined }

/** "GitHub Copilot subscription" -> "GitHub Copilot" for lists and balance lines. */
function shortName(name: string): string {
  return name.replace(/ (subscription|account balance)$/, '');
}

function age(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 1) return 'just read';
  if (seconds < 60) return `${plural(seconds, 'second')} old`;
  return `${formatDuration(ms)} old`;
}

function windowLines(snapshot: Snapshot, now: number): string[] {
  // Labels come from a fixed list, so nothing from a provider reply is shown verbatim.
  return liveWindows(snapshot, now).flatMap(({ label, used, resetAt }) => {
    const name = windowNames.get(label);
    return name ? [`  ${name}: ${remainingAllowance(used)}, resets in ${formatDuration(resetAt - now)}`] : [];
  });
}

function entryLines(entry: Entry, snapshot: Snapshot | undefined, now: number): string[] {
  const valid = readInThePast(snapshot, now) ? snapshot : undefined;
  const note = valid ? `  (${age(now - valid.at)})` : '';
  if (entry.kind === 'account balance') {
    const amount = valid && balanceText(valid);
    return [`${shortName(entry.name)} balance ${amount ? amount + note : 'unknown'}`];
  }
  const windows = valid ? windowLines(valid, now) : [];
  return windows.length ? [entry.name + note, ...windows] : [entry.name, '  quota unknown'];
}

/** Plain-text overview of every subscription and balance, in catalog order. */
export function renderOverview(readings: readonly Reading[], now: number): string {
  const lines: string[] = [];
  const missing: string[] = [];
  for (const entry of catalog) {
    const reading = readings.find(candidate => candidate.provider === entry.provider);
    if (!reading) continue;
    if (reading.connected) lines.push(...entryLines(entry, reading.snapshot, now));
    else missing.push(shortName(entry.name));
  }
  if (missing.length) lines.push(`Not connected: ${missing.join(', ')}`);
  return lines.join('\n') || 'No quota providers found.';
}

type Connected = (provider: string, ctx: ExtensionContext) => Promise<boolean>;

async function readingOf(provider: string, refresh: boolean, ctx: ExtensionContext,
  quota: Pick<QuotaService, 'get' | 'peek'>, connected: Connected): Promise<Reading> {
  try {
    if (!await connected(provider, ctx)) return { provider, connected: false };
    const known = refresh ? undefined : quota.peek(provider);
    return { provider, connected: true, snapshot: known ?? await quota.get(provider, ctx) };
  } catch {
    return { provider, connected: true }; // Unknown, never "not connected"; errors stay private.
  }
}

/**
 * `/quota` shows what is known and reads only subscriptions without a snapshot yet.
 * `/quota refresh` reads every subscription whose snapshot is older than the refresh interval.
 */
export function registerQuotaCommand(
  pi: Pick<ExtensionAPI, 'registerCommand'>,
  quota: Pick<QuotaService, 'get' | 'peek'>,
  connected: Connected,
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
      const readings = await Promise.all(catalog.map(({ provider }) => readingOf(provider, action === 'refresh', ctx, quota, connected)));
      ctx.ui.notify(renderOverview(readings, now()), 'info');
    },
  });
}
