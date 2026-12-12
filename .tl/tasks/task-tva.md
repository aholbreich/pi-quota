---
id: task-tva
title: Investigate quota support for Pi built-in gateway and plan providers
status: open
priority: medium
type: task
created_at: 2026-12-12T00:31:22Z
updated_at: 2026-12-12T00:31:22Z
created_by: human
assignee: null
depends_on: []
claim:
  actor: null
  claimed_at: null
  expires_at: null
  heartbeat_at: null
tags:
  - research
  - gateway
references:
  - task-awc
  - task-78q
  - /usr/lib/pi-coding-agent/docs/providers.md
---

## Description

Research only, no code. Pi ships providers we do not cover yet. For each, find out whether remaining usage can be read without spending tokens, and what it would map to (subscription usage window or account balance).

Candidates (from Pi docs/providers.md):
- Gateways: OpenRouter, Vercel AI Gateway, Cloudflare AI Gateway, Cloudflare Workers AI
- Plans with recurring included usage: ZAI Coding Plan, Kimi For Coding, OpenCode Zen and Go, Qwen Token Plan, MiniMax, Xiaomi MiMo Token Plan

Per provider, record: endpoint and whether it is documented or unofficial; credential needed and whether it is the one Pi already stores (auth.json, not env or !command keys, which we do not resolve); reply shape (record a sanitized fixture where possible); window/reset or balance semantics; extra settings required (e.g. Cloudflare account and gateway id).

Output: a short comparison table and a recommendation of which to support first, then one follow-up task per supported provider. Built-in OpenRouter may make the custom-provider mapping in task-awc unnecessary for that case; note the overlap.
