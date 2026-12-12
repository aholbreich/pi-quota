import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A scenario's own Pi profile in a private temporary directory; Pi finds it through PI_CODING_AGENT_DIR. */
export interface ProfileWorld { profile?: string; oldProfile?: string }

export async function piProfile(world: ProfileWorld): Promise<string> {
  if (world.profile) return world.profile;
  const old = process.env['PI_CODING_AGENT_DIR'];
  if (old !== undefined) world.oldProfile = old;
  world.profile = await mkdtemp(join(tmpdir(), 'pi-quota-profile-'));
  process.env['PI_CODING_AGENT_DIR'] = world.profile;
  return world.profile;
}

export async function writeProfileFile(world: ProfileWorld, name: string, data: unknown): Promise<void> {
  await writeFile(join(await piProfile(world), name), JSON.stringify(data), { mode: 0o600 });
}

export async function removePiProfile(world: ProfileWorld): Promise<void> {
  if (!world.profile) return;
  if (world.oldProfile === undefined) delete process.env['PI_CODING_AGENT_DIR'];
  else process.env['PI_CODING_AGENT_DIR'] = world.oldProfile;
  await rm(world.profile, { recursive: true, force: true });
  delete world.profile;
}
