---
id: task-d9v
title: Add /quota diagnose for end-to-end quota troubleshooting
status: open
priority: medium
type: feature
created_at: 2026-12-11T23:49:40Z
updated_at: 2026-12-11T23:49:40Z
created_by: human
assignee: null
depends_on: []
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - diagnostics
references:
  - task-ukc
---

## Description

Provide a paste-safe /quota diagnose report for the full quota-read path, not just permissions. Show Pi and Node versions, SQLite availability, chosen cache tier or in-memory fallback and reason, and per provider connection status, last attempt time, outcome category (success, not connected, HTTP status class, timeout/cancelled, network failure, unexpected reply, or not attempted), and snapshot age/freshness. Distinguish cache failures from provider failures; respect refresh limits. Only allowlisted facts: no tokens, emails, raw paths, errors or provider replies. Specify behavior and redaction in BDD scenarios and document the command in README.
