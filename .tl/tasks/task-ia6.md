---
id: task-ia6
title: Adopt sibling checks and move code into src/ layers
status: done
priority: medium
type: chore
created_at: 2026-12-11T22:52:51Z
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
  - architecture
  - tooling
references:
  - ../pi-tl/.dependency-cruiser.cjs
  - ../tl-sdk-typescript/eslint.config.mjs
---

## Description

Chosen by the maintainer (2026-12-11): strict tsconfig and TypeScript 6; ESLint with sonarjs, async rules and tl-sdk limits (complexity 15, 60 lines per function, nesting depth 4); dependency-cruiser layer rules and knip; packed-package smoke test. Move extensions/quota to src/ with core/ providers/ runtime/ surfaces/. Fix all existing violations now (no warn-only rollout). Scripts: check = typecheck+lint+arch+knip; verify = check+test:all+test:package; CI, publish and preversion run verify.

## Notes

- 2026-12-11T23:04:51Z [claude] note: Done locally, uncommitted: src/{core,providers,runtime,surfaces}; strict tsconfig + TS 6; ESLint (sonarjs, async rules, complexity 15, 60 lines/function, depth 4) at 0 findings (was 40 in a trial); dependency-cruiser layer + I/O boundary rules (verified they fire on a planted violation); knip clean; scripts/smoke-package.sh; check/verify scripts; CI and publish run verify. npm run verify passes: 51 unit tests, 52 scenarios, packed package registers /quota and quota_status. Independent Sonnet review for behavior equivalence requested.
- 2026-12-11T23:23:31Z [claude] note: Added entry-is-imported-by-nobody rule (verified it fires). Sonnet review: no material behavior differences. npm run verify passes.
