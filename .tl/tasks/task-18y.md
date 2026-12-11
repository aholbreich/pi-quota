---
id: task-18y
title: 'Refactor: one module per quota provider under extensions/quota/providers'
status: done
priority: medium
type: task
created_at: 2026-12-11T22:26:15Z
updated_at: 2026-12-11T22:29:24Z
created_by: claude
assignee: null
depends_on: []
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - refactor
---

## Description

Move per-provider knowledge (catalog entry, footer name, window labels, credential lookup, quota reader, cache scope) out of quota-readers.ts, subscriptions.ts, disk-cache.ts, decide.ts and footer.ts into providers/<id>.ts with a registry. Behaviour unchanged.

## Notes

- 2026-12-11T22:28:48Z [claude] note: Done: providers/<id>.ts + registry, snapshot.ts, shared http/parse/credentials helpers. quota-readers/subscriptions/disk-cache/decide/footer read from registry. decide catalog carries windowLabels (injected-catalog test updated). Added tests/providers.test.mjs. check + 51 unit + 52 scenarios green. Independent review running.
- 2026-12-11T22:29:24Z [claude] note: Independent review (Sonnet): no behavioural or security regressions. Fixed its one nit: literal BOM in credentials.ts regex restored to \uFEFF escape. All checks green.
