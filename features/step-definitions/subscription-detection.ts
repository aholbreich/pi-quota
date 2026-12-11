import assert from 'node:assert/strict';
import { Given, When, Then } from '@cucumber/cucumber';
import { detectSubscriptions } from '../../src/providers/index.ts';
import { present } from './support/present.ts';

interface DetectionWorld {
  connected: Set<string>;
  result: ReturnType<typeof detectSubscriptions>;
  selected: string;
}

Given('the developer is signed in to the {string} provider', function (this: DetectionWorld, provider: string) {
  (this.connected ??= new Set()).add(provider);
});
Given('the developer is not signed in to the {string} provider', function (this: DetectionWorld, provider: string) {
  (this.connected ??= new Set()).delete(provider);
});
Given('the developer uses the local model {string}', function (this: DetectionWorld, model: string) {
  this.connected = new Set([present(model.split('/')[0], 'provider')]);
});
When('the extension detects subscriptions', function (this: DetectionWorld) {
  this.result = detectSubscriptions(this.connected);
});
Then('{string} is tracked as a {string}', function (this: DetectionWorld, provider: string, kind: string) {
  this.selected = provider;
  const entry = this.result.find(entry => entry.provider === provider);
  assert.equal(entry?.connected, true);
  assert.equal(entry.kind, kind);
});
Then('it is shown as {string}', function (this: DetectionWorld, name: string) {
  assert.equal(this.result.find(entry => entry.provider === this.selected)?.name, name);
});
Then('no quota is tracked for {string}', function (this: DetectionWorld, provider: string) {
  assert.ok(!this.result.some(entry => entry.provider === provider));
});
Then('{string} is listed as not connected', function (this: DetectionWorld, provider: string) {
  assert.equal(this.result.find(entry => entry.provider === provider)?.connected, false);
});
