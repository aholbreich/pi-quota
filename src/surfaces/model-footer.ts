import { sep } from 'node:path';
import type { ExtensionAPI, ExtensionContext, ReadonlyFooterDataProvider, SessionEntry, Theme } from '@earendil-works/pi-coding-agent';
import { type Component, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

type Usage = NonNullable<ReturnType<typeof usageOf>>;
interface Totals { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number }

function tokens(n: number): string {
  if (n < 1000) return String(n);
  const scale = n < 1_000_000 ? 1000 : 1_000_000;
  return (n / scale).toFixed(n < 10 * scale ? 1 : 0) + (scale === 1000 ? 'k' : 'M');
}

function usageOf(entry: SessionEntry) {
  if (entry.type === 'usage' || entry.type === 'compaction' || entry.type === 'branch_summary') return entry.usage;
  if (entry.type === 'message' && (entry.message.role === 'assistant' || entry.message.role === 'toolResult')) {
    return entry.message.usage;
  }
  return undefined;
}

function cacheHitOf(usage: Usage): number | undefined {
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
  return prompt ? usage.cacheRead * 100 / prompt : undefined;
}

function usageText({ input, output, cacheRead, cacheWrite, cost }: Totals, cacheHit: number | undefined): string {
  const parts: string[] = [];
  if (input) parts.push(`↑${tokens(input)}`);
  if (output) parts.push(`↓${tokens(output)}`);
  if (cacheRead) parts.push(`R${tokens(cacheRead)}`);
  if (cacheWrite) parts.push(`W${tokens(cacheWrite)}`);
  if ((cacheRead || cacheWrite) && cacheHit !== undefined) parts.push(`CH${cacheHit.toFixed(1)}%`);
  if (cost) parts.push(`$${cost.toFixed(3)}`);
  return parts.join(' ');
}

// Include usage across the whole session (including compacted and tool-attributed usage), like Pi.
function readStats(ctx: ExtensionContext) {
  const totals: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let cacheHit: number | undefined;
  for (const entry of ctx.sessionManager.getEntries()) {
    const usage = usageOf(entry);
    if (!usage) continue;
    totals.input += usage.input;
    totals.output += usage.output;
    totals.cacheRead += usage.cacheRead;
    totals.cacheWrite += usage.cacheWrite;
    totals.cost += usage.cost.total;
    if (entry.type === 'message' && entry.message.role === 'assistant') cacheHit = cacheHitOf(usage);
  }
  return { usage: usageText(totals, cacheHit), context: ctx.getContextUsage(), name: ctx.sessionManager.getSessionName() };
}

const singleLine = (text: string) => text.replace(/[\r\n\t]+/g, ' ').trim();

function modelLabel(model: ExtensionContext['model'], thinking: string): string {
  const id = model ? singleLine(model.id) : 'no-model';
  if (!model?.reasoning) return id;
  return `${id} • ${thinking === 'off' ? 'thinking off' : thinking}`;
}

interface ModelLine {
  width: number;
  stats: string;
  context: string;
  model: ExtensionContext['model'];
  thinking: string;
  showProvider: boolean;
  theme: Theme;
}

function modelLine({ width, stats, context, model, thinking, showProvider, theme }: ModelLine) {
  const id = model ? singleLine(model.id) : 'no-model';
  let right = modelLabel(model, thinking);
  let left = [stats && theme.fg('dim', stats), context].filter(Boolean).join(' ');
  const fits = (l: string, r: string) => visibleWidth(l) + (l ? 2 : 0) + visibleWidth(r) <= width;
  const withProvider = model && `(${singleLine(model.provider)}) ${right}`;
  if (showProvider && withProvider && fits(left, withProvider)) right = withProvider;
  // Keep the model above its quota. Give up the provider and less important stats before cutting the model ID.
  if (!fits(left, right)) left = context;
  if (!fits(left, right)) left = '';
  if (!fits(left, right)) right = truncateToWidth(id, width, '…');
  return left + ' '.repeat(width - visibleWidth(left) - visibleWidth(right)) + theme.fg('dim', right);
}

function locationLine(ctx: ExtensionContext, branch: string | null, name: string | undefined): string {
  let cwd = ctx.cwd;
  const home = process.env['HOME'] || process.env['USERPROFILE'];
  if (home && (cwd === home || cwd.startsWith(home + sep))) cwd = `~${cwd.slice(home.length)}`;
  const branchText = branch ? ` (${branch})` : '';
  const nameText = name ? ` • ${name}` : '';
  return singleLine(cwd + branchText + nameText);
}

function contextLevelColour(level: number): 'error' | 'warning' | 'dim' {
  if (level > 90) return 'error';
  return level > 70 ? 'warning' : 'dim';
}

function contextText(context: ReturnType<ExtensionContext['getContextUsage']>, model: ExtensionContext['model'], theme: Theme) {
  const window = context?.contextWindow ?? model?.contextWindow;
  if (!window) return '';
  const percent = context?.percent;
  const shown = percent == null ? '?' : `${percent.toFixed(1)}%`;
  return theme.fg(contextLevelColour(percent ?? 0), `${shown}/${tokens(window)}`);
}

// Pi's built-in footer puts extension statuses on one left-aligned row. The quota is right-aligned,
// so both share that row when they fit with a two-column gap; otherwise the quota keeps priority.
function statusRows(quota: string, data: ReadonlyFooterDataProvider, width: number): string[] {
  const statuses = [...data.getExtensionStatuses()].sort(([a], [b]) => a.localeCompare(b));
  const status = statuses.map(([, text]) => singleLine(text)).join(' ');
  const quotaWidth = visibleWidth(quota.replace(/^ +/, ''));
  if (quota && status && visibleWidth(status) + 2 + quotaWidth <= width) return [status + quota.slice(visibleWidth(status))];
  const rows: string[] = [];
  if (quota) rows.push(quota);
  if (status) rows.push(truncateToWidth(status, width, '…'));
  return rows;
}

/** What Pi passes to a footer factory. */
export interface FooterHost {
  tui: { requestRender(): void };
  theme: Theme;
  data: ReadonlyFooterDataProvider;
}

type Stats = ReturnType<typeof readStats>;

// Session entries are append-only; appending or navigating changes the leaf. Context also depends on the model.
function cachedStats(ctx: ExtensionContext): (model: ExtensionContext['model']) => Stats {
  let cached: { session: string; leaf: string | null; model: ExtensionContext['model']; stats: Stats } | undefined;
  return model => {
    const session = ctx.sessionManager.getSessionId(), leaf = ctx.sessionManager.getLeafId();
    if (!cached || cached.session !== session || cached.leaf !== leaf || cached.model !== model) {
      cached = { session, leaf, model, stats: readStats(ctx) };
    }
    return cached.stats;
  };
}

/** Pi's two footer lines (location, model and usage), followed by the quota row and extension statuses. */
export function createModelFooter(ctx: ExtensionContext, pi: ExtensionAPI, { tui, theme, data }: FooterHost,
  renderQuota: (width: number) => string): Component & { dispose(): void } {
  const unsubscribe = data.onBranchChange(() => tui.requestRender());
  const statsFor = cachedStats(ctx);
  return {
    dispose: unsubscribe,
    invalidate() {}, // Only session data is cached; styles and layout are rebuilt for each frame.
    render(width) {
      if (width < 1) return [];
      const model = ctx.model;
      const { name, context, usage } = statsFor(model);
      const thinking = model?.reasoning ? pi.getThinkingLevel() : '';
      const showProvider = data.getAvailableProviderCount() > 1;
      return [
        theme.fg('dim', truncateToWidth(locationLine(ctx, data.getGitBranch(), name), width, '…')),
        modelLine({ width, stats: usage, context: contextText(context, model, theme), model, thinking, showProvider, theme }),
        ...statusRows(renderQuota(width), data, width),
      ];
    },
  };
}
