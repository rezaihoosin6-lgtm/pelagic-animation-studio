import { clone } from './engine.js';
import { requireText, choice } from './production-schema.js';

export const GENERATION_KINDS = ['image', 'video', 'narration'];
export function generationRequest(project, cardId, kind) {
  choice(kind, GENERATION_KINDS, 'generation type');
  const production = project.production, card = production?.cards.find((item) => item.id === cardId);
  if (!card?.approved) throw new Error('Review the storyboard card before preparing a provider request.');
  return {
    version: 1, kind, cardId, prompt: kind === 'narration' ? card.narration.map((segment) => segment.text).join(' ') : card.visual,
    width: 1920, height: 1080, duration: card.duration,
    consistency: { styleGuide: production.styleGuide, characters: card.characters, environment: card.environment, props: card.props,
      assets: card.assetIds.map((id) => {
        const asset = project.assets.find((item) => item.id === id);
        return { id, name: asset.name, notes: asset.description || '', objects: clone(asset.objects) };
      }) },
    shot: card.shot, transition: card.transition,
  };
}

// Adapter contract only. No built-in adapter, key storage, network fallback or
// simulated output. A real backend owns credentials, provider calls and jobs.
export class GenerationProviders {
  constructor() { this.adapters = new Map(); }
  register(adapter) {
    requireText(adapter?.id, 100, 'provider ID');
    if (!adapter.id || this.adapters.has(adapter.id) || typeof adapter.isConnected !== 'function' || typeof adapter.submit !== 'function') throw new Error('Invalid or duplicate generation adapter.');
    if (!Array.isArray(adapter.kinds) || !adapter.kinds.length || adapter.kinds.some((kind) => !GENERATION_KINDS.includes(kind))) throw new Error('Invalid adapter capabilities.');
    this.adapters.set(adapter.id, adapter);
  }
  async status() {
    return Promise.all([...this.adapters.values()].map(async (adapter) => ({ id: adapter.id, kinds: [...adapter.kinds], connected: (await adapter.isConnected()) === true })));
  }
  async submit(providerId, request, { signal } = {}) {
    const adapter = this.adapters.get(providerId);
    if (!adapter || (await adapter.isConnected()) !== true) throw new Error('No connected generation provider. Connect and verify a real adapter first.');
    choice(request?.kind, adapter.kinds, 'provider capability');
    requireText(request.prompt, 10000, 'provider prompt');
    if (!request.prompt.trim()) throw new Error('Provider request needs a reviewed prompt.');
    signal?.throwIfAborted();
    const response = await adapter.submit(clone(request), { signal });
    signal?.throwIfAborted();
    choice(response?.status, ['queued', 'running', 'completed'], 'provider job status');
    requireText(response.jobId, 200, 'provider job ID');
    if (!response.jobId.trim()) throw new Error('Provider returned no job identifier.');
    const artifacts = response.artifacts || [];
    if (!Array.isArray(artifacts) || artifacts.length > 20) throw new Error('Invalid provider artifacts.');
    if (response.status === 'completed' && !artifacts.length) throw new Error('Provider completed without a real output artifact.');
    const valid = artifacts.map((artifact) => {
      const uri = new URL(artifact.uri);
      if (!['https:', 'http:'].includes(uri.protocol) || uri.username || uri.password) throw new Error('Provider artifacts need durable HTTP(S) media URLs.');
      const mimeType = requireText(artifact.mimeType, 100, 'artifact MIME type');
      const prefix = request.kind === 'narration' ? 'audio/' : `${request.kind}/`;
      if (!mimeType.startsWith(prefix)) throw new Error('Provider artifact type does not match the request.');
      return { uri: uri.href, mimeType };
    });
    return { providerId, jobId: response.jobId, status: response.status, artifacts: valid };
  }
}
