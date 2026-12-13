---
id: task-rrv
title: Support Google AI subscription quota (Gemini CLI / Google AI Pro and Ultra)
status: "done"
priority: medium
type: feature
created_at: 2026-12-12T00:31:49Z
updated_at: 2026-12-13T23:31:03Z
created_by: human
assignee: null
depends_on: []
tags:
  - google
  - subscription
references:
  - task-tva
---

## Description

Show the remaining allowance of a Google AI subscription (Google AI Pro / Ultra, as used by Gemini CLI) in the footer, /quota and quota_status.

Open questions to settle first:
- Which Pi provider would this attach to? Pi documents only Google Gemini with an API key (GEMINI_API_KEY) and Vertex AI, neither of which is a subscription. Check whether Pi or a Pi package offers a Gemini CLI / Google subscription login; if not, follow the claude-code pattern (read the login the Gemini CLI already stored, never write or refresh it).
- Where can the usage windows be read without spending tokens (e.g. the quota endpoint the Gemini CLI uses for its /stats or usage view), which credential it needs, window labels (daily / per-minute / other) and reset times. Likely unofficial; say so in README like Claude and Grok.
- An API key on the free or paid Gemini API tier is not a subscription; decide whether it is out of scope or an account-level limit.

Same rules as other providers: read-only credentials, no tokens, emails or raw replies in output, refresh interval, unknown is not exhausted. Record sanitized fixtures, write feature scenarios first, then the provider module in src/providers/ and the README entry.

## Notes

- 2026-12-13T23:26:56Z [pi:01a271b8-eec2-77bf-af67-d108a67e69e8] note: Decisions: Pi has no Google subscription login, so new provider `google-gemini-cli` (id used historically by Pi/packages) reads the Gemini CLI login ~/.gemini/oauth_creds.json read-only (expired → unknown, never refreshed). Quota via unofficial POST cloudcode-pa.googleapis.com/v1internal:loadCodeAssist (project; or GOOGLE_CLOUD_PROJECT) + :retrieveUserQuota (buckets remainingFraction/resetTime per model). Windows: 'Pro' and 'Flash' (daily), each the most-used model of that family; _vertex duplicates skipped. Gemini API keys (free/paid tier) out of scope (not a subscription). Refresh 5 min, 1 min at ≥90%. Added postQuotaJson to shared/http.ts, window names in core/format.ts, features/gemini-subscription.feature + steps (mocked fetch, fixture creds), README/how-it-works/AGENTS/CHANGELOG. npm run verify: all green (93 unit, 105 scenarios, smoke). Not verified against a live Google account (none on this machine). Caveat: verdict marks the subscription exhausted if Pro alone is exhausted even though Flash may be usable.
- 2026-12-13T23:31:03Z [pi:01a271b8-eec2-77bf-af67-d108a67e69e8] note: Reworked on user request ("follow Codex pattern"): replaced the Gemini CLI provider with `google-ai-ultra`, Pi's own Google AI Ultra plan sign-in (Pi PR earendil-works/pi#12614, merged 2026-12-09, after installed Pi 1.8.0). Reads auth.json oauth access/expires like openai-codex/xai, never renews (DPoP is only for refresh). Quota: GET https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota with plain bearer → {remainingPercentage 0-100, resetTime, modelUsages}; one pooled monthly window 'M'. Missing remaining or resetTime → unknown (Google sometimes replies {}). Gemini API key (`google`) not tracked. Refresh 5 min, 1 min at ≥95%. Removed google-gemini-cli code, postQuotaJson, Pro/Flash names. Added features/google-ai-ultra-plan.feature + steps, detection example row, unit test for the request shape, README/how-it-works/AGENTS/CHANGELOG. npm run verify green: 94 unit, 106 scenarios, smoke OK. Not checked against a live Ultra account; the reply shape comes from Hermes' merged, live-checked implementation.
