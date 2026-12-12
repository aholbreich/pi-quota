import { VERSION } from '@earendil-works/pi-coding-agent';
import { attemptQuotaRead, describeCustomProviders, describeStoredLogins } from '../../../src/providers/index.ts';
import type { QuotaDiagnostics } from '../../../src/runtime/diagnostics.ts';
import type { QuotaService, Reader } from '../../../src/runtime/quota-service.ts';
import type { DiagnoseSources } from '../../../src/surfaces/diagnose.ts';

/** What diagnostics scenarios change about the machine. */
export interface DiagnosisWorld {
  sqliteUnavailable?: boolean;
  /** Providers whose quota read fails in a way the report cannot classify. */
  failed?: Set<string>;
  /** Providers read through their real quota reader, with Pi's stored login and a recorded answer. */
  live?: Set<string>;
}

/** Cache reader options for the scenario's machine. */
export function diagnosisWorld(world: DiagnosisWorld) {
  return world.sqliteUnavailable ? { sqlite: () => Promise.reject(new Error('No such built-in module: node:sqlite')) } : {};
}

/** Fixture reads, except for providers read live. */
export function liveRead(world: DiagnosisWorld, fixtureRead: (provider: string) => ReturnType<Reader>): Reader {
  return (provider, ctx) => world.live?.has(provider) ? attemptQuotaRead(provider, ctx) : fixtureRead(provider);
}

interface Parts {
  quota: Pick<QuotaService, 'get' | 'peek'>;
  connected(provider: string): Promise<boolean>;
  diagnostics: QuotaDiagnostics;
  now: number;
}

export function diagnosisSources(world: DiagnosisWorld, { quota, connected, diagnostics, now }: Parts): DiagnoseSources {
  return {
    quota, connected, diagnostics,
    sqlite: async () => !world.sqliteUnavailable,
    logins: describeStoredLogins,
    customProviders: describeCustomProviders,
    seenGateway: () => undefined,
    versions: { pi: VERSION, node: process.version, platform: `${process.platform} ${process.arch}` },
    now: () => now,
  };
}
