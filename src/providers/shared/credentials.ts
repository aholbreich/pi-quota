import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { record } from './parse.ts';

/** Read a JSON credential file. A missing file is no credential; any other failure throws. */
export async function readCredentialFile(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const contents = await readFile(path, 'utf8');
    const data = record(JSON.parse(contents.replace(/^\uFEFF/, '')));
    if (!data) throw new Error('Expected a credential record.');
    return data;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
}

/** The credential Pi stored for a provider. */
export async function readPiCredential(provider: string): Promise<Record<string, unknown> | undefined> {
  // The SDK's readStoredCredential collapses read and parse failures into missing credentials.
  const auth = await readCredentialFile(join(getAgentDir(), 'auth.json'));
  return record(auth?.[provider]);
}

/** A custom provider's entry in Pi's models.json, e.g. its apiKey setting. Never resolves anything. */
export async function readPiProviderConfig(provider: string): Promise<Record<string, unknown> | undefined> {
  const models = await readCredentialFile(join(getAgentDir(), 'models.json'));
  return record(record(models?.['providers'])?.[provider]);
}

const envName = /^[A-Za-z_]\w*/;
const wholeEnvName = /^[A-Za-z_]\w*$/;
interface TemplateStep { value: string | undefined; next: number }

function envValue(name: string): string | undefined {
  return process.env[name] || undefined;
}

/** One `$…` reference at `dollar`, as Pi reads it: `$$`, `$!`, `${NAME}` or `$NAME`; anything else is literal. */
function templateStep(config: string, dollar: number): TemplateStep {
  const next = config[dollar + 1];
  if (next === '$' || next === '!') return { value: next, next: dollar + 2 };
  if (next === '{') {
    const end = config.indexOf('}', dollar + 2);
    if (end < 0) return { value: '$', next: dollar + 1 };
    const name = config.slice(dollar + 2, end);
    return { value: wholeEnvName.test(name) ? envValue(name) : config.slice(dollar, end + 1), next: end + 1 };
  }
  const name = envName.exec(config.slice(dollar + 1))?.[0];
  return name ? { value: envValue(name), next: dollar + 1 + name.length } : { value: '$', next: dollar + 1 };
}

/**
 * Resolve a key or header value from Pi's settings the way Pi does (environment interpolation and escapes),
 * except that a `!command` is never run: it gives no value. A missing variable gives no value.
 */
export function resolveConfigText(config: string): string | undefined {
  if (config.startsWith('!')) return undefined;
  let resolved = '';
  let index = 0;
  while (index < config.length) {
    const dollar = config.indexOf('$', index);
    if (dollar < 0) return resolved + config.slice(index);
    const step = templateStep(config, dollar);
    if (step.value === undefined) return undefined;
    resolved += config.slice(index, dollar) + step.value;
    index = step.next;
  }
  return resolved;
}
