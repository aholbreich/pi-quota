import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Snapshot } from './snapshot.ts';
import { alternatives, decide, quotaFreshFor, type CatalogModel, type Verdict } from './decide.ts';
import { isLocalModel, type RouterReachability } from './local-router.ts';
import { detectSubscriptions } from './subscriptions.ts';

const catalog = detectSubscriptions(new Set());
type Entry = (typeof catalog)[number];
const minute = 60_000;
export const windowNames = new Map([['5h', '5-hour'], ['W', 'weekly'], ['M', 'monthly']]);

export function quotaDuration(ms: number): string {
  const minutes = Math.floor(ms / minute);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return `${days}d${hours % 24 ? ` ${hours % 24}h` : ''}`;
  if (hours) return `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
  return minutes ? `${minutes}m` : '<1m';
}

/** Remaining allowance; never rounds a small remainder down to a misleading 0%. */
export function remainingAllowance(used: number): string {
  const remaining = 100 - used;
  return `${remaining > 0 && remaining < 0.01 ? '<0.01' : Number(remaining.toFixed(2))}% left`;
}

function describe(entry: Entry, snapshot: Snapshot | undefined, now: number): string {
  const unknown = 'quota unknown';
  if (!snapshot || !Number.isFinite(snapshot.at) || snapshot.at > now) return unknown;

  let detail: string | undefined;
  if (entry.kind === 'account balance') {
    const { amount, currency } = snapshot.balance ?? {};
    if (amount !== undefined && Number.isFinite(amount) && (currency === 'USD' || currency === 'CNY')) {
      detail = `${amount.toFixed(2)} ${currency}`;
    }
  } else {
    const windows = new Map<string, string>();
    for (const window of Array.isArray(snapshot.windows) ? snapshot.windows : []) {
      if (!window) continue;
      const { label, used, resetAt } = window;
      const name = windowNames.get(label);
      if (!name || windows.has(name) || !Number.isFinite(used) || used < 0 || used > 100 ||
          !Number.isFinite(resetAt) || resetAt <= now) continue;
      windows.set(name, `${name}: ${remainingAllowance(used)} (resets in ${quotaDuration(resetAt - now)})`);
    }
    if (windows.size) detail = [...windows.values()].join('; ');
  }

  const age = now - snapshot.at;
  return `${detail ?? unknown}${age > quotaFreshFor ? ` [stale: ${quotaDuration(age)} old]` : ''}`;
}

function reply(text: string) {
  return { content: [{ type: 'text' as const, text }], details: undefined };
}

interface StatusOptions {
  now?: () => number;
  models?: (ctx: ExtensionContext) => readonly CatalogModel[];
  router?: (models: readonly CatalogModel[], ctx: ExtensionContext, signal?: AbortSignal) => Promise<RouterReachability>;
}

export function registerQuotaStatus(
  pi: ExtensionAPI,
  get: (provider: string, ctx: ExtensionContext) => Promise<Snapshot | undefined>,
  connected: (provider: string, ctx: ExtensionContext) => Promise<boolean>,
  { now = Date.now, models = ctx => ctx.modelRegistry.getAvailable(), router }: StatusOptions = {},
): void {
  pi.registerTool({
    name: 'quota_status',
    label: 'Quota status',
    description: 'Check subscription usability, remaining allowance, reset times, account balances and local router reachability. The overview lists usable subscriptions and local candidates as alternatives.',
    promptSnippet: 'Check subscription usability and model alternatives',
    promptGuidelines: [
      'Use quota_status before launching a subagent to check whether its subscription has allowance left.',
      'When quota_status names a usable subscription alternative, run `pi --list-models <provider>` to get its model IDs.',
    ],
    parameters: Type.Object({
      provider: Type.Optional(Type.String({
        description: `A local provider or one of ${catalog.map(entry => entry.provider).join(', ')}. Omit for the overview and model alternatives.`,
      })),
    }),
    async execute(_toolCallId, { provider }, signal, _onUpdate, ctx) {
      const overview = provider === undefined;
      let listed: readonly CatalogModel[] = [];
      try { listed = models(ctx); } catch { /* An unavailable catalog does not affect quota readings. */ }
      if (!overview) listed = listed.filter(model => model.provider === provider);
      const current = ctx.model;
      if (current && (overview || current.provider === provider) && isLocalModel(current) &&
          !listed.some(model => model.provider === current.provider && model.id === current.id && isLocalModel(model))) {
        listed = [...listed, current];
      }
      const localGroups = new Map<string, CatalogModel[]>();
      for (const model of listed) {
        if (isLocalModel(model)) {
          const group = localGroups.get(model.provider) ?? [];
          group.push(model);
          localGroups.set(model.provider, group);
        }
      }
      if (provider === 'llama.cpp' && !localGroups.has(provider)) localGroups.set(provider, []);
      // An explicit local-provider query must not use stored subscription credentials.
      const selected = overview ? catalog : localGroups.size ? [] : catalog.filter(entry => entry.provider === provider);
      if (!overview && !selected.length && !localGroups.size) return reply('Quota status is not supported for the requested provider.');

      const readRouter = async (group: CatalogModel[]): Promise<RouterReachability> => {
        try { return await router?.(group, ctx, signal) ?? 'unknown'; }
        catch { return 'unknown'; }
      };
      const [readings, routers] = await Promise.all([
        Promise.all(selected.map(async entry => {
          try {
            if (!await connected(entry.provider, ctx)) return { entry, disconnected: true };
            return { entry, snapshot: await get(entry.provider, ctx) };
          } catch {
            return { entry }; // Credential and provider errors are private.
          }
        })),
        Promise.all([...localGroups].map(async ([name, group]) => `${name} router: ${await readRouter(group)}`)),
      ]);
      const at = now();
      const verdicts = new Map<string, Verdict>();
      const lines: string[] = [];
      for (const { entry, disconnected, snapshot } of readings) {
        if (disconnected) {
          if (!overview) lines.push(`${entry.name}: ${entry.kind === 'subscription' ? 'unknown; ' : ''}not connected`);
          continue;
        }
        const detail = describe(entry, snapshot, at);
        if (entry.kind === 'account balance') {
          lines.push(`${entry.name}: ${detail}`);
          continue;
        }
        const verdict = decide(entry.provider, snapshot, at);
        verdicts.set(entry.provider, verdict);
        const summary = verdict.status === 'exhausted'
          ? `exhausted (resets in ${quotaDuration(verdict.resetAt - at)})` : verdict.status;
        lines.push(`${entry.name}: ${summary}${detail === 'quota unknown' ? '' : `; ${detail}`}`);
      }
      const choices = alternatives(overview ? listed : listed.filter(isLocalModel), verdicts);
      lines.push(...routers);
      if (choices.local.length) lines.push(`Local candidates: ${choices.local.join(', ')}`);
      if (choices.subscription.length) {
        // Model IDs come from Pi itself (`pi --list-models <provider>`); this line only says which are usable.
        lines.push(`Usable subscription alternatives: ${choices.subscription.map(({ provider, models }) =>
          `${catalog.find(entry => entry.provider === provider)?.name ?? provider} (${provider}, ${models.length} model${models.length === 1 ? '' : 's'})`).join(', ')}`);
      }
      return reply(lines.join('\n') || 'No connected quota providers found.');
    },
  });
}
