---
id: task-obb
title: 'Tighter lint limits: complexity 10, 30 lines per function, depth 3, 5 params, 200 lines per file'
status: done
priority: medium
type: chore
created_at: 2026-12-11T23:28:21Z
updated_at: 2026-12-11T23:30:54Z
created_by: claude
assignee: null
depends_on: []
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - tooling
references:
  - eslint.config.mjs
---

## Description

Agreed 2026-12-12: cyclomatic and cognitive complexity 10, max-lines-per-function 30 (blank lines and comments skipped), max-depth 3, max-params 5, max-lines 200 per file. Rejected: cyclomatic 8 (punishes defensive ?./?? parsing), max-params 4 (punishes injected test dependencies). Refactor offenders with no behavior change; npm run verify passes.

## Notes

- 2026-12-11T23:30:54Z [claude] note: Limits applied; 8 findings fixed without behavior change: decide (windowVerdict), router-reachability (selectedLocal, footerReading, createProbeCache), footer-lifecycle (Footer class, explicit fields so type-stripping loaders work), model-footer (ModelLine object, createModelFooter(ctx, pi, {tui, theme, data}, renderQuota)), status-tool (Sources). Two test call sites updated for the createModelFooter signature; no assertions changed. npm run verify passes.
