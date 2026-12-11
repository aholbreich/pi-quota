import assert from 'node:assert/strict';
import test from 'node:test';
import { providerById, providers } from '../extensions/quota/providers/index.ts';

test('every provider in the registry is complete and listed once', () => {
  assert.equal(new Set(providers.map(provider => provider.id)).size, providers.length);
  for (const provider of providers) {
    assert.ok(provider.name && provider.footerName, provider.id);
    assert.equal(typeof provider.findReader, 'function', provider.id);
    // A subscription without window labels would cache nothing and always be reported unknown.
    if (provider.kind === 'subscription') assert.ok(provider.windowLabels.length > 0, provider.id);
    else assert.equal(provider.windowLabels.length, 0, provider.id);
    assert.equal(providerById(provider.id), provider);
  }
  assert.equal(providerById('llama.cpp'), undefined);
});
