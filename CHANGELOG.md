# Changelog

## [Unreleased]

- Company gateways: a custom Pi provider served by Azure API Management or a LiteLLM proxy gets its own
  footer row and `quota_status` line: whether the gateway answers, refused requests (never shown as an
  exhausted quota), how long the access key stays valid, and for LiteLLM the key's budget.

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
