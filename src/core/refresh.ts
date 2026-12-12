import { liveWindows, type Snapshot } from './snapshot.ts';

const minute = 60_000;

/** A refresh interval for a provider without its own, e.g. a company gateway. */
export const defaultRefreshInterval = 5 * minute;
/** The longest a rate-limited provider is left alone, whatever it asks for. */
export const maxBackoff = 30 * minute;

/** How often one provider is read: whole minutes, faster while a usage window is nearly used up. */
export interface RefreshPolicy {
  minutes: number;
  /** Read every minute while one of these windows has at least this used allowance (percent). */
  fast?: readonly { label: string; used: number }[];
}

/** The refresh interval in effect for a provider, given its latest snapshot. At least one minute. */
export function refreshIntervalOf(policy: RefreshPolicy | undefined, snapshot: Snapshot | undefined, now: number): number {
  const fast = snapshot && policy?.fast?.length && liveWindows(snapshot, now)
    .some(window => policy.fast?.some(({ label, used }) => window.label === label && window.used >= used));
  if (fast) return minute;
  const minutes = policy && Number.isFinite(policy.minutes) ? Math.max(1, Math.round(policy.minutes)) : 5;
  return minutes * minute;
}

/**
 * Whether a read is due after `elapsed` milliseconds. The footer checks on a 60-second timer that can
 * fire just before the minute is over by the wall clock; 1 second of slack per minute keeps a 1-minute
 * interval from becoming 2.
 */
export function isDue(elapsed: number, interval: number): boolean {
  return elapsed >= interval - interval / 60;
}

/** How long to leave a provider alone after it rate-limited a quota read. */
export function backoffAfterRateLimit(retryAfter: number | undefined, interval: number): number {
  const wait = retryAfter !== undefined && Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 * interval;
  return Math.min(maxBackoff, wait);
}
