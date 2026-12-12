# pi-quota

See the current model’s usage in [Pi](https://pi.dev)’s footer. Run `/quota` to compare remaining
allowance across Claude, Codex, Copilot and Grok, or check your DeepSeek balance. Agents can use
`quota_status` to check allowance before launching a subagent.

```text
~/git/project (main)
↑49k ↓8.7k $1.533 17.5%/272k                         (openai-codex) gpt-6.2-astra • minimal
tl 0.12.0: no ledger           Codex 5h ━━━───── 43% ⟳ 4h 7m  W ━━────── 26% ⟳ 6d 10h
```

## Install

```bash
pi install npm:@aholbreich/pi-quota
```

Try it for one session without installing:

```bash
pi -e npm:@aholbreich/pi-quota
```

Run `/reload` in sessions that are already open. Tested with Pi 1.7.

## Supported subscriptions

| Pi provider | Shown as | Reads |
|---|---|---|
| `openai-codex` | ChatGPT Codex subscription: 5-hour and weekly windows | Pi's ChatGPT login |
| `github-copilot` | GitHub Copilot subscription: monthly premium requests | Pi's GitHub Copilot login (github.com) |
| `claude-code` | Claude subscription: 5-hour and weekly windows | The Claude CLI login (`~/.claude`, or `CLAUDE_CONFIG_DIR`) |
| `xai` | Grok subscription: weekly or monthly included credits | Pi's xAI subscription login (not an API key) |
| `deepseek` | DeepSeek account balance | The DeepSeek API key stored in Pi |

Local models such as `llama.cpp` have no quota and are never shown as limited.

Claude quota is shown for models of a provider named `claude-code`, which uses the Claude CLI
login. Pi's built-in `anthropic` provider is a different login and is not mapped to it.

## Footer

When the current model belongs to a supported subscription, the footer shows one thin bar per usage
window, directly beneath the model name and aligned with it on the right:

- **Bar and percentage:** how much of the window is **used**, in your theme's success colour below
  70%, warning from 70% and error from 90%.
- **`⟳ 4h 7m`:** time until the window resets.
- **DeepSeek:** the balance as an amount, without a bar.
- **`quota unknown`:** the quota could not be read. Unknown never counts as exhausted.
- **`12m old`:** the last reading is older than the refresh interval.

For a local model, the quota row shows router reachability instead of quota, using the model's
provider name (for example, `local-qwen4 ● router`). A solid dot means reachable, a hollow dot
means the connection failed or timed out, and `?` means not yet checked or inconclusive. This
neither checks whether a model is loaded nor starts inference.

Any provider with an HTTP(S) model base URL on `localhost` or a loopback address is detected as
local, including custom providers. The built-in `llama.cpp` provider is still treated as local if
its URL can't be probed. The terminal footer checks at startup, on model selection and once a
minute while a local model is active. The one-second health check appends `/health` to the model's
base URL (typically giving `/health` or `/v1/health`). It connects directly to loopback without
using a proxy, sending credentials, following redirects, or printing the configured URL. URLs with credentials, query parameters or fragments are
not probed. A server that doesn't expose a compatible health endpoint may show unknown even if it
can serve models. RPC and headless sessions do not run the footer check.

Other extensions' statuses share the quota row on the left when both fit, and move to the next
row in narrow terminals.

pi-quota draws Pi's footer itself, because Pi statuses can't be right-aligned. It installs the footer
once per session. If another extension later installs its own footer, that one wins and pi-quota
does not take it back.

## Company gateways

Some companies serve models through their own gateway, configured in Pi as a custom provider with any
name (for example `corp-llm` in `models.json`). When the current model is on such a provider, the
footer row describes the gateway instead of a quota:

```text
corp-llm Azure APIM ● key valid 47m
team-llm LiteLLM ● budget 62% ⟳ 9d  key valid 12d
corp-llm gateway ○ offline
```

- **Type:** `Azure APIM` when the base URL is on `*.azure-api.net` or the provider sends an
  `Ocp-Apim-Subscription-Key` header; `LiteLLM` once a model response carries LiteLLM's version
  header. Anything else is shown as `gateway`. No settings are needed. A LiteLLM gateway is recognised from
  the first model response in a session, so its budget appears after that.
- **Whether it answers:** `●` answers, `○ offline` no answer or a timeout, `?` not checked yet. pi-quota
  asks the gateway's model list once per refresh interval **without** the access key; any HTTP answer,
  even "unauthorised", counts as answering. Real model responses update it too.
- **Refused requests:** a model request the gateway refuses (401 or 403) shows `access refused`, a 429
  `rate limited`. A refusal is never shown as a used-up quota, because the gateway doesn't say why. Pi
  doesn't say which model a response belongs to, so pi-quota credits it to the selected model; the next
  successful response clears it.
- **Key validity:** from Pi's sign-in for that provider (`/login`): `key valid 47m`, `key renews on use`
  when Pi holds a refresh token, or `key expired`. A key written in `models.json`, directly or as an
  environment variable, shows its expiry when it is a JWT. A key that Pi gets by running a command is
  never run or read.
- **LiteLLM budget:** for a LiteLLM gateway pi-quota asks LiteLLM about the calling key (its spend,
  budget, budget reset and expiry) on the same host, with the same key Pi uses, over HTTPS only. Keys
  without a budget show no budget. Nothing is estimated.

`quota_status` with `{"provider": "corp-llm"}`, or the overview while such a model is selected, adds a
line like `team-llm (LiteLLM gateway): reachable; budget 62% used (31.00 of 50.00 USD), resets in 9d;
key valid for 12d`.

## Command: `/quota`

In the interactive terminal UI, `/quota` shows every subscription at once, with the **remaining**
allowance of each usage window:

```text
Claude subscription  (just read)
  5-hour: 90% left, resets in 4h 42m
  weekly: 63% left, resets in 2d 14h
ChatGPT Codex subscription  (2m old)
  5-hour: 88% left, resets in 44m
  weekly: 22% left, resets in 4d 7h
DeepSeek balance 5.62 USD  (1m old)
Not connected: GitHub Copilot
```

- **`/quota`:** shows the latest readings and reads only subscriptions that have none yet.
- **`/quota refresh`:** reads again every subscription whose reading is older than the refresh
  interval (5 minutes). Newer readings are reused, never re-read; the age shows how old they are.

## Agent tool: `quota_status`

pi-quota gives the agent a `quota_status` tool, plus one rule in the system prompt: check
`quota_status` before launching a subagent. The tool also works in print mode and other sessions
without a terminal UI.

```text
Claude subscription: unknown
ChatGPT Codex subscription: usable; 5-hour: 57% left (resets in 4h 7m)
GitHub Copilot subscription: exhausted (resets in 6d 4h); monthly: 0% left (resets in 6d 4h)
DeepSeek account balance: 14.20 USD
llama.cpp router: reachable
Local candidates: llama.cpp/local-qwen3.6-35b-a3b
Usable subscription alternatives: ChatGPT Codex subscription (openai-codex, 1 model)
```

- **Without arguments:** connected providers, local router status when applicable, local model candidates,
  and usable subscriptions as alternatives. Subscription alternatives require known remaining allowance and
  name the Pi provider; the agent is told to get model IDs with `pi --list-models <provider>`.
- **With `{"provider": "openai-codex"}`:** scope the answer to that provider. Use a local provider ID
  such as `{"provider": "local-qwen4"}` or `{"provider": "llama.cpp"}` for its router state and local candidates.
  When the requested provider is local, this does not read subscription quota, even for a built-in provider ID.
- **Verdicts:** `exhausted` means a reading no more than five minutes old shows a window at 100% used
  with a future reset. If multiple windows are exhausted, the verdict reports the latest reset.
  `usable` means a fresh reading shows allowance and no reported window is exhausted. Missing,
  invalid, stale or fully expired readings give `unknown`. Account balances and local models are
  not judged by subscription windows.

The tool reuses the terminal footer's observation for the same router when available. Otherwise
it can make a bounded health check per provider, cached by endpoint for one minute in the session.
For each provider, it checks the selected local model's endpoint or a single safe endpoint in the
catalog. With no unambiguous endpoint, it reports unknown. A local candidate is a catalog entry, not a guarantee that
its model is loaded or can run. Quota verdicts and alternatives are advisory: pi-quota neither blocks
requests nor changes the selected model.

Ask the agent, for example: *"Check quota before choosing a model for the subagent."*

## Privacy and limits

- **Read-only credentials:** pi-quota only reads logins that Pi or the Claude CLI already stored. It
  never writes, refreshes or resolves them. An expired login shows `quota unknown` until Pi or the
  CLI refreshes it.
- **No secrets in output:** tokens, account emails and raw provider replies never appear in the
  footer, the `/quota` overview, the tool output or the cache.
- **At most one read per 5 minutes:** each provider is read at most once every 5 minutes, shared by
  the footer, `/quota` and the tool. With a shared cache, Pi processes using the same profile and cache
  location reuse the same reading. Only usage percentages, reset times and balances are cached.
- **Without a shared cache:** quota is still read and throttled in memory. Separate Pi processes
  may make separate requests. An unreadable provider quota stays unknown, not exhausted.
- **Unofficial endpoints:** Claude, Grok and GitHub Copilot quota come from endpoints their own apps use.
  They are not documented and may change.
- **Gateway keys:** the access key of a company gateway is only sent to that gateway's own host, and only
  to ask a LiteLLM gateway about the key itself. Tenant IDs, key aliases and the key never appear in output.
- **Not read:** DeepSeek keys that Pi resolves from an environment variable or a command, and
  GitHub Enterprise Copilot logins.

### Cache fallback order

Pi tries these locations in order:

1. **Pi profile:** `<Pi profile>/pi-quota-cache-v1/`. If the profile or a parent is group-writable, warn once per session but keep using this location if it passes the other checks. The cache directory and database remain owner-only (`0700` and `0600`).
2. **User cache:** `${XDG_CACHE_HOME:-$HOME/.cache}/pi-quota/`.
3. **Runtime directory:** `$XDG_RUNTIME_DIR/pi-quota/`, if the runtime directory is absolute, private and owned by the current user.
4. **Temporary directory:** `/tmp/pi-quota-<uid>/`, an owner-only directory under sticky `/tmp`.
5. **Memory only:** if no disk location works or SQLite is unavailable, read the provider directly, at most once per provider every five minutes per process.

Each disk fallback keeps different Pi profiles separate. A cache write failure after a successful provider read does not discard the fresh reading or trigger another provider request.

## Development

This project follows BDD: behavior is specified in `features/*.feature` first. See `AGENTS.md`.

```bash
npm install
npm run check      # types, lint, layer rules, unused code
npm run test:all   # unit tests + Cucumber
npm run verify     # all of the above + the packed-package smoke test (what CI runs)
pi -e ./src/index.ts
```

Releases: see [docs/release-workflow.md](docs/release-workflow.md).

## License

MIT
