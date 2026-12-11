import type { Snapshot, UsageWindow } from '../../core/snapshot.ts';

const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const printableAscii = /^[\x21-\x7e]+$/;
const latestTime = 8.64e15;

export function record(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
}

/** A value that is safe to put in an HTTP header: printable ASCII, no spaces. */
export function headerValue(input: unknown): string | undefined {
  return typeof input === 'string' && printableAscii.test(input) ? input : undefined;
}

export function percent(input: unknown): number | undefined {
  return typeof input === 'number' && input >= 0 && input <= 100 ? input : undefined;
}

export function isoTime(input: unknown): number | undefined {
  if (typeof input !== 'string' || !isoTimestamp.test(input)) return undefined;
  const at = Date.parse(input);
  return Number.isFinite(at) && at > 0 ? at : undefined;
}

export function epochSeconds(input: unknown): number | undefined {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input <= 0) return undefined;
  const at = input * 1000;
  return at <= latestTime ? at : undefined;
}

/** True for a stored expiry time that is a real moment still ahead. */
export function notExpired(expires: unknown): boolean {
  return typeof expires === 'number' && Number.isFinite(expires) && expires > Date.now();
}

export function window(label: string, used: number | undefined, resetAt: number | undefined): UsageWindow | undefined {
  return used !== undefined && resetAt !== undefined ? { label, used, resetAt } : undefined;
}

export function snapshot(entries: (UsageWindow | undefined)[]): Snapshot | undefined {
  const windows = entries.filter(entry => entry !== undefined);
  return windows.length ? { at: Date.now(), windows } : undefined;
}
