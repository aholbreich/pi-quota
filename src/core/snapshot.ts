/** One usage window of a quota snapshot. `used` is the used allowance in percent. */
export interface UsageWindow {
  label: string;
  used: number;
  resetAt: number;
}

/** The usage windows or the account balance read for one subscription at one moment. */
export interface Snapshot {
  at: number;
  windows?: UsageWindow[];
  balance?: { amount: number; currency: string };
}

/** A snapshot is stale once it missed its refresh: older than the refresh interval plus this grace. */
const staleGrace = 2 * 60_000;

/** Stale: older than `interval`, the provider's refresh interval in effect, plus the grace. */
export function isStale(snapshot: Snapshot, now: number, interval: number): boolean {
  return now - snapshot.at > interval + staleGrace;
}

/** A snapshot whose read time is a real moment that is not in the future. */
export function readInThePast(snapshot: Snapshot | undefined, now: number): snapshot is Snapshot {
  return snapshot !== undefined && Number.isFinite(snapshot.at) && snapshot.at <= now;
}

export function isValidUsage(used: unknown): used is number {
  return typeof used === 'number' && Number.isFinite(used) && used >= 0 && used <= 100;
}

/** Windows with a valid used allowance and a reset time still ahead; the first window per label wins. */
export function liveWindows(snapshot: Snapshot, now: number): UsageWindow[] {
  const byLabel = new Map<string, UsageWindow>();
  for (const window of Array.isArray(snapshot.windows) ? snapshot.windows : []) {
    if (!window || byLabel.has(window.label) || !isValidUsage(window.used)) continue;
    if (Number.isFinite(window.resetAt) && window.resetAt > now) byLabel.set(window.label, window);
  }
  return [...byLabel.values()];
}

/** The account balance as text, e.g. "12.50 USD"; only currencies the providers are known to report. */
export function balanceText(snapshot: Snapshot): string | undefined {
  const { amount, currency } = snapshot.balance ?? {};
  if (amount !== undefined && Number.isFinite(amount) && (currency === 'USD' || currency === 'CNY')) {
    return `${amount.toFixed(2)} ${currency}`;
  }
  return undefined;
}
