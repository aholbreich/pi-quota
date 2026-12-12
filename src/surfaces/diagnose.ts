import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { gatewayNames, type GatewayKind } from '../core/gateway.ts';
import { formatDuration, snapshotAge } from '../core/format.ts';
import { readInThePast } from '../core/snapshot.ts';
import { detectSubscriptions, isSnapshotStale, type CustomProviderFacts, type LoginFacts } from '../providers/index.ts';
import type { CacheFacts } from '../runtime/disk-cache.ts';
import type { ReadAttempt } from '../runtime/diagnostics.ts';
import type { QuotaService } from '../runtime/quota-service.ts';

const catalog = detectSubscriptions();
type Entry = (typeof catalog)[number];
type Described<T> = T[] | undefined | 'unreadable';

/** Everything `/quota diagnose` reports on; each source returns allowlisted facts only. */
export interface DiagnoseSources {
  quota: Pick<QuotaService, 'get' | 'peek'>;
  connected(provider: string, ctx: ExtensionContext): Promise<boolean>;
  diagnostics: { readonly cache: CacheFacts | undefined; lastRead(provider: string): ReadAttempt | undefined };
  sqlite(): Promise<boolean>;
  logins(): Promise<Described<LoginFacts>>;
  customProviders(): Promise<Described<CustomProviderFacts>>;
  /** A gateway type recognised from real responses in this session. */
  seenGateway(provider: string): GatewayKind | undefined;
  versions: { pi: string; node: string; platform: string };
  now(): number;
}

async function connection(entry: Entry, sources: DiagnoseSources, ctx: ExtensionContext): Promise<string> {
  try {
    if (!await sources.connected(entry.provider, ctx)) return 'not connected';
  } catch {
    return 'credential unreadable';
  }
  // Read through the shared snapshot, so the refresh interval still applies.
  await sources.quota.get(entry.provider, ctx).catch(() => undefined);
  return 'connected';
}

function snapshotText(entry: Entry, sources: DiagnoseSources, now: number): string {
  const snapshot = sources.quota.peek(entry.provider);
  if (!snapshot) return 'no snapshot';
  if (!readInThePast(snapshot, now)) return 'snapshot time invalid';
  return `snapshot ${snapshotAge(now - snapshot.at)}, ${isSnapshotStale(entry.provider, snapshot, now) ? 'stale' : 'fresh'}`;
}

function ago(ms: number): string {
  return ms < 60_000 ? 'just now' : `${formatDuration(ms)} ago`;
}

async function subscriptionLine(entry: Entry, sources: DiagnoseSources, ctx: ExtensionContext): Promise<string> {
  const status = await connection(entry, sources, ctx);
  const now = sources.now();
  const attempt = sources.diagnostics.lastRead(entry.provider);
  const read = attempt ? `latest read ${ago(now - attempt.at)}: ${attempt.outcome}` : 'latest read: not attempted';
  return `  ${entry.name}: ${[status, read, snapshotText(entry, sources, now)].join('; ')}`;
}

function cacheHead(cache: CacheFacts | undefined): string {
  if (!cache) return 'Quota cache: not used yet';
  return cache.problem ? `Quota cache: ${cache.tier} (${cache.problem})` : `Quota cache: ${cache.tier}`;
}

function cacheLines(cache: CacheFacts | undefined, sqlite: boolean): string[] {
  const lines = [cacheHead(cache), `  SQLite: ${sqlite ? 'available' : 'unavailable'}`];
  for (const { tier, reason } of cache?.skipped ?? []) lines.push(`  ${tier} skipped: ${reason}`);
  if (cache?.groupWritable) lines.push('  warning: the Pi profile or a parent is group-writable');
  return lines;
}

function expiry(expiresAt: number | undefined, now: number): string[] {
  if (expiresAt === undefined) return [];
  return [expiresAt > now ? `expires in ${formatDuration(expiresAt - now)}` : `expired ${ago(now - expiresAt)}`];
}

function loginLine(login: LoginFacts, now: number): string {
  const refresh = login.refreshToken === undefined ? [] : [login.refreshToken ? 'refresh token stored' : 'no refresh token'];
  const facts = [login.kind, ...login.key ? [login.key] : [], ...expiry(login.expiresAt, now), ...refresh,
    ...login.issuer ? [`issuer ${login.issuer}`] : []];
  return `  ${login.provider}: ${facts.join(', ')}`;
}

function gatewayText(facts: CustomProviderFacts, seen: GatewayKind | undefined): string {
  if (facts.local) return 'local model server';
  if (facts.gateway) return `gateway ${gatewayNames[facts.gateway.kind]} (${facts.gateway.reason})`;
  return seen ? `gateway ${gatewayNames[seen]} (seen in a response)` : 'gateway unknown';
}

function customProviderLine(facts: CustomProviderFacts, seen: GatewayKind | undefined): string {
  const parts = [facts.host ? `host ${facts.host}` : 'no valid host', ...facts.api ? [`api ${facts.api}`] : [],
    `${facts.models} ${facts.models === 1 ? 'model' : 'models'}`,
    facts.headers.length ? `headers ${facts.headers.join(', ')}` : 'no headers', facts.key, gatewayText(facts, seen)];
  return `  ${facts.provider}: ${parts.join(', ')}`;
}

function section<T>(title: string, described: Described<T>, line: (item: T) => string): string[] {
  if (described === 'unreadable') return [`${title}: unreadable`];
  return described?.length ? [`${title}:`, ...described.map(line)] : [`${title}: none`];
}

/**
 * A paste-safe report of every step of reading quota. It contains no keys, tokens, account names,
 * paths, full addresses, error messages or provider replies.
 */
export async function renderDiagnosis(sources: DiagnoseSources, ctx: ExtensionContext): Promise<string> {
  const subscriptions = await Promise.all(catalog.map(entry => subscriptionLine(entry, sources, ctx)));
  const [sqlite, logins, custom] = await Promise.all([sources.sqlite(), sources.logins(), sources.customProviders()]);
  const now = sources.now();
  const { pi, node, platform } = sources.versions;
  return [
    'Quota diagnostics (no keys, tokens, account names or full addresses; safe to share)',
    `Pi ${pi}, Node ${node}, ${platform}`,
    ...cacheLines(sources.diagnostics.cache, sqlite),
    'Subscriptions:', ...subscriptions,
    ...section('Stored logins', logins, login => loginLine(login, now)),
    ...section('Custom providers', custom, facts => customProviderLine(facts, sources.seenGateway(facts.provider))),
  ].join('\n');
}
