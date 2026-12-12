---
id: task-78q
title: Support Kong AI Gateway quota status
status: open
priority: medium
type: feature
created_at: 2026-12-12T00:30:07Z
updated_at: 2026-12-12T00:30:07Z
created_by: human
assignee: null
depends_on: []
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - gateway
  - kong
references:
  - task-awc
---

## Description

Show the remaining quota of a Pi custom provider that routes through Kong AI Gateway, in the footer, /quota and quota_status. Builds on the gateway "style" mapping proposed in task-awc (e.g. settings map a Pi provider to "kong"). Before coding, verify against current Kong documentation where usage limits can be read without spending tokens (for example AI rate-limiting plugin state or response headers, Konnect APIs) and which credential that needs; record fixtures with all secrets removed. Same rules as other providers: read only the key Pi already stores, call only one known endpoint on the configured base URL (HTTPS or loopback), respect the refresh interval, unknown is not exhausted, no tokens, emails or raw replies in output. Feature scenarios first; README section on Kong setup.
