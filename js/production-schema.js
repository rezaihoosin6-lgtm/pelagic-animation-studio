// Optional, versioned production metadata. Legacy project shapes stay intact.
export const SHOT_NAMES = ['wide', 'close', 'push', 'pull', 'panLeft', 'panRight', 'tracking'];
export const ASSET_CATEGORIES = ['character', 'background', 'prop', 'environment'];
function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid production: ${label}.`);
  return value;
}
export function requireText(value, max, label) {
  if (typeof value !== 'string' || value.length > max) throw new Error(`Invalid production: ${label} (maximum ${max} characters).`);
  return value;
}
export function requireNumber(value, min, max, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid production: ${label} must be ${min}–${max}.`);
  return value;
}
export function requireId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value) || value === 'camera') throw new Error('Invalid production: identifier.');
  return value;
}
export function choice(value, choices, label) {
  if (!choices.includes(value)) throw new Error(`Invalid production: ${label}.`);
  return value;
}
export function list(value, max, label) {
  if (!Array.isArray(value) || value.length > max) throw new Error(`Invalid production: ${label} exceeds ${max} items.`);
  return value;
}
export function uniqueId(id, ids) {
  requireId(id);
  if (ids.has(id)) throw new Error('Invalid production: duplicate identifier.');
  ids.add(id); return id;
}
export function readProduction(raw, sceneIds, assetIds) {
  record(raw, 'metadata');
  if (!raw || raw.version !== 1) throw new Error('Invalid production: unsupported metadata version.');
  const ids = new Set();
  let segments = 0;
  const cards = list(raw.cards, 50, 'storyboard').map((card) => {
    record(card, 'storyboard card');
    const duration = requireNumber(card.duration, 1, 120, 'scene duration');
    const narration = list(card.narration, 200, 'narration').map((segment) => {
      record(segment, 'narration segment');
      if (++segments > 1000) throw new Error('Invalid production: maximum 1,000 narration segments.');
      const start = requireNumber(segment.start, 0, duration, 'segment start');
      const end = requireNumber(segment.end, 0, duration, 'segment end');
      if (end <= start) throw new Error('Invalid production: narration must end after it starts.');
      return { id: uniqueId(segment.id, ids), text: requireText(segment.text, 2000, 'narration text'), start, end };
    });
    if (narration.some((segment, index) => index && segment.start < narration[index - 1].end - 0.000001)) throw new Error('Invalid production: narration segments overlap or are out of order.');
    const sceneId = card.sceneId == null ? null : requireId(card.sceneId);
    if (sceneId && !sceneIds.has(sceneId)) throw new Error('Invalid production: storyboard scene is missing.');
    if (typeof card.approved !== 'boolean') throw new Error('Invalid production: review status.');
    const references = list(card.assetIds, 50, 'asset references').map(requireId);
    if (new Set(references).size !== references.length || references.some((id) => !assetIds.has(id))) throw new Error('Invalid production: missing or repeated asset reference.');
    return { id: uniqueId(card.id, ids), title: requireText(card.title, 100, 'scene title'), duration, narration,
      visual: requireText(card.visual, 2000, 'visual description'), characters: requireText(card.characters, 1000, 'characters'),
      environment: requireText(card.environment, 1000, 'environment'), props: requireText(card.props, 1000, 'props'),
      shot: choice(card.shot, SHOT_NAMES, 'camera shot'), transition: choice(card.transition, ['cut', 'dissolve', 'fade'], 'transition'),
      template: choice(card.template ?? 'blank', ['blank', 'underwater'], 'scene template'),
      approved: card.approved, sceneId, assetIds: references };
  });
  const linked = cards.map((card) => card.sceneId).filter(Boolean);
  if (new Set(linked).size !== linked.length) throw new Error('Invalid production: multiple cards link to the same scene.');
  const segmentIds = new Set(cards.flatMap((card) => card.narration.map((segment) => segment.id)));
  const audio = raw.audio === undefined ? {} : { audio: readAudio(raw.audio, sceneIds, segmentIds) };
  return { version: 1, script: requireText(raw.script, 100000, 'script'),
    wordsPerMinute: requireNumber(raw.wordsPerMinute, 80, 240, 'narration pace'),
    styleGuide: requireText(raw.styleGuide, 2000, 'visual consistency guide'), cards, ...audio };
}

export function readAudio(raw, sceneIds, productionIds) {
  record(raw, 'audio metadata');
  if (!raw || typeof raw.subtitlesEnabled !== 'boolean') throw new Error('Invalid production: subtitle settings.');
  const ids = new Set(), mediaIds = new Set();
  const media = list(raw.media, 100, 'audio sources').map((item) => { record(item, 'audio source'); return {
    id: uniqueId(item.id, mediaIds), name: requireText(item.name, 200, 'audio filename'),
    mimeType: choice(item.mimeType, ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg', 'audio/webm', 'audio/mp4', 'audio/aac', 'audio/flac'], 'audio MIME type'),
    size: requireNumber(item.size, 1, 50 * 1024 * 1024, 'audio bytes'), duration: requireNumber(item.duration, 0.001, 7200, 'source duration'),
  }; });
  let count = 0;
  const tracks = list(raw.tracks, 12, 'audio tracks').map((track) => {
    record(track, 'audio track');
    if (typeof track.muted !== 'boolean') throw new Error('Invalid production: audio mute state.');
    return { id: uniqueId(track.id, ids), kind: choice(track.kind, ['narration', 'music', 'effects'], 'audio track kind'), name: requireText(track.name, 100, 'track name'), muted: track.muted,
      clips: list(track.clips, 1000, 'audio clips').map((clip) => {
        record(clip, 'audio cue');
        if (++count > 1000) throw new Error('Invalid production: maximum 1,000 audio clips.');
        const sceneId = clip.sceneId == null ? null : requireId(clip.sceneId);
        if (sceneId && !sceneIds.has(sceneId)) throw new Error('Invalid production: audio scene is missing.');
        const sourceId = clip.sourceId == null ? null : requireId(clip.sourceId);
        if (sourceId && !mediaIds.has(sourceId)) throw new Error('Invalid production: audio source is missing.');
        const segmentId = clip.segmentId == null ? null : requireId(clip.segmentId);
        if (segmentId && !productionIds.has(segmentId)) throw new Error('Invalid production: narration segment is missing.');
        const duration = requireNumber(clip.duration, 0.001, 6000, 'clip duration');
        const sourceIn = requireNumber(clip.sourceIn, 0, 7200, 'source in point');
        const source = media.find((item) => item.id === sourceId);
        if (source && sourceIn + duration > source.duration + 0.000001) throw new Error('Invalid production: audio clip extends beyond its real source.');
        return { id: uniqueId(clip.id, ids), sceneId, sourceId, segmentId, text: requireText(clip.text, 2000, 'audio cue text'),
          start: requireNumber(clip.start, 0, 6000, 'clip start'), duration, sourceIn, gain: requireNumber(clip.gain, 0, 1, 'clip gain') };
      }),
    };
  });
  return { media, tracks, subtitlesEnabled: raw.subtitlesEnabled };
}
