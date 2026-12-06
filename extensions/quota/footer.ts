import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

interface UsageWindow {
  label: string;
  used: number;
  resetAt: number;
}

export interface Snapshot {
  at: number;
  windows?: UsageWindow[];
  balance?: { amount: number; currency: string };
}

type Colour = 'success' | 'warning' | 'error' | 'dim';
type Foreground = (color: Colour, s: string) => string;

const names = new Map([
  ['claude-code', 'Claude'],
  ['openai-codex', 'Codex'],
  ['github-copilot', 'Copilot'],
  ['xai', 'Grok'],
  ['deepseek', 'DeepSeek'],
]);
const minute = 60_000;
const barWidth = 8;
const staleAfter = 5 * minute;

function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / minute));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return `${days}d${hours % 24 ? ` ${hours % 24}h` : ''}`;
  if (hours) return `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
  return `${minutes}m`;
}

function allowanceOf(window: UsageWindow): number {
  return Math.min(100, Math.max(0, window.used));
}

function colourOf(allowance: number): Colour {
  return allowance >= 90 ? 'error' : allowance >= 70 ? 'warning' : 'success';
}

function liveWindows(snapshot: Snapshot | undefined, now: number): UsageWindow[] {
  return (snapshot?.windows ?? []).filter(window => window.resetAt > now);
}

function renderWindow(window: UsageWindow, now: number, fg: Foreground): string {
  const allowance = allowanceOf(window);
  const color = colourOf(allowance);
  const filled = Math.round(allowance * barWidth / 100);
  const usedBar = filled ? fg(color, '━'.repeat(filled)) : '';
  const unusedBar = filled < barWidth ? fg('dim', '─'.repeat(barWidth - filled)) : '';
  const percentage = fg(color, `${Math.round(allowance)}%`);
  const reset = fg('dim', `⟳ ${duration(window.resetAt - now)}`);
  return `${window.label} ${usedBar}${unusedBar} ${percentage} ${reset}`;
}

function staleLabel(snapshot: Snapshot, now: number): string {
  const age = now - snapshot.at;
  return age > staleAfter ? `${duration(age)} old` : '';
}

/**
 * The full footer line: provider name followed by every live usage window with bar and reset,
 * or the account balance. Kept stable because callers show this as footer text.
 */
export function renderFooter(
  provider: string,
  snapshot: Snapshot | undefined,
  now: number,
  fg: Foreground,
): string {
  const name = names.get(provider);
  if (!name) return '';
  if (!snapshot) return `${name} quota unknown`;

  const { balance } = snapshot;
  const detail = balance
    ? `${balance.amount.toFixed(2)} ${balance.currency}`
    : liveWindows(snapshot, now).map(window => renderWindow(window, now, fg)).join('  ');
  const age = staleLabel(snapshot, now);
  return `${name} ${detail || 'quota unknown'}${age ? `  ${age}` : ''}`;
}

function* rowCandidates(
  provider: string,
  snapshot: Snapshot | undefined,
  now: number,
  fg: Foreground,
  columns: number,
): Iterable<string> {
  const age = snapshot ? staleLabel(snapshot, now) : '';
  const ageSuffix = age ? `  ${fg('dim', age)}` : '';
  const oldSuffix = age ? ` ${fg('dim', 'old')}` : '';
  const balance = snapshot?.balance;
  const windows = balance ? [] : liveWindows(snapshot, now);
  const amount = balance ? `${balance.amount.toFixed(2)} ${balance.currency}` : '';
  const full = windows.map(window => renderWindow(window, now, fg)).join('  ') || amount || 'quota unknown';
  yield `${provider} ${full}${ageSuffix}`;

  // Fit as many complete label/percentage pairs as possible before dropping any labels.
  // Within each tier keep the stale indicator ahead of the provider name.
  const percentages = windows.map(window => {
    const allowance = allowanceOf(window);
    return fg(colourOf(allowance), `${Math.round(allowance)}%`);
  });
  const compact = windows.map((window, i) => `${window.label} ${percentages[i]}`);
  const suffixes = age ? [ageSuffix, oldSuffix, ''] : [''];
  for (let count = Math.max(1, compact.length); count >= 1; count--) {
    const detail = compact.slice(0, count).join('  ') || amount || 'unknown';
    for (const suffix of suffixes) {
      yield `${provider} ${detail}${suffix}`;
      yield `${detail}${suffix}`;
    }
  }
  // A later window may still fit whole even if the first window does not.
  for (const detail of compact.slice(1)) {
    for (const suffix of suffixes) yield `${detail}${suffix}`;
  }
  for (const [i, text] of percentages.entries()) {
    for (const suffix of suffixes) {
      const labelColumns = columns - visibleWidth(` ${text}${suffix}`);
      if (labelColumns > visibleWidth('…')) {
        const label = truncateToWidth(windows[i].label, labelColumns, '…');
        yield `${label} ${text}${suffix}`;
      }
    }
  }
  for (const text of percentages) {
    for (const suffix of suffixes) yield `${text}${suffix}`;
  }
}

/**
 * One right-aligned quota row for a footer of `width` columns. On a narrow footer the usage bars,
 * reset countdowns and provider name are dropped before the window labels and percentages.
 */
export function renderQuotaRow(
  provider: string,
  snapshot: Snapshot | undefined,
  now: number,
  fg: (color: Colour | 'accent', s: string) => string,
  width: number,
): string {
  const name = names.get(provider);
  if (!name || !Number.isFinite(width) || width < 1) return '';

  const columns = Math.floor(width);
  for (const text of rowCandidates(fg('accent', name), snapshot, now, fg, columns)) {
    const remaining = columns - visibleWidth(text);
    if (remaining >= 0) return ' '.repeat(remaining) + text;
  }
  // Don't cut an amount or percentage into a misleading partial value.
  return ' '.repeat(columns - 1) + '…';
}
