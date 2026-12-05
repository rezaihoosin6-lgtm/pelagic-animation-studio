import { clone, uid, validateProject, makeScene, makeObject, applyShot, applyRig, retimeScene, RIGS } from './engine.js';
import { requireText, requireNumber } from './production-schema.js';
import { emptyAudio } from './audio.js';

export const DEFAULT_STYLE = 'Documentary illustration; consistent character proportions, wardrobe, palette, lighting and environment details across scenes.';
export const emptyProduction = () => ({ version: 1, script: '', wordsPerMinute: 140, styleGuide: DEFAULT_STYLE, cards: [] });

function sentences(text) {
  // Deliberately local rules, with the complete source retained for review.
  return (text.match(/[^.!?؟؛。！？]+(?:[.!?؟؛。！？]+|$)/gu) || []).flatMap((line) => {
    const chunks = [];
    const words = line.trim().split(/\s+/u);
    let chunk = '';
    for (const word of words) {
      if (word.length > 2000) throw new Error('A script token exceeds 2,000 characters; add spacing or scene breaks.');
      if (chunk && (chunk.length + word.length > 1200 || chunk.split(/\s+/u).length >= 55)) { chunks.push(chunk); chunk = ''; }
      chunk += `${chunk ? ' ' : ''}${word}`;
    }
    if (chunk) chunks.push(chunk);
    return chunks;
  });
}
function suggestedVisual(text) {
  if (/ocean|reef|fish|diver|underwater|coral|دریا|اقیانوس|ماهی|غواص|مرجان|زیر\s*آب|海|鱼|潜/u.test(text.toLowerCase())) return {
    environment: 'Underwater reef; cool blue water and soft surface light', characters: /diver|غواص|潜/u.test(text.toLowerCase()) ? 'Recurring reef diver; fish' : 'Recurring fish', props: 'Reef rocks and kelp',
    visual: 'Establish the underwater habitat, then show the subjects named in the narration. Reuse the same reef palette and recurring character designs.',
  };
  if (/forest|tree|woodland|森林|树/u.test(text.toLowerCase())) return {
    environment: 'Forest with consistent canopy light', characters: 'Subjects named in the narration', props: 'Trees and forest details', visual: 'Establish the forest, then show a detail that supports this narration. Confirm species and location before production.',
  };
  return { environment: 'Location described in the script; confirm with research', characters: 'Subjects named in the narration', props: 'Research-backed details from this scene', visual: `Establish the location, then illustrate: ${text.slice(0, 400)}\nReview factual details and use the shared visual guide.` };
}

