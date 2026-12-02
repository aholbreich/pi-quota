# Project entry point

`@aholbreich/pi-quota`: a Pi extension that shows how much of each AI subscription is left, and lets the
agent check that before it spends any (for example, before it launches a subagent).

This project follows BDD. Read @docs/gherkin-guidelines.md before writing or changing a feature file.

## Working rules

- Features first: specify behavior in `features/*.feature`, then write step definitions, then code.
- Scenarios tagged `@wip` are specified but not yet expected to pass; `cucumber.mjs` excludes them.
- Keep step text in the domain vocabulary below. HTTP endpoints, file paths and token formats belong in
  step definitions and code, never in step text.
- Pure logic (quota parsing, exhaustion, formatting) must be testable without network or real accounts.
  Provider replies in tests are recorded fixtures with all secrets removed.

## Vocabulary

Use these terms consistently in features, code and UI text.

| Term | Meaning |
|---|---|
| subscription | A plan with recurring included usage, e.g. Claude Pro, ChatGPT Plus (Codex), GitHub Copilot |
| account balance | Prepaid money on an API account (e.g. DeepSeek); has no usage window |
| usage window | One limit with a period and a reset time, e.g. "5-hour" or "weekly" |
| used allowance | Percentage of a usage window already consumed; the footer shows this |
| remaining allowance | Percentage of a usage window still available (100% minus used); the quota status shows this |
| reset time | When a usage window refills |
| exhausted | A usage window with no remaining allowance and a reset time still ahead |
| quota snapshot | The usage windows and balances read for one subscription at one moment |
| stale | A quota snapshot older than the refresh interval |
| quota status | What the agent receives when it asks about quota |

## Scope of the first version

Subscriptions to consider at start.

| Pi provider | Shown as | Kind |
|---|---|---|
| `claude-code` | Claude subscription | subscription (login of the Claude CLI, not Pi's own Anthropic login) |
| `openai-codex` | ChatGPT Codex subscription | subscription |
| `github-copilot` | GitHub Copilot subscription | subscription |
| `deepseek` | DeepSeek account balance | account balance |

Local models (`llama.cpp`) have no quota and are never shown as limited.

## Design constraints

- Never put tokens, account emails or raw provider replies in the footer, command output, quota status or logs.
- Unknown is not exhausted: when a quota snapshot cannot be read, report it as unknown and do not block work.
- Read provider quota no more often than the refresh interval; share one snapshot between footer, command and
  quota status.
- The extension only reads credentials that Pi or the provider's own CLI already stored. It never writes them.

## Footer look

Modelled on https://github.com/hknet/pi-usage-bars, but with thinner lines:

```text
Codex 5h ━━────── 28% ⟳ 4h 24m  W ━━────── 21% ⟳ 6d 14h
```

- One lane per usage window of the current model's subscription: short label (`5h`, `W`, `M`), bar,
  used percentage, reset countdown after `⟳`.
- Bar is 8 cells: used part `━` in the status colour, unused part `─` dimmed.
- Status colour by used allowance: `success` below 70%, `warning` from 70%, `error` from 90%
  (same thresholds as pi-usage-bars).
- Reset countdown is dimmed. Account balances show an amount, no bar.

## Prior art (read, borrow, do not depend on)

Surveyed 2026-12-02 in `ab-research` (`sources/src_2026_12_02_web_pi_quota_extensions.md`).

- Tabbed `/usage` overlay and Copilot adapter: https://github.com/singh-gur/pi-usage
- Compact colour meters for all subscriptions at once: https://github.com/Quigleybits/pi-usage-meters
- Inline usage bars in the footer: https://github.com/hknet/pi-usage-bars
- Smallest readable footer extension (~420 lines): https://github.com/gowthamgts/pi-stuff
- Agent-facing quota tool and quota-aware routing: https://github.com/nredd/pi-harness
  (`packages/subscription-router`)
- Widest provider coverage with an event API: https://github.com/narumiruna/pi-extensions (`@narumitw/pi-usage`)

## Layout

```text
extensions/quota/          extension entry (index.ts) and modules
features/                  Gherkin specifications
features/step-definitions/ Cucumber step definitions (TypeScript)
tests/                     node:test unit tests
docs/                      guidelines
```

## Commands

```bash
npm install
npm run check      # TypeScript
npm run test:bdd   # Cucumber, excluding @wip
npm run test:all   # unit tests + Cucumber
```
