const minute = 60_000;

/** Window labels a snapshot may carry, and how the quota status and `/quota` name them. */
export const windowNames: ReadonlyMap<string, string> = new Map([['5h', '5-hour'], ['W', 'weekly'], ['M', 'monthly']]);

/** "2d 3h", "4h 5m", "12m"; anything under a minute is `belowMinute`. */
export function formatDuration(ms: number, belowMinute = '<1m'): string {
  const minutes = Math.max(0, Math.floor(ms / minute));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return withRemainder(`${days}d`, hours % 24, 'h');
  if (hours) return withRemainder(`${hours}h`, minutes % 60, 'm');
  return minutes ? `${minutes}m` : belowMinute;
}

/** How old a quota snapshot is, e.g. "just read", "30 seconds old", "6m old". */
export function snapshotAge(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 1) return 'just read';
  if (seconds < 60) return `${plural(seconds, 'second')} old`;
  return `${formatDuration(ms)} old`;
}

function withRemainder(whole: string, remainder: number, unit: string): string {
  return remainder ? `${whole} ${remainder}${unit}` : whole;
}

/** Remaining allowance; never rounds a small remainder down to a misleading 0%. */
export function remainingAllowance(used: number): string {
  const remaining = 100 - used;
  const shown = remaining > 0 && remaining < 0.01 ? '<0.01' : String(Number(remaining.toFixed(2)));
  return `${shown}% left`;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
