---
id: task-i19
title: Per-provider refresh interval; staleness separate from the read throttle
status: open
priority: medium
type: feature
created_at: 2026-12-11T23:23:31Z
updated_at: 2026-12-11T23:23:31Z
created_by: claude
assignee: null
depends_on: []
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
---

## Description

Problem: one refreshInterval (5 min, src/core/snapshot.ts) drives three things: the read throttle (quota-service, disk-cache lease), the stale label (footer, quota status) and the verdict cut-off (decide() returns unknown when older). 5 min is too long for fast 5-hour windows (Claude, Codex) and needlessly short for monthly ones (Copilot, Grok). Because throttle and staleness are the same value, a snapshot is stale exactly when it may be re-read; with two Pi processes the one without the cache lease gets the previous, already-stale snapshot, so quota status can briefly say unknown instead of usable.

Proposal (agreed 2026-12-12 as direction, values open):
- Optional Provider.refreshInterval, default 5 min. Rough values: Claude and Codex 1-2 min, Copilot and Grok 10-15 min, DeepSeek 5 min. Floor 60 s (footer timer); endpoints are mostly unofficial, stay polite.
- Stale = older than 2x the provider's refresh interval, not the interval itself, so a normal refresh never flips the verdict to unknown or shows an age label.
- Disk-cache lease, /quota refresh and the /quota help text (hardcoded '5 minutes') use the provider's interval; README lines 93 and 139.
- AGENTS.md vocabulary: redefine 'stale'.

Acceptance:
- BDD first (docs/gherkin-guidelines.md): scenarios for a per-provider interval and for a snapshot just past its interval that is still usable and not shown as old.
- Unit tests for quota-service and disk-cache with injected intervals.
- npm run verify passes.
