---
id: task-ukc
title: Quota is never read when the shared disk cache is refused (DevPod, umask 002); add diagnose output
status: done
priority: high
type: bug
created_at: 2026-12-11T22:03:25Z
updated_at: 2026-12-12T00:04:30Z
created_by: human
assignee: null
depends_on: []
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - disk-cache
  - diagnostics
references:
  - tests/disk-cache.test.mjs
  - src/runtime/disk-cache.ts
---

## Description

## Problem

On a DevPod machine (12/2026), every subscription showed `quota unknown`, even with a valid login
(seen with GitHub Copilot; Claude, Codex, Grok and DeepSeek would behave the same). The extension made no
network request at all.

Folders on that machine (DevPod image, umask 002):

```
2775 uid 1000  /home/devpod/.pi/agent   group-writable -> rejected
2775 uid 1000  /home/devpod/.pi
2775 uid 0     /home/devpod             group-writable, setgid, not sticky -> rejected
```

## Root cause

`extensions/quota/disk-cache.ts`:

- `cacheFile()` refuses the shared cache when the profile folder or any parent folder is group- or
  world-writable without the sticky bit, or when a parent contains `.git`.
- `createSharedQuotaReader()` then stops: `const file = await cacheFile(); if (!file) return;`
  so `readQuota()` is never called.
- The outer `catch { return previous; }` has the same effect for every failure before the read
  (lstat/realpath errors, `node:sqlite` missing on older Node, SQLite cannot open the file).

The cache is only an optimization (sharing one reading between processes), but its failure turns off
quota reading completely. The reason is invisible: "not connected", "no network", "unexpected payload"
and "cache refused" all look the same.

Repro: `chmod g+w ~/.pi/agent` (or umask 002 at setup), then `quota_status github-copilot` shows
unknown with a valid login.

## Expected

- If the shared cache cannot be used, read the quota directly and keep only the in-memory throttle of
  `quotaService` (at most one read per refresh interval per process).
- A failure after a successful read (e.g. writing to SQLite) still returns the fresh snapshot.
- Unknown keeps a short reason without secrets, e.g. `unknown (request failed)`, `unknown (not logged in)`,
  `unknown (unexpected reply)`; a refused cache is a note, not a cause of unknown.

## Diagnose output

Add a way to print a diagnosis that the user can paste into a bug report, e.g. `/quota diagnose`
(or a detail field in `quota_status`). Only non-secret facts:

- Pi version, Node version, whether `node:sqlite` is available
- shared cache: used / refused, and which check refused it (owner, mode bits, `.git` in a parent, ...),
  with paths shortened to `~`
- per provider: connected yes/no, last attempt time, outcome class (ok, not logged in, HTTP status class,
  timeout, unexpected reply), snapshot age

Never print tokens, account emails or raw provider replies (AGENTS.md design constraints).

## Open for other solutions — please challenge the current design

The permission checks may be stronger than needed. The cache holds no secrets: only usage percentages,
reset times and balances, never tokens. Options:

1. Keep the strict checks, add the direct-read fallback (minimum fix).
2. Relax the checks: accept a group-writable profile folder (common on devcontainers and DevPod with
   umask 002), or ignore parent-folder permissions. Remaining risk is integrity, not confidentiality:
   another member of the group could write a false snapshot (e.g. "exhausted") or plant a crafted SQLite
   file. Values are already re-validated by `clean()` and `trusted_schema=OFF` is set; judge whether
   that is enough.
3. Allow another cache location: `$PI_QUOTA_CACHE_DIR`, `$XDG_RUNTIME_DIR`, or a per-user folder in the
   sticky temp dir (`/tmp/pi-quota-<uid>`, mode 0700, key includes a hash of the profile path).
4. The `.git`-in-a-parent check silently turns the cache off for people who keep `~/.pi/agent` in a
   dotfiles repository. Decide if it is still needed.

Propose the simplest design that works on DevPod and keeps "unknown is not exhausted".

## Acceptance

- Feature scenario first (BDD, docs/gherkin-guidelines.md): with a profile folder that the group can
  write, the quota is still read and shown.
- Unit test in tests/disk-cache.test.mjs: when the cache is refused or SQLite is unavailable, the reader
  is called once and its snapshot is returned.
- Diagnose output covered by a scenario; no secrets in it.
- README: short note on the cache and on the diagnose output.

## Notes

- 2026-12-11T23:04:51Z [claude] note: Code moved to src/ (task-ia6): disk-cache.ts is now src/runtime/disk-cache.ts, split into ownedProfile/safeAncestry/privateCacheFile/cacheFile and readThrough/awaitPeer; behavior unchanged. The refresh interval is now core/snapshot.ts refreshInterval. Paths in the Root cause section refer to the old layout.
- 2026-12-11T23:49:43Z [pi] note: Scope update: the /quota diagnose command, its BDD coverage and README documentation are tracked separately in task-d9v. This task covers cache selection/fallback, quota reads and throttling.
- 2026-12-11T23:54:04Z [pi] note: Operator decision supersedes the original group-write refusal: group-write permission alone on the profile or a user/root-owned ancestor is advisory. Warn once per session and continue using the normal private cache there; do not relocate solely for group-write permission. Keep private cache directory/file modes and other safety checks. Fall back only if the cache is actually unusable. /quota diagnose is separate (task-d9v).
- 2026-12-12T00:04:30Z [pi] note: Implemented and documented the cache fallback order. npm run verify passed (54 unit tests, 53 scenarios, packed extension smoke test); independent review found no issues. Diagnostics remain in task-d9v.
