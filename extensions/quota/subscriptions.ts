const catalog = [
  { provider: 'claude-code', kind: 'subscription', name: 'Claude subscription' },
  { provider: 'openai-codex', kind: 'subscription', name: 'ChatGPT Codex subscription' },
  { provider: 'github-copilot', kind: 'subscription', name: 'GitHub Copilot subscription' },
  { provider: 'xai', kind: 'subscription', name: 'Grok subscription' },
  { provider: 'deepseek', kind: 'account balance', name: 'DeepSeek account balance' },
] as const;

/** Classify connected provider IDs without reading or retaining their credentials. */
export function detectSubscriptions(connectedProviders: ReadonlySet<string>) {
  return catalog.map(entry => ({ ...entry, connected: connectedProviders.has(entry.provider) }));
}
