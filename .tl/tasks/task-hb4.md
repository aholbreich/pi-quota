---
id: task-hb4
title: 'Gateways: identify Azure APIM and LiteLLM custom providers; show up/down, key validity and LiteLLM budget'
status: in_progress
priority: medium
type: feature
created_at: 2026-12-12T00:33:36Z
updated_at: 2026-12-12T00:47:04Z
created_by: claude
assignee: null
depends_on: []
claim:
  actor: claude
  claimed_at: 2026-12-12T00:34:11Z
  expires_at: 2026-12-12T01:34:11Z
  heartbeat_at: 2026-12-12T00:34:11Z
tags:
  - gateway
  - custom-provider
references:
  - task-awc
  - task-d9v
  - src/core/local-model.ts
  - src/runtime/local-probe.ts
  - src/surfaces/footer-lifecycle.ts
  - https://docs.litellm.ai/docs/proxy/key_budgets
  - https://docs.litellm.ai/docs/proxy/response_headers
  - https://learn.microsoft.com/azure/api-management/llm-token-limit-policy
---

## Description

Goal: customers reach models through a company gateway configured as a custom Pi provider with any name.
pi-quota identifies what the gateway is and shows whether it is up, how long the access key stays valid and,
for LiteLLM, the key's budget. No invented budgets: show only what the gateway really reports.

Decided (maintainer, 2026-12-12):
- First two gateway types: Azure API Management and LiteLLM proxy. Portkey later.
- Azure APIM recognised from config: host *.azure-api.net or an Ocp-Apim-Subscription-Key header in the
  provider config; an Entra ID login recognised from the token issuer (login.microsoftonline.com,
  sts.windows.net).
- LiteLLM recognised from its responses (x-litellm-version header on a real response, via Pi's
  after_provider_response event); then GET {root}/key/info on the same host with the same key gives spend,
  max_budget, budget_duration, budget_reset_at and expires. No settings file.
- Up/down: real responses (after_provider_response status) plus a light GET {baseUrl}/models WITHOUT the
  key once per refresh interval while that model is selected: any HTTP answer (even 401) = up, timeout or
  network error = offline. Shown like the local router row (● / ○ / ?).
- An APIM 403 is shown as 'access refused', never as 'quota used up' (the body is not available). 429 =
  rate limited, wait (Retry-After; see task-i19).

Open: where the key comes from (blocks key validity and LiteLLM /key/info, not detection or up/down).
- The maintainer's customer logs in through Pi: Pi shows a login URL, single sign-on redirects to localhost
  with a code, the user pastes it into Pi. That is Pi's OAuth login, which normally stores
  {type: oauth, access, refresh, expires} in auth.json. pi-quota may already read that (same as Codex and
  Grok): expiry before any request, refresh token present yes/no.
- Literal and $ENV keys in models.json: readable within current rules. !command keys: never run.
- Reading the Authorization header Pi sends (before_provider_headers) would cover command keys but needs an
  AGENTS.md rule change: decide only if the customer's setup needs it.
- Confirm with the /quota diagnose output from the customer machine (task-d9v) before deciding.

UI sketch (footer row for the selected gateway model):
  corp-llm  Azure APIM ● key valid 47m
  corp-llm  LiteLLM ● budget M 62% ⟳ 9d · key 12d
  corp-llm  Azure APIM ○ offline
quota_status adds a line per gateway: type, reachability, key validity, budget (LiteLLM) with amounts.

Rules: unknown is not exhausted; the key goes only to the provider's own host (LiteLLM /key/info), HTTPS or
loopback only; no keys, tokens, tenant IDs, key aliases or raw replies in any output; read only.

Acceptance:
- Feature file first (docs/gherkin-guidelines.md): APIM recognised from host and from header; Entra key
  validity shown and expired key flagged; LiteLLM recognised after a response and its budget shown; up,
  offline and not-yet-checked states; a 403 shown as access refused; an unrecognised custom provider shows
  only up/down; no secret appears in any output.
- Detection and token-expiry parsing pure (core), tested with recorded secret-free fixtures; no network.
- README section 'Company gateways'. npm run verify passes.

## Notes

- 2026-12-12T00:33:42Z [claude] note: Not blocked by task-d9v: build detection, up/down and the key sources allowed today (Pi OAuth credential in auth.json, literal and $ENV keys in models.json). Add header-based key reading only if the customer's /quota diagnose output shows a command key.
- 2026-12-12T00:44:14Z [claude] note: Implemented (uncommitted): features/company-gateways.feature (12 scenarios), core/gateway.ts (detection, token expiry, wording), providers/gateway.ts (credential from auth.json oauth or literal/$ENV models.json key; keyless probe; LiteLLM /key/info over HTTPS to the same host), runtime/gateways.ts (per-provider state, refresh interval, after_provider_response), surfaces/gateway-row.ts, footer and quota_status wiring, README 'Company gateways', AGENTS.md vocabulary. npm run verify passes (68 unit tests, 65 scenarios, package smoke). Independent review running.
- 2026-12-12T00:47:04Z [claude] note: Review (Sonnet) findings addressed: a cancelled caller no longer records the gateway offline (shared check ignores caller signals, callers only stop waiting); keys resolve like Pi ($NAME/${NAME} anywhere, $$ and $! escapes, !command never run); keyless probe allowed over plain HTTP, the key only over HTTPS or loopback; unrecognised unchecked providers show no row; quota_status reads the gateway in parallel. Not fixable: Pi's after_provider_response has no provider id, so a response is credited to the selected model (documented in README).
