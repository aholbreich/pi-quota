import type { Snapshot, UsageWindow } from '../../snapshot.ts';

export function record(input: unknown): Record<string, unknown> | undefined {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input as Record<string, unknown>;
}

/** A value that is safe to put in an HTTP header: printable ASCII, no spaces. */
export function headerValue(input: unknown): string | undefined {
  if (typeof input === 'string' && /^[\x21-\x7e]+$/.test(input)) return input;
}

export function percent(input: unknown): number | undefined {
  if (typeof input === 'number' && input >= 0 && input <= 100) return input;
}

export function isoTime(input: unknown): number | undefined {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(input)) return;
  const at = Date.parse(input);
  if (Number.isFinite(at) && at > 0) return at;
}

export function epochSeconds(input: unknown): number | undefined {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input <= 0) return;
  const at = input * 1000;
  if (at <= 8.64e15) return at;
}

export function window(label: string, used: number | undefined, resetAt: number | undefined): UsageWindow | undefined {
  if (used !== undefined && resetAt !== undefined) return { label, used, resetAt };
}

export function snapshot(entries: (UsageWindow | undefined)[]): Snapshot | undefined {
  const windows = entries.filter(entry => entry !== undefined);
  if (windows.length) return { at: Date.now(), windows };
}