export function splitScript(source, wordsPerMinute = 140) {
  requireText(source, 100000, 'script'); requireNumber(wordsPerMinute, 80, 240, 'narration pace');
  const text = source.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n').trim();
  if (!text) throw new Error('Paste or import a nonempty script.');
   const heading = /^(?:#{1,3}\s+|SCENE\s+\d+\s*[:.\-–]?\s*|(?:صحنه|سکانس)\s+[0-9۰-۹٠-٩]+\s*[:：.\-–]?\s*|场景\s*\d+\s*[:：]?\s*)(.*)$/iu;
  const lines = text.split('\n');
  const sections = [];
  if (lines.some((line) => heading.test(line.trim()))) {
    let section;
    for (const line of lines) {
      const match = line.trim().match(heading);
      if (match) { section = { title: match[1].trim() || `Scene ${sections.length + 1}`, lines: [] }; sections.push(section); }
      else if (line.trim()) { if (!section) { section = { title: 'Opening', lines: [] }; sections.push(section); } section.lines.push(line); }
    }
  } else {
    for (const block of text.split(/\n\s*\n/gu)) sections.push({ title: `Scene ${sections.length + 1}`, lines: block.split('\n') });
  }
  const cards = [];
  for (const section of sections) {
    const visualLines = section.lines.filter((line) => /^\s*(?:VISUAL|VIDEO|تصویر|تصاویر|نما|画面)\s*[:：]/iu.test(line));
    const narrationText = section.lines.filter((line) => !visualLines.includes(line)).map((line) => line.replace(/^\s*(?:NARRATION|NARRATOR|VO|راوی|گوینده|گفتار|旁白)\s*[:：]\s*/iu, '')).join(' ');
    const segments = sentences(narrationText);
    // Long paragraphs become several cards, retaining every narration segment.
    const batches = []; let batch = [], seconds = 0;
    for (const content of segments) {
      const estimate = Math.max(1, content.split(/\s+/u).length / wordsPerMinute * 60);
      if (batch.length && seconds + estimate > 115) { batches.push(batch); batch = []; seconds = 0; }
      batch.push({ text: content, seconds: estimate }); seconds += estimate;
    }
    if (batch.length || !segments.length) batches.push(batch);
    for (const [part, entries] of batches.entries()) {
      let at = 0;
      const narration = entries.map((entry) => { const start = at; at += entry.seconds; return { id: uid('segment'), text: entry.text, start: Number(start.toFixed(6)), end: Number(at.toFixed(6)) }; });
      const suggestions = suggestedVisual(narrationText);
      const authoredVisual = visualLines.map((line) => line.replace(/^\s*[^:：]+[:：]\s*/u, '')).join('\n');
      cards.push({ id: uid('card'), title: `${section.title}${part ? ` (${part + 1})` : ''}`.slice(0, 100), duration: Math.max(4, Math.ceil(at)),
        narration, ...suggestions, visual: authoredVisual || suggestions.visual, shot: cards.length ? 'push' : 'wide', transition: 'cut',
        template: suggestions.environment.startsWith('Underwater') ? 'underwater' : 'blank',
        approved: false, sceneId: null, assetIds: [] });
    }
  }
  if (cards.length > 50) throw new Error('The script needs more than 50 scenes. Import a shorter section.');
  return { ...emptyProduction(), script: source, wordsPerMinute, cards };
}

export class ProductionEditor {
  constructor(editor) { this.editor = editor; }
  get data() { return this.editor.project.production || emptyProduction(); }
  commit(change) {
    const draft = clone(this.editor.project);
    draft.production ||= emptyProduction();
    change(draft.production, draft);
    const valid = validateProject(draft);
    this.editor.project = valid;
    this.editor.dirty = true;
    return valid.production;
  }
  importScript(source, pace = 140) {
    const parsed = splitScript(source, pace);
    return this.commit((production) => {
      if (production.cards.some((card) => card.sceneId)) throw new Error('This storyboard already has linked scenes. Keep it and edit cards, or save and start a new project.');
      Object.assign(production, parsed, { styleGuide: production.styleGuide });
    });
  }
  editCard(id, field, value) {
    const allowed = ['title', 'visual', 'characters', 'environment', 'props', 'shot', 'transition', 'template', 'approved', 'duration'];
    if (!allowed.includes(field)) throw new Error('Unknown storyboard field.');
    this.commit((production) => {
      const card = production.cards.find((item) => item.id === id);
      if (!card) throw new Error('Storyboard card not found.');
      if (field === 'duration') {
        requireNumber(value, 1, 120, 'scene duration');
        const ratio = value / card.duration;
        card.narration.forEach((segment) => { segment.start *= ratio; segment.end *= ratio; });
      }
      card[field] = value;
      if (field !== 'approved') card.approved = false;
    });
  }
  editSegment(cardId, id, field, value) {
    if (!['text', 'start', 'end'].includes(field)) throw new Error('Unknown narration field.');
    this.commit((production) => {
      const card = production.cards.find((item) => item.id === cardId);
      const segment = card?.narration.find((item) => item.id === id);
      if (!segment) throw new Error('Narration segment not found.');
      segment[field] = value; card.approved = false;
    });
  }
  setStyle(value) { this.commit((production) => { production.styleGuide = value; production.cards.forEach((card) => { card.approved = false; }); }); }
  moveCard(id, direction) {
    if (![-1, 1].includes(direction)) throw new Error('Invalid storyboard order.');
    this.commit((production) => {
      const index = production.cards.findIndex((card) => card.id === id), next = index + direction;
      if (index < 0) throw new Error('Storyboard card not found.');
      if (next >= 0 && next < production.cards.length) [production.cards[index], production.cards[next]] = [production.cards[next], production.cards[index]];
    });
  }
  createScenes(cardIds = this.data.cards.filter((card) => card.approved && !card.sceneId).map((card) => card.id)) {
    if (!cardIds.length) throw new Error('Review a storyboard card before creating scenes.');
    const created = [];
    this.commit((production, project) => {
      if (new Set(cardIds).size !== cardIds.length || cardIds.some((id) => !production.cards.some((card) => card.id === id))) throw new Error('Invalid storyboard selection.');
      const cards = production.cards.filter((card) => cardIds.includes(card.id));
      if (project.scenes.length + cards.length > 50) throw new Error('A project supports up to 50 scenes.');
      for (const card of cards) {
        if (!card.approved || card.sceneId) throw new Error('Only reviewed cards without a linked scene can create scenes.');
        const scene = plannedScene(card, project.assets);
        project.scenes.push(scene); card.sceneId = scene.id; created.push(scene.id);
      }
    });
    return created;
  }
  createAsset(type, name, description = '') {
    let id;
    this.commit((production, project) => {
      if (!name.trim()) throw new Error('Name the reusable asset.');
      const object = makeObject(type, { name });
      if (RIGS[type]) applyRig(object, 10);
      id = uid('asset');
      project.assets.push({ id, name, description, category: categoryFor({ objects: [object] }), duration: 10, objects: [object] });
    });
    return id;
  }
  editAsset(id, field, value) {
    if (!['name', 'description', 'category'].includes(field)) throw new Error('Unknown asset field.');
    this.commit((production, project) => {
      const asset = project.assets.find((item) => item.id === id);
      if (!asset) throw new Error('Asset not found.');
      if (field === 'name' && !value.trim()) throw new Error('Name the reusable asset.');
      asset[field] = value;
      production.cards.filter((card) => card.assetIds.includes(id)).forEach((card) => { card.approved = false; });
    });
  }
  useAsset(cardId, assetId, remove = false) {
    this.commit((production, project) => {
      const card = production.cards.find((item) => item.id === cardId);
      if (!card || !project.assets.some((asset) => asset.id === assetId)) throw new Error('Choose a storyboard card and a library asset.');
      if (remove) card.assetIds = card.assetIds.filter((id) => id !== assetId);
      else if (!card.assetIds.includes(assetId)) card.assetIds.push(assetId);
      card.approved = false;
    });
  }
  prepareNarration() {
    this.commit((production) => {
      production.audio ||= emptyAudio();
      const track = production.audio.tracks.find((item) => item.kind === 'narration');
      if (!track) throw new Error('Create a narration track first.');
      for (const card of production.cards.filter((item) => item.sceneId)) for (const segment of card.narration) {
        if (production.audio.tracks.some((item) => item.clips.some((clip) => clip.segmentId === segment.id))) continue;
        track.clips.push({ id: uid('clip'), segmentId: segment.id, sceneId: card.sceneId, sourceId: null, text: segment.text,
          start: segment.start, duration: segment.end - segment.start, sourceIn: 0, gain: 1 });
      }
      if (!track.clips.length) throw new Error('Create scenes from the storyboard before preparing narration cues.');
    });
  }
  addAudioSource(media) { this.commit((production) => { production.audio ||= emptyAudio(); production.audio.media.push(media); }); }
  addAudioClip(kind, sourceId, start = 0, duration = null) {
    this.commit((production, project) => {
      production.audio ||= emptyAudio();
      const track = production.audio.tracks.find((item) => item.kind === kind);
      const media = production.audio.media.find((item) => item.id === sourceId);
      if (!track || !media) throw new Error('Choose a real audio source and track.');
      const scene = project.scenes.find((item) => item.id === project.activeSceneId);
      track.clips.push({ id: uid('clip'), segmentId: null, sceneId: scene.id, sourceId, text: '', start,
        duration: duration ?? Math.min(media.duration, scene.duration - start), sourceIn: 0, gain: kind === 'music' ? 0.35 : 1 });
    });
  }
  editAudioClip(id, field, value) {
    if (!['start', 'duration', 'sourceIn', 'gain', 'sourceId', 'text'].includes(field)) throw new Error('Unknown audio cue field.');
    this.commit((production) => {
      const clip = production.audio?.tracks.flatMap((track) => track.clips).find((item) => item.id === id);
      if (!clip) throw new Error('Audio cue not found.');
      clip[field] = value;
    });
  }
  removeAudioClip(id) { this.commit((production) => { for (const track of production.audio?.tracks || []) track.clips = track.clips.filter((clip) => clip.id !== id); }); }
  muteTrack(id, muted) { this.commit((production) => { const track = production.audio?.tracks.find((item) => item.id === id); if (!track) throw new Error('Track not found.'); track.muted = muted; }); }
  setSubtitles(enabled) { this.commit((production) => { production.audio ||= emptyAudio(); production.audio.subtitlesEnabled = enabled; }); }
}

export function categoryFor(asset) {
  if (asset.category) return asset.category;
  if (asset.objects.length > 1) return 'environment';
  const type = asset.objects[0]?.type;
  return RIGS[type] ? 'character' : type === 'background' ? 'background' : ['particles', 'water', 'rays', 'bubbles'].includes(type) ? 'environment' : 'prop';
}

export function assetInstances(asset, duration) {
  const objects = clone(asset.objects);
  retimeScene({ duration: asset.duration, camera: { tracks: {} }, objects }, duration);
  for (const object of objects) object.id = uid();
  return objects;
}
export function plannedScene(card, assets = []) {
  const scene = makeScene(card.title || 'Documentary scene', card.duration, card.template);
  scene.objects = scene.objects.filter((object) => object.type !== 'text');
  for (const id of card.assetIds) {
    const asset = assets.find((item) => item.id === id);
    if (!asset) throw new Error('A storyboard asset is missing.');
    scene.objects.push(...assetInstances(asset, card.duration));
  }
  scene.objects.push(makeObject('text', { name: 'Scene title', text: card.title, base: { x: 90, y: 620, depth: 0, fontSize: 36 } }));
  const target = scene.objects.find((object) => RIGS[object.type] && object.base.depth >= 0.05);
  if (['close', 'tracking'].includes(card.shot) && !target) throw new Error('Close-up or tracking needs a character asset or the underwater scaffold. Choose another shot or add a subject.');
  applyShot(scene, card.shot, 0, Math.min(3, card.duration), target?.id);
  scene.transition = { type: card.transition, duration: Math.min(1, card.duration / 2) };
  return scene;
}
