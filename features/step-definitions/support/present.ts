import assert from 'node:assert/strict';

/** A table cell, list item or text part the scenario has to provide; fails the step with `what` otherwise. */
export function present<T>(value: T | undefined, what: string): T {
  assert.ok(value !== undefined, `missing ${what}`);
  return value;
}
