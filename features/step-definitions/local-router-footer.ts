import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { detectSubscriptions } from '../../src/providers/index.ts';
import { Gateways } from '../../src/runtime/gateways.ts';
import { present } from './support/present.ts';

type Model = { provider: string; id: string; baseUrl?: string; headers?: Record<string, string> };
const local: Model = { provider: 'llama.cpp', id: 'local-qwen3.6-35b-a3b' };
const colours = new Map([['success', 32], ['error', 31], ['dim', 90]]);
const style = (colour: string, text: string) => `\x1b[${colours.get(colour) ?? 39}m${text}\x1b[39m`;
interface Response { status: number; headers: Record<string, string> }
interface RouterWorld {
  reachability: 'reachable' | 'offline' | 'unknown';
  lines: string[];
  routerModel?: Model;
  gateways?: Gateways;
  responses?: Response[];
}
/** No network in scenarios: a company gateway nobody configured is never checked. */
const unchecked = () => new Gateways({ credential: async () => undefined, probe: async () => 'unknown', keyInfo: async () => undefined });

function setModel(world: RouterWorld, name: string, baseUrl: string) {
  const slash = name.indexOf('/');
  world.routerModel = { provider: name.slice(0, slash), id: name.slice(slash + 1), baseUrl };
}
Given("the current model is {string} served from the developer's own machine", function (this: RouterWorld, name: string) {
  setModel(this, name, 'http://127.0.0.1:8081/v1');
});
Given('the current model is {string} served from elsewhere', function (this: RouterWorld, name: string) {
  setModel(this, name, 'https://models.example.invalid/v1');
});

Given('the router reachability is {string}', function (this: RouterWorld, value: RouterWorld['reachability']) {
  this.reachability = value;
});
Given('the router indicator is visible for the current local model', function (this: RouterWorld) {
  this.reachability = 'reachable';
});

async function display(world: RouterWorld, switchTo?: string) {
  const { registerQuota } = await import('../../src/index.ts');
  const handlers = new Map<string, (...args: any[]) => void>();
  const pi = { registerTool() {}, registerCommand() {}, on: (event: string, handler: (...args: any[]) => void) => handlers.set(event, handler) };
  let render: ((width: number) => string[]) | undefined;
  const ctx = { hasUI: true, mode: 'tui', cwd: '/work', model: world.routerModel ?? local,
    sessionManager: { getEntries: () => [], getSessionId: () => 'bdd', getLeafId: () => null, getSessionName: () => undefined },
    getContextUsage: () => undefined,
    ui: { setFooter(factory?: (...args: any[]) => { render: typeof render; dispose(): void }) {
      const component = factory?.({ requestRender() {} }, { fg: style }, {
        onBranchChange: () => () => {}, getGitBranch: () => null, getAvailableProviderCount: () => 2,
        getExtensionStatuses: () => new Map(),
      });
      render = component?.render;
    } },
  };
  registerQuota(pi as unknown as ExtensionAPI, async () => undefined, new Map(), async () => world.reachability,
    world.gateways ?? unchecked());
  const context = ctx as unknown as ExtensionContext;
  try {
    for (const response of world.responses ?? []) handlers.get('after_provider_response')?.(response, context);
    handlers.get('session_start')?.({}, context);
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(render);
    if (switchTo) {
      assert.ok(render(80).some(line => stripTerminalSequences(line).trim() === 'llama.cpp ● router'));
      ctx.model = { provider: switchTo, id: 'gpt-6.2-astra' };
      handlers.get('model_select')?.({ model: ctx.model }, context);
    }
    world.lines = render(80);
  } finally { handlers.get('session_shutdown')?.({}, context); }
}

When('the model footer is displayed', async function (this: RouterWorld) { await display(this); });
When('the developer switches to a model on the {string}', async function (this: RouterWorld, name: string) {
  const subscription = detectSubscriptions(new Set()).find(entry => entry.name === name);
  assert.ok(subscription);
  await display(this, subscription.provider);
});
Then('the router entry shows {string} in the {string} colour', function (this: RouterWorld, entry: string, colour: string) {
  assert.equal(this.lines.length, 3);
  assert.equal(present(this.lines[2], 'router row').trimStart(), style(colour, entry));
});
Then('the model footer shows no router indicator', function (this: RouterWorld) {
  assert.ok(this.lines.every(line => !stripTerminalSequences(line).includes('router')));
});
