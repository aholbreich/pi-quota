import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { alternatives, decide, type CatalogModel, type Verdict } from '../core/decide.ts';
import { formatDuration, plural, remainingAllowance, windowNames } from '../core/format.ts';
import { isLocalModel, type RouterReachability } from '../core/local-model.ts';
import { balanceText, liveWindows, readInThePast, type Snapshot } from '../core/snapshot.ts';
import { detectSubscriptions, isSnapshotStale, quotaCatalog } from '../providers/index.ts';

const catalog = detectSubscriptions();
type Entry = (typeof catalog)[number];
interface Reading { entry: Entry; disconnected?: boolean; snapshot?: Snapshot | undefined }
type Get = (provider: string, ctx: ExtensionContext) => Promise<Snapshot | undefined>;
type Connected = (provider: string, ctx: ExtensionContext) => Promise<boolean>;
type RouterReader = (models: readonly CatalogModel[], ctx: ExtensionContext, signal?: AbortSignal) => Promise<RouterReachability>;
type GatewayReader = (provider: string | undefined, ctx: ExtensionContext, signal?: AbortSignal) => Promise<string | undefined>;

const unknownQuota = 'quota unknown';

interface StatusOptions {
  now?: () => number;
  models?: (ctx: ExtensionContext) => readonly CatalogModel[];
  router?: RouterReader | undefined;
  gateway?: GatewayReader | undefined;
}

function windowsDetail(snapshot: Snapshot, now: number): string | undefined {
  const parts = liveWindows(snapshot, now).flatMap(({ label, used, resetAt }) => {
    const name = windowNames.get(label);
    return name ? [`${name}: ${remainingAllowance(used)} (resets in ${formatDuration(resetAt - now)})`] : [];
  });
  return parts.length ? parts.join('; ') : undefined;
}

function describe(entry: Entry, snapshot: Snapshot | undefined, now: number): string {
  if (!readInThePast(snapshot, now)) return unknownQuota;
  const detail = entry.kind === 'account balance' ? balanceText(snapshot) : windowsDetail(snapshot, now);
  const stale = isSnapshotStale(entry.provider, snapshot, now) ? ` [stale: ${formatDuration(now - snapshot.at)} old]` : '';
  return (detail ?? unknownQuota) + stale;
}

function reply(text: string) {
  return { content: [{ type: 'text' as const, text }], details: undefined };
}

/** The models to consider, including the selected local model when the catalog doesn't list it. */
function listedModels(models: NonNullable<StatusOptions['models']>, ctx: ExtensionContext, provider: string | undefined) {
  let listed: readonly CatalogModel[] = [];
  try { listed = models(ctx); } catch { /* An unavailable catalog does not affect quota readings. */ }
  if (provider !== undefined) listed = listed.filter(model => model.provider === provider);
  const current = ctx.model;
  if (!current || !isLocalModel(current) || (provider !== undefined && current.provider !== provider)) return listed;
  const known = listed.some(model => model.provider === current.provider && model.id === current.id && isLocalModel(model));
  return known ? listed : [...listed, current];
}

function localGroupsOf(listed: readonly CatalogModel[], provider: string | undefined): Map<string, CatalogModel[]> {
  const groups = new Map<string, CatalogModel[]>();
  for (const model of listed.filter(isLocalModel)) groups.set(model.provider, [...groups.get(model.provider) ?? [], model]);
  if (provider === 'llama.cpp' && !groups.has(provider)) groups.set(provider, []);
  return groups;
}

/** An explicit local-provider query must not use stored subscription credentials. */
function selectedEntries(provider: string | undefined, localGroups: ReadonlyMap<string, unknown>): readonly Entry[] {
  if (provider === undefined) return catalog;
  return localGroups.size ? [] : catalog.filter(entry => entry.provider === provider);
}

async function readEntry(entry: Entry, ctx: ExtensionContext, get: Get, connected: Connected): Promise<Reading> {
  try {
    if (!await connected(entry.provider, ctx)) return { entry, disconnected: true };
    return { entry, snapshot: await get(entry.provider, ctx) };
  } catch {
    return { entry }; // Credential and provider errors are private.
  }
}

