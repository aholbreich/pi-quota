---
id: task-i19
title: Per-provider and adaptive refresh interval; stale after a missed refresh; 429 backoff
status: done
priority: medium
type: feature
created_at: 2026-12-11T23:23:31Z
updated_at: 2026-12-12T01:39:02Z
created_by: claude
assignee: null
depends_on:
  - task-ukc
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - quota-cache
  - refresh-interval
references:
  - src/core/snapshot.ts
  - src/runtime/quota-service.ts
  - src/runtime/disk-cache.ts
  - src/core/decide.ts
  - src/surfaces/overview.ts
  - AGENTS.md
  - README.md
  - src/providers/shared/types.ts
  - src/providers/shared/http.ts
  - src/surfaces/footer.ts
  - src/surfaces/status-tool.ts
  - features/agent-quota-status.feature
  - features/quota-footer.feature
  - features/quota-overview-command.feature
  - tests/decide.test.mjs
  - tests/disk-cache.test.mjs
  - tests/quota-service.test.mjs
---

## Description

Problem: one refreshInterval (5 min, src/core/snapshot.ts) drives three things: the read throttle (quota-service, disk-cache lease), the stale label (footer, quota status) and the verdict cut-off (decide() returns unknown when older). 5 min is too long for fast 5-hour windows (Claude, Codex) and needlessly short for monthly ones (Copilot). Because throttle and staleness are the same value, a snapshot is stale exactly when it may be re-read; with two Pi processes the one without the cache lease gets the previous, already-stale snapshot, so quota status can briefly say unknown instead of usable. A 429 reply is treated as no reading and retried after one interval.

Decisions (maintainer, 2026-12-12):
1. Refresh interval per provider, whole minutes, minimum 1 min (the footer ticks every 60 s, so 90 s would act as 2 min). Values: Claude 2, Codex 2, Grok 10, Copilot 15, DeepSeek 5 minutes. Default for a new provider: 5.
2. Adaptive: providers with a 5-hour window (Claude, Codex) use 1 min while the latest snapshot shows the 5-hour window at 80% used allowance or more, or the weekly window at 96% or more. The interval is therefore a function of the provider and its latest snapshot.
3. Stale = older than the refresh interval in effect plus 2 minutes of grace ('missed its refresh'): Claude 4 min normally, 3 min when adaptive; Copilot 17 min. The footer label, the quota status suffix and the decide() cut-off all use this; isStale takes the interval, and decide() gets it through the catalog.
4. HTTP 429: do not read that provider again before its Retry-After (capped, e.g. 30 min), or twice its current interval when there is none. This also overrides the adaptive 1 min. Shared across processes like the read lease. Never shown as exhausted; the snapshot stays as it was (unknown if none).
5. Done after task-ukc, which also reworks disk-cache.ts.

Also to change:
- Disk-cache lease uses the provider's current interval; /quota refresh re-reads snapshots older than each provider's interval; the /quota help text drops the hardcoded '5 minutes'.
- AGENTS.md vocabulary: add 'refresh interval'; redefine 'stale' as older than its refresh interval plus 2 minutes.
- README lines 52, 93 and 139.
- Existing scenario 'A stale exhausted reading does not establish the subscription verdict' sets Copilot 6 min old: make the step compute stale from the provider's interval. Fixed 300_000 values in tests/decide.test.mjs and tests/disk-cache.test.mjs follow the interval.

Acceptance:
- BDD first (docs/gherkin-guidelines.md): scenarios for a per-provider interval, the adaptive 1 min at 80% (5-hour) and 96% (weekly), a snapshot just past its interval that is still usable and not shown as old, and a 429 that delays the next read.
- Unit tests: interval selection (pure, core), quota-service and disk-cache with injected intervals, the 429 backoff with Retry-After and without.
- npm run verify passes.

## Notes

- 2026-12-12T01:39:02Z [pi] note: Implemented per-provider and adaptive refresh intervals (Claude/Codex 2 min, 1 min at 80% 5-hour or 96% weekly; Grok 10; Copilot 15; DeepSeek/default 5), stale = interval + 2 min in footer, quota status, decide and diagnose, HTTP 429 backoff (Retry-After capped 30 min, else 2x interval) shared via the cache not_before column. Added 1 s/min due slack for the 60 s footer tick. Two independent reviews (gpt-6.1-sol): five findings fixed, re-review OK. npm run verify passes (93 unit tests, 101 scenarios, package smoke).
