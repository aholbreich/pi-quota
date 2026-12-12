---
id: task-d9v
title: Add /quota diagnose for end-to-end quota troubleshooting
status: done
priority: medium
type: feature
created_at: 2026-12-11T23:49:40Z
updated_at: 2026-12-12T01:10:19Z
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
  - src/providers/shared/credentials.ts
  - /tmp/claude-1000/s/005372070466/scratchpad/pi-auth-shape.cjs
---

## Description

Provide a paste-safe /quota diagnose report for the full quota-read path, not just permissions. Show Pi and Node versions, SQLite availability, chosen cache tier or in-memory fallback and reason, and per provider connection status, last attempt time, outcome category (success, not connected, HTTP status class, timeout/cancelled, network failure, unexpected reply, or not attempted), and snapshot age/freshness. Distinguish cache failures from provider failures; respect refresh limits. Only allowlisted facts: no tokens, emails, raw paths, errors or provider replies. Specify behavior and redaction in BDD scenarios and document the command in README.

## Credentials and custom providers (added 2026-12-12)

Purpose: identify an unknown company gateway on a machine we can't access. The user runs /quota diagnose
there and pastes the report. Covers every provider Pi knows, including custom ones pi-quota does not support.

Per provider in Pi's auth.json:
- credential kind: oauth, api_key, or none
- for oauth: access token expires at (from 'expires', else the token's exp claim), refresh token present yes/no
- if a token is a JWT: issuer HOST only (e.g. login.microsoftonline.com), never the path (tenant ID),
  subject, audience or other claims

Per custom provider in Pi's models.json:
- base URL host only (no path, query or credentials), api type, number of models
- header NAMES only, never values (e.g. Ocp-Apim-Subscription-Key, x-portkey-api-key)
- how the key is supplied: literal, environment variable, command (program name only, e.g. 'az'; never its
  arguments), or none. Never run the command, never read the variable's value beyond whether it is set.
- gateway type and the reason once gateway detection exists (see the gateway task): e.g. 'Azure APIM
  (host azure-api.net)', 'LiteLLM (x-litellm-version seen)', 'unknown'.

Redaction rules in scenarios: a report for a provider with a JWT, an API key, a command key and secret
headers contains none of their values, no tenant ID and no full URLs.

A prototype that prints this shape from the two files is in the references (scratchpad, not in the repo);
it was checked on this machine and prints no values.

## Notes

- 2026-12-12T01:10:19Z [pi] note: Implemented /quota diagnose: environment, cache tier with skip reasons, per-subscription connection/latest read outcome/snapshot freshness, stored logins and custom providers as allowlisted facts. BDD features/quota-diagnostics.feature, tests/diagnosis.test.mjs, docs/how-it-works.md. Independent review (gpt-6.1-sol) found 3 issues (command program-name leak, peer outcome, unmocked live request); all fixed and re-reviewed OK. npm run verify passes (79 unit tests, 81 scenarios, package smoke). Deviation: exact HTTP status shown instead of status class; pi-quota version not shown.
