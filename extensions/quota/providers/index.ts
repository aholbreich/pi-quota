import { claudeCode } from './claude-code.ts';
import { deepseek } from './deepseek.ts';
import { githubCopilot } from './github-copilot.ts';
import { openaiCodex } from './openai-codex.ts';
import type { Provider } from './shared/types.ts';
import { xai } from './xai.ts';

export type { Provider, QuotaReader } from './shared/types.ts';

/** Every supported provider, in the order the footer, overview and quota status list them. */
export const providers: readonly Provider[] = [claudeCode, openaiCodex, githubCopilot, xai, deepseek];

export function providerById(id: string): Provider | undefined {
  return providers.find(provider => provider.id === id);
}
