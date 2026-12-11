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
