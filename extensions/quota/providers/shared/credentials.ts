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
