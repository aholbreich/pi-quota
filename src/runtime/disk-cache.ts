import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { attemptQuotaRead, providerById } from '../providers/index.ts';
import { directRead, readThrough } from './cache-reader.ts';
import type { Reader } from './quota-service.ts';

function errno(error: unknown, code: string) {
  return (error as NodeJS.ErrnoException | undefined)?.code === code;
}
/** A cache location that cannot be used; the message is a fixed reason without paths. */
class CacheProblem extends Error {}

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
    throw new CacheProblem('a parent directory is not private or is in a git repository');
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
  if (!parent.isDirectory() || !privateTo(uid, parent) || await containsGit(dir)) throw new CacheProblem('cache directory is not private');
  const file = join(dir, name);
  await createUnlessExists(async () => (await open(file, 'wx', 0o600)).close());
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || !privateTo(uid, info)) throw new CacheProblem('cache file is not private');
  return file;
}

async function profileFile(profile: string, uid: number, warn: () => void) {
  const dir = await realpath(profile);
  const info = await lstat(dir);
  if (info.uid !== uid || (info.mode & 0o002)) throw new CacheProblem('profile is not private');
  await ancestry(dir, uid, warn);
  return privateFile(join(dir, 'pi-quota-cache-v1'), 'quota.sqlite', uid);
}

function absolute(dir: string | undefined) {
  if (!dir || !isAbsolute(dir)) throw new CacheProblem('location not set');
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
  if ((await lstat(dir)).uid !== uid) throw new CacheProblem('not owned by the user');
  return join(dir, 'pi-quota');
}

async function runtimeCache(uid: number) {
  const dir = absolute(process.env['XDG_RUNTIME_DIR']);
  await ancestry(dir, uid);
  if (!privateTo(uid, await lstat(dir))) throw new CacheProblem('runtime directory is not private');
  return join(dir, 'pi-quota');
}

async function tempCache(dir: string, uid: number) {
  await ancestry(absolute(dir), uid);
  if (!((await lstat(dir)).mode & 0o1000)) throw new CacheProblem('temporary directory is not shared safely');
  return join(dir, `pi-quota-${uid}`);
}

/** Where the shared quota cache lives, in the order it is tried. */
export type CacheTier = 'Pi profile' | 'user cache' | 'runtime directory' | 'temporary directory' | 'memory only';
/** Which cache the latest quota read used, and why earlier ones were skipped. Never contains paths. */
export interface CacheFacts {
  tier: CacheTier;
  skipped: { tier: CacheTier; reason: string }[];
  /** Why no cache location was tried at all. */
  problem?: string;
  groupWritable: boolean;
}

function locations(profile: string, uid: number, warn: () => void, tmp: string): [CacheTier, () => Promise<string>][] {
  const name = createHash('sha256').update(profile).digest('hex') + '.sqlite';
  return [
    ['Pi profile', () => profileFile(profile, uid, warn)],
    ['user cache', async () => privateFile(await userCache(absolute(process.env['XDG_CACHE_HOME'] || join(homedir(), '.cache')), uid), name, uid)],
    ['runtime directory', async () => privateFile(await runtimeCache(uid), name, uid)],
    ['temporary directory', async () => privateFile(await tempCache(tmp, uid), name, uid)],
  ];
}

const fileErrors = new Map([
  ['ENOENT', 'missing'], ['EACCES', 'permission denied'], ['EPERM', 'permission denied'],
  ['EROFS', 'read-only file system'], ['ENOSPC', 'disk full'],
]);

/** A fixed reason for a cache failure; error messages can contain paths and are never shown. */
function cacheProblem(error: unknown): string {
  if (error instanceof CacheProblem) return error.message;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code !== 'string') return 'failed';
  return fileErrors.get(code) ?? (code.startsWith('ERR_SQLITE') ? 'database error' : 'file system error');
}

const sqlite = async () => (await import('node:sqlite')).DatabaseSync;
/** Whether this Node has the SQLite module the shared cache needs. */
export const sqliteAvailable = () => sqlite().then(() => true, () => false);
interface Options { warn?: (message: string) => void; observe?: (facts: CacheFacts) => void; sqlite?: typeof sqlite; tmp?: string }
type Request = Parameters<typeof readThrough>[1];

async function fromFile(Database: Awaited<ReturnType<typeof sqlite>>, path: string, request: Request) {
  const db = new Database(path);
  try { return await readThrough(db, request); }
  finally { try { db.close(); } catch { /* Never retry after a completed read. */ } }
}

const noLocation = Symbol('no usable cache location');

async function sharedRead(request: Request, options: Options, facts: CacheFacts, uid: number) {
  const Database = await (options.sqlite ?? sqlite)().catch(() => { throw new CacheProblem('SQLite unavailable'); });
  const profile = absolute(getAgentDir());
  const warn = () => {
    facts.groupWritable = true;
    options.warn?.('Quota cache: the Pi profile or a parent is group-writable.');
  };
  for (const [tier, locate] of locations(profile, uid, warn, options.tmp ?? '/tmp')) {
    try {
      const snapshot = await fromFile(Database, await locate(), request);
      facts.tier = tier;
      return snapshot;
    } catch (error) {
      // Try the next location, without exposing filesystem details.
      facts.skipped.push({ tier, reason: cacheProblem(error) });
    }
  }
  return noLocation;
}

/** No cache exception may cause a second live read or discard its result. */
export function createSharedQuotaReader(read: Reader = attemptQuotaRead, now = Date.now, options: Options = {}): Reader {
  return async (id, ctx) => {
    const provider = providerById(id);
    if (!provider) return undefined;
    const facts: CacheFacts = { tier: 'memory only', skipped: [], groupWritable: false };
    try {
      const uid = process.getuid?.();
      if (uid === undefined) throw new CacheProblem('no user ID on this platform');
      const shared = await sharedRead({ provider, read, ctx, attempted: now() }, options, facts, uid);
      if (shared !== noLocation) return shared;
    } catch (error) {
      // SQLite unavailable or no usable profile identity.
      facts.problem = cacheProblem(error);
    } finally {
      options.observe?.(facts);
    }
    return directRead(provider, read, ctx);
  };
}
