# Changelog

## [0.1.0] - 2026-12-02

First release.

- Footer: thin usage bars for the current model's subscription, directly beneath the model name and
  right-aligned with it. Other extension statuses share the row when they fit.
- Agent tool `quota_status`: remaining allowance, reset times and balances, with a prompt rule to
  check it before launching a subagent.
- Providers: Claude (Claude CLI login), ChatGPT Codex, GitHub Copilot and DeepSeek balance.
- Quota is read at most once every 5 minutes per provider and shared between all Pi processes of
  the same profile.