function verdictText(verdict: Verdict, at: number): string {
  return verdict.status === 'exhausted' ? `exhausted (resets in ${formatDuration(verdict.resetAt - at)})` : verdict.status;
}

function readingLine({ entry, disconnected, snapshot }: Reading, at: number, overview: boolean, verdicts: Map<string, Verdict>) {
  if (disconnected) {
    const prefix = entry.kind === 'subscription' ? 'unknown; ' : '';
    return overview ? undefined : `${entry.name}: ${prefix}not connected`;
  }
  const detail = describe(entry, snapshot, at);
  if (entry.kind === 'account balance') return `${entry.name}: ${detail}`;
  const verdict = decide(entry.provider, snapshot, at, quotaCatalog);
  verdicts.set(entry.provider, verdict);
  const suffix = detail === unknownQuota ? '' : `; ${detail}`;
  return `${entry.name}: ${verdictText(verdict, at)}${suffix}`;
}

function alternativeLines(choices: ReturnType<typeof alternatives>): string[] {
  const lines: string[] = [];
  if (choices.local.length) lines.push(`Local candidates: ${choices.local.join(', ')}`);
  // Model IDs come from Pi itself (`pi --list-models <provider>`); this line only says which are usable.
  const usable = choices.subscription.map(({ provider, models }) => {
    const name = catalog.find(entry => entry.provider === provider)?.name ?? provider;
    return `${name} (${provider}, ${plural(models.length, 'model')})`;
  });
  if (usable.length) lines.push(`Usable subscription alternatives: ${usable.join(', ')}`);
  return lines;
}

/** Where the quota status reads from: the shared quota service, credential discovery and the options. */
interface Sources extends StatusOptions { get: Get; connected: Connected }

/** The overview asks about the selected model; a named provider only when it is no subscription or local model. */
async function readGateway(reader: GatewayReader | undefined, provider: string | undefined, ctx: ExtensionContext,
  signal: AbortSignal | undefined, handled: boolean): Promise<string[]> {
  if (provider !== undefined && handled) return [];
  try {
    const line = await reader?.(provider, ctx, signal);
    return line ? [line] : [];
  } catch {
    return []; // Gateway failures are unknown and private.
  }
}

async function quotaStatus(provider: string | undefined, ctx: ExtensionContext, signal: AbortSignal | undefined,
  { get, connected, now = Date.now, models = c => c.modelRegistry.getAvailable(), router, gateway }: Sources) {
  const overview = provider === undefined;
  const listed = listedModels(models, ctx, provider);
  const localGroups = localGroupsOf(listed, provider);
  const selected = selectedEntries(provider, localGroups);
  const handled = selected.length > 0 || localGroups.size > 0;
  const gatewayRead = readGateway(gateway, provider, ctx, signal, handled);
  if (!overview && !handled && !(await gatewayRead).length) return 'Quota status is not supported for the requested provider.';

  const readRouter = async (group: CatalogModel[]): Promise<RouterReachability> => {
    try { return await router?.(group, ctx, signal) ?? 'unknown'; } catch { return 'unknown'; }
  };
  const [readings, routers, gateways] = await Promise.all([
    Promise.all(selected.map(entry => readEntry(entry, ctx, get, connected))),
    Promise.all([...localGroups].map(async ([name, group]) => `${name} router: ${await readRouter(group)}`)),
    gatewayRead,
  ]);
  const at = now();
  const verdicts = new Map<string, Verdict>();
  const lines = readings.map(reading => readingLine(reading, at, overview, verdicts)).filter(line => line !== undefined);
  const choices = alternatives(overview ? listed : listed.filter(isLocalModel), verdicts, quotaCatalog);
  return [...lines, ...routers, ...gateways, ...alternativeLines(choices)].join('\n') || 'No connected quota providers found.';
}

const description = 'Check subscription usability, remaining allowance, reset times, account balances, local ' +
  'router reachability and company gateway status. The overview lists usable subscriptions and local candidates ' +
  'as alternatives.';

export function registerQuotaStatus(pi: ExtensionAPI, get: Get, connected: Connected, options: StatusOptions = {}): void {
  pi.registerTool({
    name: 'quota_status',
    label: 'Quota status',
    description,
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
      return reply(await quotaStatus(provider, ctx, signal, { ...options, get, connected }));
    },
  });
}
