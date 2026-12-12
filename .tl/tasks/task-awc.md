---
id: task-awc
title: 'Gateway budgets: OpenRouter, LiteLLM and other OpenAI-compatible gateways'
status: open
priority: medium
type: feature
created_at: 2026-12-11T22:03:25Z
updated_at: 2026-12-12T00:01:48Z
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
  - https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key
  - https://docs.litellm.ai/docs/proxy/key_budgets
  - https://docs.litellm.ai/docs/proxy/response_headers
  - https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api
  - node_modules/@earendil-works/pi-coding-agent/docs/providers.md
---

## Description

## Idea

Many companies do not give developers a direct provider subscription. They run a gateway in front of the
models, and Pi talks to it as a built-in gateway provider (OpenRouter, Vercel AI Gateway, Cloudflare AI
Gateway, Radius) or as a custom provider in models.json (OpenAI-compatible base URL plus a key). pi-quota
shows nothing for these today. The gateway usually knows the key's budget, so pi-quota could show it in the
footer, /quota and quota_status like the built-in subscriptions.

## Research (2026-12-12, from current docs; verify against live replies and record fixtures before coding)

OpenRouter (Pi built-in provider 'openrouter', key from /login or OPENROUTER_API_KEY):
- GET https://openrouter.ai/api/v1/key with the normal key. Reply in data: limit (USD or null = unlimited),
  limit_remaining, limit_reset ('daily'/'weekly'/'monthly' examples, no enum given), usage, usage_daily,
  usage_weekly, usage_monthly (USD), expires_at, and newer budgets[] plus effective_budget {scope, limit_usd,
  spend_usd, remaining_usd, reset_interval, resets_at}. effective_budget looks like the binding budget
  (key, workspace or guardrail) with an exact reset time: prefer it, fall back to limit/limit_reset.
- Budget windows are UTC: daily 00:00, weekly Monday 00:00, monthly on the 1st.
- GET /api/v1/credits (account balance) needs a management key: not usable with the normal key.
- Exhausted: 402 (credits, key limit; error.metadata.limit_source) or 403 (budget layers); the docs
  disagree on 402 vs 403 for the key limit. 429 = rate limits, sometimes with Retry-After.
- No rate-limit or credit headers on normal completions.

LiteLLM proxy (usually a custom provider in models.json):
- GET {root}/key/info with the virtual key and no key= parameter returns the calling key itself.
  Documented in info: spend, total_spend, max_budget (null = no cap), budget_duration ('1mo', '30d', '10d';
  null = never resets), budget_reset_at, expires, key_alias. soft_budget exists but is not confirmed in
  the reply. Pi's base URL usually ends in /v1; /key/info is at the root.
- Team and user budgets (/team/info, /user/info) are shown with the master key; a virtual key may be
  blocked by its team budget even when its own budget is fine. Treat as a known limitation.
- Response headers on every completion: x-litellm-key-spend (key total after the call),
  x-litellm-response-cost, x-ratelimit-{limit,remaining,reset}-{requests,tokens} (the key's own limits when
  set), and x-litellm-version (identifies a LiteLLM server). No max-budget header.
- Exhausted: 422 budget_exceeded by default (configurable), 429 for router budgets.

Others:
- Vercel AI Gateway (Pi built-in): GET https://ai-gateway.vercel.sh/v1/credits with the gateway key gives
  the team's balance and total used; community reports of 403 on that endpoint.
- Cloudflare AI Gateway: credit balance only via the Cloudflare API with an account token, not the gateway
  key. Out of scope.
- Portkey: budgets per virtual key exist, but no documented endpoint for a key to read its remaining budget.
- Radius (Pi's own gateway, organization controls): no public budget API found; ask Earendil.
- Kong, Azure API Management, Envoy AI Gateway: rate-limit headers (x-ratelimit-*) only.

## Pi hooks that make this cheaper

- after_provider_response gives every model response's status and headers to extensions (no provider id
  in the event; take it from ctx.model). This allows reading budget signals with no extra request.
- models.json apiKey is a literal, $ENV or !command. pi-quota may read literals and environment
  variables, never run a command (same rule as the DeepSeek reader).

## Ideas (A + B are the core; C-E later)

A. Active read per gateway style, behind a small 'gateway style' interface:
   - openrouter: built-in provider, fixed host, no settings needed. Map: budget with reset -> usage window
     (used % = spend/limit, reset = resets_at or the next UTC boundary, label D/W/M); limit without reset ->
     account balance (remaining USD); no limit -> show spend only, never limited.
   - litellm: max_budget + budget_reset_at -> usage window; max_budget without reset -> balance;
     no max_budget -> spend only.
   - vercel-ai-gateway: balance from /v1/credits (team-wide).
B. Passive signals from after_provider_response, for providers with a known style:
   - Update spend between reads from x-litellm-key-spend (budget limit from the last /key/info).
   - A budget error on a real call (OpenRouter 402/403 with a budget limit_source, LiteLLM 422
     budget_exceeded) marks the window exhausted until its reset time: the earliest and most reliable
     exhaustion signal there is. Only for statuses and error types we recognise; anything else stays unknown.
   - 429 with Retry-After feeds the backoff from task-i19.
C. Identifying a custom provider as LiteLLM:
   - Explicit mapping in settings (first idea), and/or
   - Auto-detect from the x-litellm-version header on a real response: the server has proved it is LiteLLM,
     and /key/info is on the same host the key already goes to. No guessing of endpoints.
D. Generic rate-limit windows from x-ratelimit-* headers (OpenAI-style; Kong, Azure APIM, LiteLLM). Shown
   as request/token windows; useful but a different kind of limit than a budget.
E. Copilot through GitHub Enterprise (GHE.com) stays a separate task.

## Rules (same as the other providers)

Refresh interval and shared snapshot; unknown is not exhausted; HTTPS or loopback base URL only; the key
goes only to the provider's own host; no tokens, emails, key aliases or raw replies in output; read only.
UI name from Pi's provider, e.g. 'my-corp-llm budget'. Money windows: footer shows used % with bar like a
subscription window, quota status adds the amounts (e.g. 'USD 37.60 of 50.00 left, resets in 3d').

## Open decisions

1. Scope of the first version: OpenRouter only (built-in, documented, no settings), or OpenRouter + LiteLLM?
2. LiteLLM identification: settings mapping, header auto-detect, or both (auto-detect on, setting to
   override or disable)?
3. Where pi-quota settings live (it has none yet): a 'quota' section in Pi's settings.json, or its own file
   in the agent directory.
4. Reading keys from environment variables (OPENROUTER_API_KEY, $ENV in models.json): AGENTS.md says only
   credentials Pi or a CLI stored; an environment variable is Pi's documented source. Allow?
5. Passive exhaustion from budget errors (B): include in the first version?

## Acceptance

- Feature files first: an OpenRouter key with a weekly limit shows its window; a key without a limit
  shows spend only and is never limited; a LiteLLM key with a monthly budget shows its window; an
  unrecognised custom provider shows nothing; a failed read is unknown and does not block work; a budget
  error on a real call shows the window exhausted until its reset.
- Parsers tested with recorded, secret-free fixtures; no network.
- README section 'Internal gateways'.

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

