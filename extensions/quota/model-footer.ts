import { sep } from 'node:path';
import type { ExtensionAPI, ExtensionContext, ReadonlyFooterDataProvider, SessionEntry, Theme } from '@earendil-works/pi-coding-agent';
import { type Component, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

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
}

// Include usage across the whole session (including compacted and tool-attributed usage), like Pi.
function readStats(ctx: ExtensionContext) {
  let input = 0, output = 0, cacheRead = 0, cacheWrite = 0, cost = 0;
  let cacheHit: number | undefined;
  for (const entry of ctx.sessionManager.getEntries()) {
    const usage = usageOf(entry);
    if (!usage) continue;
    input += usage.input;
    output += usage.output;
    cacheRead += usage.cacheRead;
    cacheWrite += usage.cacheWrite;
    cost += usage.cost.total;
    if (entry.type === 'message' && entry.message.role === 'assistant') {
      const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
      cacheHit = prompt ? usage.cacheRead * 100 / prompt : undefined;
    }
  }
  const parts = [];
  if (input) parts.push(`↑${tokens(input)}`);
  if (output) parts.push(`↓${tokens(output)}`);
  if (cacheRead) parts.push(`R${tokens(cacheRead)}`);
  if (cacheWrite) parts.push(`W${tokens(cacheWrite)}`);
  if ((cacheRead || cacheWrite) && cacheHit !== undefined) parts.push(`CH${cacheHit.toFixed(1)}%`);
  if (cost) parts.push(`$${cost.toFixed(3)}`);
  return { usage: parts.join(' '), context: ctx.getContextUsage(), name: ctx.sessionManager.getSessionName() };
}

const singleLine = (text: string) => text.replace(/[\r\n\t]+/g, ' ').trim();

function modelLine(width: number, stats: string, context: string, model: ExtensionContext['model'], thinking: string, showProvider: boolean, theme: Theme) {
  const id = model ? singleLine(model.id) : 'no-model';
  let right = model?.reasoning ? `${id} • ${thinking === 'off' ? 'thinking off' : thinking}` : id;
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

export function createModelFooter(
  ctx: ExtensionContext,
  pi: ExtensionAPI,
  theme: Theme,
  data: ReadonlyFooterDataProvider,
  renderQuota: (width: number) => string,
  requestRender: () => void,
): Component & { dispose(): void } {
  const unsubscribe = data.onBranchChange(requestRender);
  let cached: { session: string; leaf: string | null; model: ExtensionContext['model']; stats: ReturnType<typeof readStats> } | undefined;
  return {
    dispose: unsubscribe,
    invalidate() {}, // Only session data is cached; styles and layout are rebuilt for each frame.
    render(width) {
      if (width < 1) return [];
      const model = ctx.model;
      const session = ctx.sessionManager.getSessionId(), leaf = ctx.sessionManager.getLeafId();
      // Session entries are append-only; appending or navigating changes the leaf. Context also depends on the model.
      if (!cached || cached.session !== session || cached.leaf !== leaf || cached.model !== model) {
        cached = { session, leaf, model, stats: readStats(ctx) };
      }
      const { name, context, usage } = cached.stats;
      let cwd = ctx.cwd;
      const home = process.env.HOME || process.env.USERPROFILE;
      if (home && (cwd === home || cwd.startsWith(home + sep))) cwd = `~${cwd.slice(home.length)}`;
      const branch = data.getGitBranch();
      const location = singleLine(cwd + (branch ? ` (${branch})` : '') + (name ? ` • ${name}` : ''));
      const window = context?.contextWindow ?? model?.contextWindow;
      const percent = context?.percent;
      const contextText = window ? `${percent == null ? '?' : `${percent.toFixed(1)}%`}/${tokens(window)}` : '';
      const level = percent ?? 0;
      const lines = [
        theme.fg('dim', truncateToWidth(location, width, '…')),
        modelLine(width, usage, contextText && theme.fg(level > 90 ? 'error' : level > 70 ? 'warning' : 'dim', contextText),
          model, model?.reasoning ? pi.getThinkingLevel() : '', data.getAvailableProviderCount() > 1, theme),
      ];
      const quota = renderQuota(width);
      const statuses = [...data.getExtensionStatuses()].sort(([a], [b]) => a.localeCompare(b));
      const status = statuses.map(([, text]) => singleLine(text)).join(' ');
      // Pi's built-in footer puts extension statuses on one left-aligned row. The quota is right-aligned,
      // so both share that row when they fit with a two-column gap; otherwise the quota keeps priority.
      const quotaWidth = visibleWidth(quota.replace(/^ +/, ''));
      if (quota && status && visibleWidth(status) + 2 + quotaWidth <= width) {
        lines.push(status + quota.slice(visibleWidth(status)));
      } else {
        if (quota) lines.push(quota);
        if (status) lines.push(truncateToWidth(status, width, '…'));
      }
      return lines;
    },
  };
}
