/** Pure helpers for `/quota diagnose`. Everything here turns secrets into allowlisted facts. */

/** Why the latest quota read of one provider ended the way it did. */
export type ReadOutcome =
  | 'success' | 'not connected' | 'credential not usable' | `HTTP ${number}` | 'timed out' | 'cancelled'
  | 'network failure' | 'unexpected reply' | 'no reading' | 'read by another Pi session'
  | 'another Pi session is reading' | 'recent read found no quota' | 'waiting after HTTP 429' | 'failed';

/** A quota read that failed for a known reason. Its message is the outcome and never contains reply data. */
export class QuotaReadFailure extends Error {
  readonly outcome: ReadOutcome;
  /** For HTTP 429: how long the provider asked to wait, in milliseconds, if it said. */
  readonly retryAfter: number | undefined;
  constructor(outcome: ReadOutcome, retryAfter?: number) {
    super(outcome);
    this.outcome = outcome;
    this.retryAfter = retryAfter;
  }
}

/** The rate limit an error stands for, with the wait the provider asked for; undefined for any other error. */
export function rateLimitOf(error: unknown): { retryAfter: number | undefined } | undefined {
  return error instanceof QuotaReadFailure && error.outcome === 'HTTP 429' ? { retryAfter: error.retryAfter } : undefined;
}

export function httpOutcome(status: number): ReadOutcome {
  return Number.isInteger(status) && status >= 100 && status <= 599 ? `HTTP ${status}` : 'unexpected reply';
}

const namedOutcomes = new Map<string, ReadOutcome>([
  ['TimeoutError', 'timed out'], ['AbortError', 'cancelled'], ['SyntaxError', 'unexpected reply'],
]);

/** Classify an error by its type only; its message and cause are never shown. */
export function outcomeOf(error: unknown): ReadOutcome {
  if (error instanceof QuotaReadFailure) return error.outcome;
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  const named = namedOutcomes.get(name);
  if (named) return named;
  // fetch() rejects with exactly this TypeError for DNS, TLS, refused connections and redirects.
  return error instanceof TypeError && error.message === 'fetch failed' ? 'network failure' : 'failed';
}

/** The claims of a JWT, read only and never verified; undefined when the text is not a JWT. */
function jwtClaims(token: string): Record<string, unknown> | undefined {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const claims: unknown = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return claims && typeof claims === 'object' && !Array.isArray(claims) ? claims as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

const hostname = /^[a-z0-9.-]{1,253}$/i;

/** Host name only: no scheme, port, path (e.g. a tenant ID), query or user info. */
export function hostOf(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  try {
    const host = new URL(url).hostname;
    return hostname.test(host) ? host : undefined;
  } catch {
    return undefined;
  }
}

export interface TokenFacts { expiresAt?: number; issuer?: string }

/** Expiry and issuer host of a JWT; no subject, audience, tenant or other claim. */
export function tokenFacts(token: unknown): TokenFacts {
  const claims = typeof token === 'string' ? jwtClaims(token) : undefined;
  const exp = claims?.['exp'];
  const issuer = hostOf(claims?.['iss']);
  return {
    ...typeof exp === 'number' && Number.isSafeInteger(exp) && exp > 0 ? { expiresAt: exp * 1000 } : {},
    ...issuer ? { issuer } : {},
  };
}

const safeName = /^[\w.+-]{1,64}$/;

/** A provider ID, header name or program name when it is a plain token; anything else is withheld. */
export function plainName(name: string): string | undefined {
  return safeName.test(name) ? name : undefined;
}

/** Shell syntax that makes the first word something other than the program, e.g. `TOKEN=x` or `<file`. */
const notAProgram = /[=<>$`;|&(){}\[\]*?~!#'"]/;

/**
 * The program a `!command` runs: its file name without directory or arguments, quoted or not.
 * Anything uncertain, such as a leading variable assignment or redirection, is withheld.
 */
function programName(command: string): string {
  const [, double, single, plain] = /^\s*(?:"([^"]*)"|'([^']*)'|(\S*))/.exec(command) ?? [];
  const word = double ?? single ?? plain ?? '';
  if (notAProgram.test(word)) return '(unnamed)';
  return plainName(word.split(/[\\/]/).pop() ?? '') ?? '(unnamed)';
}

const variableReference = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;

/**
 * Where a key in Pi's settings comes from, as Pi reads it: `!command`, `$NAME` or `${NAME}`, or a literal.
 * Shows a command's program name (never its path or arguments) and only whether a variable is set.
 */
export function keySource(config: unknown, isSet: (name: string) => boolean): string {
  if (typeof config !== 'string' || !config) return 'no key';
  if (config.startsWith('!')) return `key from command ${programName(config.slice(1))}`;
  const names = [...config.replace(/\$\$/g, '').matchAll(variableReference)].map(match => match[1] ?? match[2] ?? '');
  if (!names.length) return 'literal key';
  const described = names.map(name => `${name} (${isSet(name) ? 'set' : 'not set'})`);
  return `key from environment variable ${described.join(', ')}`;
}
