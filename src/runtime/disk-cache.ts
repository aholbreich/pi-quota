import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { providerById, readQuota } from '../providers/index.ts';
import { directRead, readThrough } from './cache-reader.ts';
import type { Reader } from './quota-service.ts';

function errno(error: unknown, code: string) {
  return (error as NodeJS.ErrnoException | undefined)?.code === code;
}
const privateTo = (uid: number, info: { uid: number; mode: number }) => info.uid === uid && (info.mode & 0o077) === 0;

async function containsGit(dir: string) {
  try { await lstat(join(dir, '.git')); return true; }
  catch (error) {
    if (errno(error, 'ENOENT')) return false;
    throw error;
  }
}

function permittedMode(mode: number, advisory: boolean) {
  if (mode & 0o1000) return true; // e.g. /tmp; leaf directories have additional checks
  return (mode & (advisory ? 0o002 : 0o022)) === 0;
}

async function ancestry(dir: string, uid: number, warn?: () => void): Promise<void> {
  const info = await lstat(dir);
  if (!info.isDirectory() || ![uid, 0].includes(info.uid) || !permittedMode(info.mode, !!warn) || await containsGit(dir)) {
    throw new Error('Unusable cache ancestry');
  }
  if ((info.mode & 0o020) && !(info.mode & 0o1000)) warn?.();
  if (dirname(dir) !== dir) await ancestry(dirname(dir), uid, warn);
}

async function createUnlessExists(create: () => Promise<unknown>): Promise<void> {
  try { await create(); } catch (e) { if (!errno(e, 'EEXIST')) throw e; }
}

async function privateFile(dir: string, name: string, uid: number) {
  await createUnlessExists(() => mkdir(dir, { mode: 0o700 }));
  const parent = await lstat(dir);
  if (!parent.isDirectory() || !privateTo(uid, parent) || await containsGit(dir)) throw new Error('Unsafe cache directory');
  const file = join(dir, name);
  await createUnlessExists(async () => (await open(file, 'wx', 0o600)).close());
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || !privateTo(uid, info)) throw new Error('Unsafe cache file');
  return file;
}

async function profileFile(profile: string, uid: number, warn: () => void) {
  const dir = await realpath(profile);
  const info = await lstat(dir);
  if (info.uid !== uid || (info.mode & 0o002)) throw new Error('Unsafe profile');
  await ancestry(dir, uid, warn);
  return privateFile(join(dir, 'pi-quota-cache-v1'), 'quota.sqlite', uid);
}

function absolute(dir: string | undefined) {
  if (!dir || !isAbsolute(dir)) throw new Error('No absolute cache location');
  return dir;
}

async function userCache(dir: string, uid: number) {
  // A fresh home may not have .cache yet. Validate its parent before creating anything.
  try { await ancestry(dir, uid); } catch (error) {
    if (!errno(error, 'ENOENT')) throw error;
    await ancestry(dirname(dir), uid);
    await createUnlessExists(() => mkdir(dir, { mode: 0o700 }));
    await ancestry(dir, uid);
  }
  if ((await lstat(dir)).uid !== uid) throw new Error('Not user owned');
  return join(dir, 'pi-quota');
}

async function runtimeCache(uid: number) {
  const dir = absolute(process.env['XDG_RUNTIME_DIR']);
  await ancestry(dir, uid);
  if (!privateTo(uid, await lstat(dir))) throw new Error('Not a private runtime directory');
  return join(dir, 'pi-quota');
}

async function tempCache(dir: string, uid: number) {
  await ancestry(absolute(dir), uid);
  if (!((await lstat(dir)).mode & 0o1000)) throw new Error('Not a sticky temporary directory');
  return join(dir, `pi-quota-${uid}`);
}

function locations(profile: string, uid: number, warn: () => void, tmp: string) {
  const name = createHash('sha256').update(profile).digest('hex') + '.sqlite';
  return [
    () => profileFile(profile, uid, warn),
    async () => privateFile(await userCache(absolute(process.env['XDG_CACHE_HOME'] || join(homedir(), '.cache')), uid), name, uid),
    async () => privateFile(await runtimeCache(uid), name, uid),
    async () => privateFile(await tempCache(tmp, uid), name, uid),
  ];
}

const sqlite = async () => (await import('node:sqlite')).DatabaseSync;
interface Options { warn?: (message: string) => void; sqlite?: typeof sqlite; tmp?: string }

async function fromFile(Database: Awaited<ReturnType<typeof sqlite>>, path: string, request: Parameters<typeof readThrough>[1]) {
  const db = new Database(path);
  try { return await readThrough(db, request); }
  finally { try { db.close(); } catch { /* Never retry after a completed read. */ } }
}

/** No cache exception may cause a second live read or discard its result. */
export function createSharedQuotaReader(read: Reader = readQuota, now = Date.now, options: Options = {}): Reader {
  const warn = () => options.warn?.('Quota cache: the Pi profile or a parent is group-writable.');
  return async (id, ctx) => {
    const provider = providerById(id);
    if (!provider) return undefined;
    const uid = process.getuid?.();
    if (uid === undefined) return directRead(provider, read, ctx);
    try {
      const Database = await (options.sqlite ?? sqlite)();
      const profile = absolute(getAgentDir());
      const request = { provider, read, ctx, attempted: now() };
      for (const locate of locations(profile, uid, warn, options.tmp ?? '/tmp')) {
        try { return await fromFile(Database, await locate(), request); }
        catch { /* Try the next location, without exposing filesystem details. */ }
      }
    } catch { /* SQLite unavailable or no usable profile identity. */ }
    return directRead(provider, read, ctx);
  };
}
