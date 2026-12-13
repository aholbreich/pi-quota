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
| refresh interval | How often one subscription's quota is read: per provider, faster while a usage window is nearly used up |
| stale | A quota snapshot that missed its refresh: older than its refresh interval plus 2 minutes |
| quota status | What the agent receives when it asks about quota |
| company gateway | A custom Pi provider that serves models through a company's own proxy, e.g. Azure API Management or LiteLLM |
| key validity | How long a gateway's access key stays valid, and whether Pi can renew it |
| access refused | A gateway refused a model request; never reported as exhausted |

## Scope of the first version

Subscriptions to consider at start.

| Pi provider | Shown as | Kind |
|---|---|---|
| `claude-code` | Claude subscription | subscription (login of the Claude CLI, not Pi's own Anthropic login) |
| `openai-codex` | ChatGPT Codex subscription | subscription |
| `github-copilot` | GitHub Copilot subscription | subscription |
| `google-ai-ultra` | Google AI Ultra plan | subscription (Pi's Google AI Ultra plan sign-in; a Gemini API key is not one) |
| `xai` | Grok subscription | subscription |
| `deepseek` | DeepSeek account balance | account balance |

Local models (`llama.cpp`) have no quota and are never shown as limited.

## Design constraints

- Never put tokens, account emails or raw provider replies in the footer, command output, quota status or logs.
- Unknown is not exhausted: when a quota snapshot cannot be read, report it as unknown and do not block work.
- Read provider quota no more often than the refresh interval; share one snapshot between footer, command and
  quota status.
- The extension only reads credentials that Pi or the provider's own CLI already stored. It never writes them.


## Layout

```text
src/index.ts             extension entry: wiring only (events, shared quota service, registrations)
src/core/                pure rules and wording: snapshot, verdict, formatting, local-model detection
src/providers/           one module per provider; index.ts is the registry and the only way in
src/providers/shared/    Provider interface, HTTP, parsing and credential helpers
src/runtime/             quota service (in memory), shared disk cache, local router probe
src/surfaces/            what Pi shows: footer, /quota, quota_status
features/                Gherkin specifications
features/step-definitions/ Cucumber step definitions (TypeScript)
tests/                   node:test unit tests
docs/                    guidelines
```

Dependencies point inwards: `core` <- `providers` <- `runtime` <- `surfaces` <- `index.ts`. `core` imports
nothing outside `core`, not even Node or Pi types. `.dependency-cruiser.cjs` enforces this and the I/O
boundaries below; when a rule blocks you, move the code to the right layer rather than loosening the rule.

## Checks

- `npm run check`: strict TypeScript, ESLint (async safety, sonarjs; cyclomatic and cognitive complexity 10,
  30 lines per function, nesting depth 3, 5 parameters, 200 lines per file; blank lines and comments don't
  count), layer rules (dependency-cruiser) and unused code (knip).
- `npm run verify`: `check`, unit tests, scenarios and a smoke test of the packed npm package. CI, publish
  and `npm version` run this. Run it before you call a change done.
- Split a function that breaks a limit; don't raise the limit or disable the rule inline.

## Adding a provider

Add `src/providers/<pi-provider-id>.ts` that exports a `Provider` (name, footer name, kind, window labels,
credential lookup, quota reader) and list it in `src/providers/index.ts`. Footer, `/quota`, quota status,
exhaustion and the shared cache all read from that registry; no other module names providers. Use the helpers in
`providers/shared/` (`http.ts`, `parse.ts`, `credentials.ts`): the checks reject `fetch` and file access anywhere
else.

## Sub Agents

- Delegate independent, bounded tasks to subagents when doing so is likely to improve speed or quality or saves tokens (by narrowing context).
- Avoid delegation when coordination overhead would outweigh the benefit.
- Use the least costly model and thinking level adequate for each task.
- For substantial or high-risk changes, request an independent review. Prefer a different model when available, and use a more capable reviewer when the risk or complexity warrants it. Skip separate review for trivial changes.
