# Changelog

## [0.6.0] - 2026-12-14

- Google AI Ultra plan (`google-ai-ultra`): the monthly allowance Google gives Ultra plans for coding agents,
  pooled across all Gemini models, read with Pi's own Google AI Ultra plan sign-in (Pi after 1.8.0).
- Each subscription is read at its own refresh interval: Claude and ChatGPT Codex every 2 minutes (every
  minute while a window is nearly used up), Grok 10, GitHub Copilot 15, DeepSeek and others 5 minutes.
- A reading counts as stale only once it missed its refresh by more than 2 minutes, so a second Pi session
  that reuses a shared reading no longer reports `unknown`.
- When a provider answers HTTP 429, pi-quota waits as long as it asks (at most 30 minutes) before reading
  again, in every Pi session. A rate limit is never shown as exhausted.

## [0.5.0] - 2026-12-12

- Run `/quota diagnose` when quota shows as unknown. It prints a report you can paste into an issue:
  Pi and Node versions, which quota cache is in use and why others were skipped, and for each
  subscription whether it is connected, how its latest read ended (for example `HTTP 401`, `timed out`
  or `network failure`) and how old its quota snapshot is. It also describes stored logins and custom
  providers (key kind, expiry, issuer host, base URL host, header names, where a key comes from)
  without showing any key, token, header value, command argument, tenant ID or full address.

## [0.4.0] - 2026-12-12

- Company gateways: a custom Pi provider served by Azure API Management or a LiteLLM proxy gets its own
  footer row and `quota_status` line: whether the gateway answers, refused requests (never shown as an
  exhausted quota), how long the access key stays valid, and for LiteLLM the key's budget.
- Any provider served from your own machine (localhost or a loopback address), including custom ones,
  is treated as a local model: the footer and `quota_status` show whether its router answers, under the
  provider's own name.
- Quota keeps working when the shared disk cache can't be used. A group-writable Pi profile (for example
  in DevPod) now only warns once; an unusable cache falls back to direct reads, throttled in memory.

## [0.3.0] - 2026-12-06

- Run `/quota` to compare remaining allowance, reset times and account balances without asking the agent.
- The footer, `/quota` and `quota_status` now show weekly or monthly Grok subscription credits
  using Pi’s xAI login. An xAI API key is not treated as a subscription.

## [0.2.0] - 2026-12-04

- `quota_status` gives each subscription a verdict: usable, exhausted (with reset time) or unknown.
  Unknown is never treated as exhausted.
- `quota_status` lists alternatives: local llama.cpp models and subscriptions with allowance left.
  The agent is told to get their model IDs with `pi --list-models <provider>`.
- Local llama.cpp models show whether the router is reachable, in the footer and in `quota_status`.
  This is reachability only, not whether a model is loaded.

## [0.1.0] - 2026-12-02

First release.

- Footer: thin usage bars for the current model's subscription, directly beneath the model name and
  right-aligned with it. Other extension statuses share the row when they fit.
- Agent tool `quota_status`: remaining allowance, reset times and balances, with a prompt rule to
  check it before launching a subagent.
- Providers: Claude (Claude CLI login), ChatGPT Codex, GitHub Copilot and DeepSeek balance.
- Quota is read at most once every 5 minutes per provider and shared between all Pi processes of
  the same profile.
