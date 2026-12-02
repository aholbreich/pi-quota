import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Snapshot } from './footer.ts';
import { detectSubscriptions } from './subscriptions.ts';

const catalog = detectSubscriptions(new Set());
type Entry = (typeof catalog)[number];
const minute = 60_000;
const staleAfter = 5 * minute;
const windowNames = new Map([['5h', '5-hour'], ['W', 'weekly'], ['M', 'monthly']]);

function duration(ms: number): string {
  const minutes = Math.floor(ms / minute);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return `${days}d${hours % 24 ? ` ${hours % 24}h` : ''}`;
  if (hours) return `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
  return minutes ? `${minutes}m` : '<1m';
}

function describe(entry: Entry, snapshot: Snapshot | undefined, now: number): string {
  const unknown = 'quota unknown';
  if (!snapshot || !Number.isFinite(snapshot.at)) return unknown;

  let detail: string | undefined;
  if (entry.kind === 'account balance') {
    const { amount, currency } = snapshot.balance ?? {};
    if (amount !== undefined && Number.isFinite(amount) && (currency === 'USD' || currency === 'CNY')) {
      detail = `${amount.toFixed(2)} ${currency}`;
    }
  } else {
    const windows = new Map<string, string>();
    for (const { label, used, resetAt } of snapshot.windows ?? []) {
      const name = windowNames.get(label);
      if (!name || windows.has(name) || !Number.isFinite(used) || used < 0 || used > 100 ||
          !Number.isFinite(resetAt) || resetAt <= now) continue;
      const remaining = 100 - used;
      const allowance = remaining === 0 ? 'exhausted'
        : `${remaining < 0.01 ? '<0.01' : Number(remaining.toFixed(2))}% left`;
      windows.set(name, `${name}: ${allowance} (resets in ${duration(resetAt - now)})`);
    }
    if (windows.size) detail = [...windows.values()].join('; ');
  }

  const age = now - snapshot.at;
  return `${detail ?? unknown}${age > staleAfter ? ` [stale: ${duration(age)} old]` : ''}`;
}

function reply(text: string) {
  return { content: [{ type: 'text' as const, text }], details: undefined };
}

export function registerQuotaStatus(
  pi: ExtensionAPI,
  get: (provider: string, ctx: ExtensionContext) => Promise<Snapshot | undefined>,
  connected: (provider: string, ctx: ExtensionContext) => Promise<boolean>,
): void {
  pi.registerTool({
    name: 'quota_status',
    label: 'Quota status',
    description: 'Check remaining allowance, reset times, and account balances for connected quota providers.',
    promptSnippet: 'Check remaining subscription allowance and account balances',
    promptGuidelines: ['Use quota_status before launching a subagent to check whether its subscription has allowance left.'],
    parameters: Type.Object({
      provider: Type.Optional(Type.String({
        description: `One of ${catalog.map(entry => entry.provider).join(', ')}. Omit to check all connected providers.`,
      })),
    }),
    async execute(_toolCallId, { provider }, _signal, _onUpdate, ctx) {
      const selected = provider === undefined ? catalog : catalog.filter(entry => entry.provider === provider);
      if (!selected.length) return reply('Quota status is not supported for the requested provider.');

      const lines = await Promise.all(selected.map(async entry => {
        try {
          if (!await connected(entry.provider, ctx)) {
            return provider === undefined ? undefined : `${entry.name}: not connected`;
          }
        } catch {
          // Discovery failed; report unknown even without a filter. Never echo credential errors.
          return `${entry.name}: quota unknown`;
        }
        try {
          const snapshot = await get(entry.provider, ctx);
          return `${entry.name}: ${describe(entry, snapshot, Date.now())}`;
        } catch {
          return `${entry.name}: quota unknown`;
        }
      }));
      return reply(lines.filter(line => line !== undefined).join('\n') || 'No connected quota providers found.');
    },
  });
}
