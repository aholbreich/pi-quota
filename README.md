<p align="center">
  <img src="https://raw.githubusercontent.com/aholbreich/pi-quota/main/docs/assets/logo.png" width="88" height="88" alt="pi-quota logo">
</p>

<h1 align="center">pi-quota</h1>

<p align="center">
  <b>Know what’s left before your agent spends it.</b><br>
  Subscription quota, company gateway budgets and key validity in the footer of the <a href="https://pi.dev">Pi</a> coding agent.<br>
  Your agent can check them too, before it launches a subagent.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@aholbreich/pi-quota"><img src="https://img.shields.io/npm/v/@aholbreich/pi-quota?color=3fb950&label=npm" alt="npm version"></a>
  <a href="https://github.com/aholbreich/pi-quota/actions/workflows/ci.yml"><img src="https://github.com/aholbreich/pi-quota/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/aholbreich/pi-quota/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-39c5cf" alt="MIT license"></a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/aholbreich/pi-quota/main/docs/assets/footer.png" width="880"
    alt="Pi footer with pi-quota: a Claude subscription at 82% of its 5-hour window, a LiteLLM gateway with 62% of its budget used and the key valid for 12 days, and a local model whose router answers">
</p>

```bash
pi install npm:@aholbreich/pi-quota
```

Try it for one session first with `pi -e npm:@aholbreich/pi-quota`. Tested with Pi 1.7.

## Why pi-quota

- **See the limit coming.** One bar per usage window under the model name, green to amber to red,
  with the time until it resets.
- **Your agent checks before it spends.** The `quota_status` tool tells the agent which subscriptions
  are usable, exhausted or unknown, and which alternatives still have allowance.
- **Nothing to set up.** pi-quota reads the logins Pi and the Claude CLI already store. No keys to
  paste, and it never writes a credential.
- **Company gateways, recognised on their own.** Azure API Management and LiteLLM: whether the gateway
  answers, how long your access key stays valid, and the LiteLLM budget.
- **Local models.** For llama.cpp and anything else on your machine, whether the router answers.
- **Private and light.** No tokens or emails in any output. Each provider is read at most once per
  refresh interval (2 to 15 minutes, every minute when a window is nearly used up), shared by the
  footer, `/quota` and the agent.

## Works with

| | Shows | Reads |
|---|---|---|
| **Claude** (`claude-code`) | 5-hour and weekly windows | The Claude CLI login |
| **ChatGPT Codex** (`openai-codex`) | 5-hour and weekly windows | Pi’s ChatGPT login |
| **GitHub Copilot** (`github-copilot`) | Monthly premium requests | Pi’s GitHub Copilot login |
| **Google AI Ultra plan** (`google-ai-ultra`) | Monthly allowance for coding agents | Pi’s Google AI Ultra plan sign-in |
| **Grok** (`xai`) | Weekly or monthly included credits | Pi’s xAI subscription login |
| **DeepSeek** (`deepseek`) | Account balance | The DeepSeek API key stored in Pi |
| **Azure API Management** | Up or offline, access refused, key validity | Any custom provider on the gateway |
| **LiteLLM proxy** | Up or offline, key budget and reset, key validity | Any custom provider on the proxy |
| **Local models** (`llama.cpp`, …) | Router reachable or offline | Nothing: local models have no quota |

## Three ways to look

**The footer** follows the selected model: its usage windows, its gateway, or its local router.

**`/quota`** compares every subscription at once:

```text
Claude subscription  (just read)
  5-hour: 18% left, resets in 1h 12m
  weekly: 39% left, resets in 3d
ChatGPT Codex subscription  (2m old)
  5-hour: 57% left, resets in 4h 7m
DeepSeek balance 5.62 USD  (1m old)
```

**`quota_status`** is what the agent asks before it launches a subagent:

```text
Claude subscription: usable; 5-hour: 18% left (resets in 1h 12m); weekly: 39% left (resets in 3d)
GitHub Copilot subscription: exhausted (resets in 18d); monthly: 0% left (resets in 18d)
team-llm (LiteLLM gateway): reachable; budget 62% used (31.00 of 50.00 USD), resets in 9d; key valid for 12d
Usable subscription alternatives: ChatGPT Codex subscription (openai-codex, 1 model)
```

Try: *“Check quota before choosing a model for the subagent.”*

Quota shows as unknown? **`/quota diagnose`** prints a report you can safely paste into an issue.

Unknown is never treated as exhausted, and pi-quota never blocks a request or switches your model.

## Learn more

- [How it works](https://github.com/aholbreich/pi-quota/blob/main/docs/how-it-works.md): every footer state, `/quota refresh`, `/quota diagnose`, `quota_status` verdicts,
  company gateways, local router checks, privacy and the shared cache.
- [Changelog](https://github.com/aholbreich/pi-quota/blob/main/CHANGELOG.md)

## Development

This project follows BDD: behavior is specified in `features/*.feature` first. See `AGENTS.md`.

```bash
npm install
npm run check      # types, lint, layer rules, unused code
npm run test:all   # unit tests + Cucumber
npm run verify     # all of the above + the packed-package smoke test (what CI runs)
pi -e ./src/index.ts
```

Releases: [docs/release-workflow.md](https://github.com/aholbreich/pi-quota/blob/main/docs/release-workflow.md). Brand images: `docs/assets/source/render.sh`
regenerates them from the extension’s own footer rendering.

## License

MIT © Alexander Holbreich
