import test from 'node:test';
import assert from 'node:assert/strict';
import { GenerationProviders, generationRequest } from '../js/providers.js';
import { ProductionEditor } from '../js/production.js';
import { Editor } from '../js/editor.js';

test('default generation interface has no provider and never manufactures media', async () => {
  const providers = new GenerationProviders(); assert.deepEqual(await providers.status(), []);
  await assert.rejects(providers.submit('missing', { kind: 'image', prompt: 'Reef' }), /No connected/);
});

test('reviewed provider-neutral requests include continuity references and require explicit review', () => {
  const editor = new Editor(), production = new ProductionEditor(editor);
  production.importScript('Fish gather on the reef.'); const card = production.data.cards[0];
  assert.throws(() => generationRequest(editor.project, card.id, 'image'), /Review/);
  const asset = production.createAsset('fish', 'Tala', 'Retain amber markings');
  production.useAsset(card.id, asset); production.editCard(card.id, 'approved', true);
  const request = generationRequest(editor.project, card.id, 'image');
  assert.equal(request.width, 1920); assert.equal(request.height, 1080);
  assert.equal(request.consistency.assets[0].notes, 'Retain amber markings');
  request.consistency.assets[0].objects[0].color = '#000000';
  assert.notEqual(editor.project.assets[0].objects[0].color, '#000000');
  assert.equal(generationRequest(editor.project, card.id, 'narration').prompt, 'Fish gather on the reef.');
});

test('adapter contract verifies connection, capability, cancellation and real result metadata (test adapter only)', async () => {
  const providers = new GenerationProviders(); let connected = false, calls = 0;
  let output = { status: 'completed', jobId: 'test-job', artifacts: [{ uri: 'https://example.test/asset.png', mimeType: 'image/png' }] };
  providers.register({ id: 'contract-test-only', kinds: ['image'], isConnected: async () => connected, submit: async () => { calls++; return output; } });
  const request = { kind: 'image', prompt: 'Reviewed reef' };
  await assert.rejects(providers.submit('contract-test-only', request), /No connected/); assert.equal(calls, 0);
  connected = true;
  await assert.rejects(providers.submit('contract-test-only', { kind: 'video', prompt: 'Reef' }), /capability/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(providers.submit('contract-test-only', request, { signal: controller.signal })); assert.equal(calls, 0);
  const result = await providers.submit('contract-test-only', request); assert.equal(result.artifacts[0].mimeType, 'image/png');
  output = { status: 'completed', jobId: 'test-job', artifacts: [] };
  await assert.rejects(providers.submit('contract-test-only', request), /without a real output/);
  output.artifacts = [{ uri: 'javascript:alert(1)', mimeType: 'image/png' }];
  await assert.rejects(providers.submit('contract-test-only', request), /durable HTTP/);
});
