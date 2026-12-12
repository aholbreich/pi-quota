---
id: task-rrv
title: Support Google AI subscription quota (Gemini CLI / Google AI Pro and Ultra)
status: open
priority: medium
type: feature
created_at: 2026-12-12T00:31:49Z
updated_at: 2026-12-12T00:31:49Z
created_by: human
assignee: null
depends_on: []
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - google
  - subscription
references:
  - task-tva
---

## Description

Show the remaining allowance of a Google AI subscription (Google AI Pro / Ultra, as used by Gemini CLI) in the footer, /quota and quota_status.

Open questions to settle first:
- Which Pi provider would this attach to? Pi documents only Google Gemini with an API key (GEMINI_API_KEY) and Vertex AI, neither of which is a subscription. Check whether Pi or a Pi package offers a Gemini CLI / Google subscription login; if not, follow the claude-code pattern (read the login the Gemini CLI already stored, never write or refresh it).
- Where can the usage windows be read without spending tokens (e.g. the quota endpoint the Gemini CLI uses for its /stats or usage view), which credential it needs, window labels (daily / per-minute / other) and reset times. Likely unofficial; say so in README like Claude and Grok.
- An API key on the free or paid Gemini API tier is not a subscription; decide whether it is out of scope or an account-level limit.

Same rules as other providers: read-only credentials, no tokens, emails or raw replies in output, refresh interval, unknown is not exhausted. Record sanitized fixtures, write feature scenarios first, then the provider module in src/providers/ and the README entry.
