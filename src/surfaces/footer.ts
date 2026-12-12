import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { formatDuration } from '../core/format.ts';
import type { Snapshot, UsageWindow } from '../core/snapshot.ts';
import { isSnapshotStale, providerById } from '../providers/index.ts';

type Colour = 'success' | 'warning' | 'error' | 'dim';
type Foreground = (color: Colour, s: string) => string;

const barWidth = 8;
const duration = (ms: number) => formatDuration(ms, '0m');

function allowanceOf(window: UsageWindow): number {
  return Math.min(100, Math.max(0, window.used));
}

function colourOf(allowance: number): Colour {
  if (allowance >= 90) return 'error';
  return allowance >= 70 ? 'warning' : 'success';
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

function staleLabel(provider: string, snapshot: Snapshot | undefined, now: number): string {
  return snapshot && isSnapshotStale(provider, snapshot, now) ? `${duration(now - snapshot.at)} old` : '';
}

function balanceOf(snapshot: Snapshot | undefined): string {
  const balance = snapshot?.balance;
  return balance ? `${balance.amount.toFixed(2)} ${balance.currency}` : '';
}

const prefixed = (prefix: string, text: string) => text && prefix + text;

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
  const name = providerById(provider)?.footerName;
  if (!name) return '';
  if (!snapshot) return `${name} quota unknown`;
  const detail = balanceOf(snapshot) || liveWindows(snapshot, now).map(window => renderWindow(window, now, fg)).join('  ');
  return `${name} ${detail || 'quota unknown'}${prefixed('  ', staleLabel(provider, snapshot, now))}`;
}

/** Everything a quota row can be built from, prepared once for all candidate widths. */
interface RowParts {
  provider: string;
  full: string;
  amount: string;
  labels: string[];
  percentages: string[];
  suffixes: string[];
}

/** `provider` is the Pi provider ID, which sets the refresh interval; `name` is what the row shows. */
function rowParts(provider: string, name: string, snapshot: Snapshot | undefined, now: number, fg: Foreground): RowParts {
  const age = staleLabel(provider, snapshot, now);
  const amount = balanceOf(snapshot);
  const windows = amount ? [] : liveWindows(snapshot, now);
  const ageSuffix = prefixed('  ', age && fg('dim', age));
  const full = windows.map(window => renderWindow(window, now, fg)).join('  ') || amount || 'quota unknown';
  return {
    provider: `${name} ${full}${ageSuffix}`,
    full,
    amount,
    labels: windows.map(window => window.label),
    percentages: windows.map(window => fg(colourOf(allowanceOf(window)), `${Math.round(allowanceOf(window))}%`)),
    suffixes: age ? [ageSuffix, ` ${fg('dim', 'old')}`, ''] : [''],
  };
}

// Fit as many complete label/percentage pairs as possible before dropping any labels.
// Within each tier keep the stale indicator ahead of the provider name.
function* compactRows(provider: string, parts: RowParts): Iterable<string> {
  const compact = parts.labels.map((label, i) => `${label} ${parts.percentages[i]}`);
  for (let count = Math.max(1, compact.length); count >= 1; count--) {
    const detail = compact.slice(0, count).join('  ') || parts.amount || 'unknown';
    for (const suffix of parts.suffixes) {
      yield `${provider} ${detail}${suffix}`;
      yield `${detail}${suffix}`;
    }
  }
  // A later window may still fit whole even if the first window does not.
  for (const detail of compact.slice(1)) {
    for (const suffix of parts.suffixes) yield `${detail}${suffix}`;
  }
}

function* truncatedLabelRows(parts: RowParts, columns: number): Iterable<string> {
  for (const [i, text] of parts.percentages.entries()) {
    for (const suffix of parts.suffixes) {
      const labelColumns = columns - visibleWidth(` ${text}${suffix}`);
      if (labelColumns > visibleWidth('…')) yield `${truncateToWidth(parts.labels[i] ?? '', labelColumns, '…')} ${text}${suffix}`;
    }
  }
  for (const text of parts.percentages) {
    for (const suffix of parts.suffixes) yield `${text}${suffix}`;
  }
}

function* rowCandidates(provider: string, parts: RowParts, columns: number): Iterable<string> {
  yield parts.provider;
  yield* compactRows(provider, parts);
  yield* truncatedLabelRows(parts, columns);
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
  const name = providerById(provider)?.footerName;
  if (!name || !Number.isFinite(width) || width < 1) return '';

  const columns = Math.floor(width);
  const styledName = fg('accent', name);
  for (const text of rowCandidates(styledName, rowParts(provider, styledName, snapshot, now, fg), columns)) {
    const remaining = columns - visibleWidth(text);
    if (remaining >= 0) return ' '.repeat(remaining) + text;
  }
  // Don't cut an amount or percentage into a misleading partial value.
  return ' '.repeat(columns - 1) + '…';
}
