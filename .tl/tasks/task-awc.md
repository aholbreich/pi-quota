---
id: task-awc
title: 'Support internal LLM gateways: LiteLLM and OpenRouter-style budget status'
status: open
priority: medium
type: feature
created_at: 2026-12-11T22:03:25Z
updated_at: 2026-12-11T22:03:25Z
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
  - litellm
  - openrouter
references:
  - https://docs.litellm.ai/docs/proxy/virtual_keys
  - https://openrouter.ai/docs/api-reference/limits
---

## Description

## Idea

Many companies do not give developers a direct provider subscription. They run an internal gateway in
front of the models, and Pi connects to it as a custom provider (OpenAI-compatible base URL plus a key).
Today pi-quota shows nothing for such providers. The gateway usually knows the budget of the key, so
pi-quota could show it in the footer, in `/quota` and in `quota_status`, like the built-in subscriptions.

We do not know yet which gateway customers run. The value is to be ready for the common ones, starting
with two styles:

1. **LiteLLM proxy** — `GET /key/info` with the same key returns `spend`, `max_budget`,
   `budget_duration`, `budget_reset_at` (also team/user budgets via other endpoints).
   Maps to a usage window (used % = spend / max_budget, reset time = budget_reset_at) or to an account
   balance when there is no reset.
2. **OpenRouter style** — `GET /api/v1/key` returns `usage`, `limit`, `limit_remaining`
   (`limit` null = no limit). Maps to an account balance, or to a usage window when a limit exists.

Verify both endpoints and reply formats against current documentation and record fixtures with all
secrets removed before coding.

## Suggested design (open for better ideas)

- The user maps a Pi provider to a status style in settings, e.g.
  `{ "quota": { "providers": { "my-corp-llm": "litellm", "corp-router": "openrouter" } } }`.
- pi-quota calls only that one known endpoint, on the provider's own base URL, with the key Pi already
  stores. No guessing of endpoints (guessing could send the key to an unknown path). Read only; never
  write credentials.
- Same rules as the other providers: refresh interval, one shared snapshot, unknown is not exhausted,
  no tokens, emails or raw replies in output. Base URL must be HTTPS or loopback.
- Name in UI: the provider name from Pi (e.g. "my-corp-llm budget").
- Keep a small "style" interface so more gateways can be added later (e.g. Azure API Management,
  Portkey, Kong AI Gateway) without changing the core.

## Related gap

GitHub Copilot through GitHub Enterprise (GHE.com, data residency) is not supported; README says
github.com only. Common at enterprise customers; consider as a separate task.

## Acceptance

- Feature file first: a custom provider mapped to the LiteLLM style shows its budget; mapped to the
  OpenRouter style shows its balance/limit; an unmapped custom provider shows nothing; a failed read
  shows unknown and does not block work.
- Parsers tested with recorded fixtures, no network.
- README section "Internal gateways" with the settings example.
