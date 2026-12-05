import { splitScript, DEFAULT_STYLE } from './production.js';
import { clone, makeScene, makeObject, applyRig, applyShot, validateProject, WIDTH, HEIGHT, VERSION, round } from './engine.js';
import { createExportPlan } from './export.js';

// Local, bounded rules and authored SVG rigs. No provider, fetch, or generated
// recording is used here. Unsupported subjects must not become a generic fish.
export const AUTOMATIC_LIMITS = Object.freeze({ fps: 30, seconds: 180, shots: 50, shotSeconds: 8 });
export const AUTOMATIC_STAGES = Object.freeze([
  ['analysis', 'Analyze script'], ['assets', 'Build consistent SVG assets'],
  ['animation', 'Animate shots'], ['validation', 'Validate sequence and export'],
]);
const words = (text) => text.trim().split(/\s+/u).filter(Boolean);
const english = (alternatives) => new RegExp(`(?:^|[^\\p{L}])(?:${alternatives})(?=$|[^\\p{L}])`, 'iu');
const fishTerms = english('fish|fishes');
const diverTerms = english('diver|divers|scuba');
const waterTerms = english('ocean|oceans|sea|seas|reef|reefs|coral|underwater|marine|seabed|kelp|waves');
const unsupportedTerms = english('forest|woodland|desert|city|cities|village|space|planet|war|battle|shark|sharks|whale|whales|dolphin|dolphins|turtle|turtles|octopus|octopuses|seahorse|seahorses|submarine|ship|ships|boat|boats');
const hasFish = (text) => fishTerms.test(text) || /ماهی/u.test(text);
const hasDiver = (text) => diverTerms.test(text) || /غواص/u.test(text);
const hasWater = (text) => waterTerms.test(text) || /دریا|اقیانوس|مرجان|زیر\s*آب|جلبک|موج/u.test(text) || hasFish(text) || hasDiver(text);
const unsupported = (text) => unsupportedTerms.test(text) || /جنگل|کویر|بیابان|شهر|روستا|سیاره|نبرد|کوسه|نهنگ|دلفین|لاک[\s‌]*پشت|اختاپوس|اسب[\s‌]*دریایی|زیردریایی|کشتی|قایق/u.test(text);
const key = (time, value) => ({ time, value: round(value, 6), easing: 'smooth' });
// Keep rational frame times at full precision. Rounding each shot to six
// decimals can accumulate enough error to add an unwanted output frame.
const seconds = (frames) => frames / AUTOMATIC_LIMITS.fps;

function fingerprint(source) {
  let hash = 2166136261;
  for (const char of source) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function analyzeDocumentaryScript(source, { wordsPerMinute = 140 } = {}) {
  const draft = splitScript(source, wordsPerMinute);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(source)) throw new Error('The script contains characters that cannot be written to a valid SVG document. Remove control characters or broken Unicode.');
  // Use the original authored text: the review splitter's suggested visuals may
  // themselves mention a reef even when the input did not request one.
  if (unsupported(source)) throw new Error('Local automatic production supports underwater reefs, generic fish and divers. This script names a subject or location without a matching SVG asset. Shorten it to the supported underwater subjects.');
  if (!hasWater(source)) throw new Error('Local automatic production currently needs an underwater, reef, fish or diver script (English or Persian). Other subjects need additional SVG assets.');
  const maxWords = Math.max(1, Math.floor(wordsPerMinute * AUTOMATIC_LIMITS.shotSeconds / 60));
  const shots = [], scenes = [];
  let previousCast = [], contentFrames = 0;
  for (const [sceneIndex, card] of draft.cards.entries()) {
    const narration = card.narration.map((segment) => segment.text);
    if (!narration.length) throw new Error(`Scene ${sceneIndex + 1} needs narration text to determine its shots and timing.`);
    const context = `${card.title} ${narration.join(' ')}`;
    // Visual directives are source text, not a reason to invent narration.
    const cast = [hasFish(context) ? 'fish' : null, hasDiver(context) ? 'diver' : null].filter(Boolean);
    const selected = cast.length ? cast : previousCast;
    previousCast = selected;
    const batches = []; let batch = [];
    for (const sentence of narration) {
      const remaining = words(sentence);
      while (remaining.length) {
        if (batch.length && batch.length + remaining.length > maxWords) { batches.push(batch.join(' ')); batch = []; }
        const chunk = remaining.splice(0, maxWords - batch.length);
        batch.push(...chunk);
        if (batch.length === maxWords) { batches.push(batch.join(' ')); batch = []; }
      }
    }
    if (batch.length) batches.push(batch.join(' '));
    scenes.push({ index: sceneIndex, title: card.title, shotCount: batches.length });
    for (const [part, text] of batches.entries()) {
      const frames = Math.max(90, Math.ceil(words(text).length / wordsPerMinute * 60 * AUTOMATIC_LIMITS.fps));
      const camera = part === 0 ? (sceneIndex === 0 ? 'wide' : 'push') : selected.length ? (part % 2 ? 'tracking' : 'close') : (part % 2 ? 'panRight' : 'pull');
      shots.push({ index: shots.length, sceneIndex, title: card.title, part, text, cast: [...selected], contentFrames: frames, camera });
      contentFrames += frames;
    }
  }
  if (!shots.length || shots.length > AUTOMATIC_LIMITS.shots) throw new Error('Automatic production supports 1–50 shots. Use a shorter script.');
  if (contentFrames > AUTOMATIC_LIMITS.seconds * AUTOMATIC_LIMITS.fps) throw new Error('Estimated output exceeds the 180-second local production limit. Use a shorter script.');
  const hasPersian = /[\u0600-\u06ff]/u.test(source), hasLatin = /[a-z]/iu.test(source);
  let cursor = 0;
  for (const shot of shots) {
    // An 18-frame dissolve straddles the narration boundary. Nine-frame handles
    // preserve every word without overlapping or shortening subtitle cues.
    shot.leadFrames = shot.index ? 9 : 0;
    shot.tailFrames = shot.index < shots.length - 1 ? 9 : 0;
    shot.sequenceStartFrame = cursor - shot.leadFrames;
    cursor += shot.contentFrames;
  }
  return {
    version: 1, mode: 'local-rules', source, id: `auto-${fingerprint(source + String(wordsPerMinute))}`,
    language: hasPersian ? (hasLatin ? 'mixed' : 'fa') : 'en', wordsPerMinute,
    scenes, shots, cast: ['fish', 'diver'].filter((type) => shots.some((shot) => shot.cast.includes(type))),
    output: { width: 1920, height: 1080, fps: 30, frameCount: contentFrames, duration: contentFrames / 30 },
    limitations: ['Underwater reef illustrations with generic fish and diver rigs only; keyword rules do not perform semantic or factual research.',
      'Timing is estimated from reading pace. Narration, music and sound effects have not been recorded or generated.',
      'Only SVG animation and frame preparation are implemented. MP4 encoding and rasterization remain blocked.'],
  };
}

export function createDocumentaryAssets(analysis) {
  const asset = (name, type, category, color, base = {}) => {
    const id = `${analysis.id}-${name}`;
    const object = makeObject(type, { id: `${id}-object`, continuityId: id, name, color, base });
    if (['fish', 'diver'].includes(type)) applyRig(object, 8);
    return { id, name, category, description: 'Shared local documentary SVG design; independent instances in each shot.', duration: 8, objects: [object] };
  };
  return [
    asset('water-background', 'background', 'background', '#0b3446'),
    asset('reef', 'rock', 'prop', '#28515e', { x: 1080, y: 725, scale: 1.8, depth: 0.45 }),
    asset('kelp', 'kelp', 'prop', '#247d78', { x: 140, y: 725, scale: 1.15, depth: 1.15 }),
    asset('rays', 'rays', 'environment', '#caeada'),
    asset('particles', 'particles', 'environment', '#b2e5df'),
    asset('caustics', 'water', 'environment', '#9bd9cf'),
    asset('bubbles', 'bubbles', 'environment', '#b2e5df', { x: 900, y: 350, opacity: 0.5 }),
    ...analysis.cast.map((type) => asset(type, type, 'character', type === 'fish' ? '#edb76b' : '#dfb65d', { x: type === 'fish' ? 560 : 820, y: type === 'fish' ? 320 : 340, scale: type === 'fish' ? 1.15 : 0.85 })),
  ];
}

function composeShot(analysis, shot, assets) {
  const duration = seconds(shot.leadFrames + shot.contentFrames + shot.tailFrames);
  const scene = makeScene(`${shot.title} · ${shot.part + 1}`.slice(0, 100), duration);
  scene.id = `${analysis.id}-shot-${shot.index + 1}`;
  scene.environmentOffset = seconds(shot.sequenceStartFrame);
  scene.transition = { type: shot.tailFrames ? 'dissolve' : 'cut', duration: 0.6 };
  const used = assets.filter((asset) => asset.category !== 'character' || shot.cast.includes(asset.objects[0].type));
  for (const asset of used) {
    const object = clone(asset.objects[0]);
    object.id = `${scene.id}-${object.type}`;
    object.motionOffset = scene.environmentOffset + (object.type === 'diver' ? 0.37 : 0);
    if (asset.category === 'character') {
      applyRig(object, duration);
      const origin = object.base.x, y = object.base.y, phase = object.type === 'fish' ? 0 : 2;
      for (const [property, center, amplitude, speed] of [['x', origin, 120, 0.23], ['y', y, 20, 0.63], ['rotation', 0, 4, 0.41]]) {
        object.tracks[property] = [0, duration / 2, duration].map((time) => key(time, center + Math.sin((time + scene.environmentOffset) * speed + phase) * amplitude));
      }
    }
    if (object.type === 'kelp') object.tracks.bend = [key(0, -3), key(duration / 2, 4), key(duration, -3)];
    scene.objects.push(object);
  }
  const target = scene.objects.find((object) => object.type === (shot.cast.includes('fish') ? 'fish' : 'diver'));
  applyShot(scene, shot.camera, 0, duration, target?.id);
  return { scene, used };
}

export function composeDocumentary(analysis, assets = createDocumentaryAssets(analysis), onShot = () => {}) {
  const project = { format: 'pelagic-studio', version: VERSION, name: analysis.scenes[0].title.slice(0, 100),
    width: WIDTH, height: HEIGHT, fps: 30, assets: clone(assets), scenes: [], activeSceneId: '',
    production: { version: 1, script: analysis.source, wordsPerMinute: analysis.wordsPerMinute, styleGuide: DEFAULT_STYLE,
      cards: [], audio: { media: [], subtitlesEnabled: true, tracks: ['narration', 'music', 'effects'].map((kind) => ({
        id: `${analysis.id}-track-${kind}`, kind, name: kind === 'effects' ? 'Sound effects' : kind === 'music' ? 'Music' : 'Narration', muted: false, clips: [],
      })) } } };
  for (const shot of analysis.shots) {
    const { scene, used } = composeShot(analysis, shot, assets);
    const start = seconds(shot.leadFrames), end = seconds(shot.leadFrames + shot.contentFrames);
    const segment = { id: `${scene.id}-segment`, text: shot.text, start, end };
    project.scenes.push(scene);
    project.production.cards.push({ id: `${scene.id}-card`, title: scene.name, duration: scene.duration, narration: [segment],
      visual: 'Local underwater SVG illustration with independently animated rig joints, kelp, bubbles, particles and water light.',
      characters: shot.cast.join(', '), environment: 'Underwater reef', props: 'Shared reef and kelp designs',
      shot: shot.camera, transition: scene.transition.type, template: 'underwater', approved: false, sceneId: scene.id, assetIds: used.map((asset) => asset.id) });
    project.production.audio.tracks[0].clips.push({ id: `${scene.id}-cue`, segmentId: segment.id, sceneId: scene.id,
      sourceId: null, text: shot.text, start, duration: seconds(shot.contentFrames), sourceIn: 0, gain: 1 });
    onShot(shot.index + 1, analysis.shots.length);
  }
  project.activeSceneId = project.scenes[0].id;
  return validateProject(project);
}

export async function produceDocumentary(source, { wordsPerMinute = 140, onProgress = () => {}, signal, yieldControl = async () => {} } = {}) {
  const stage = async (id, work) => {
    signal?.throwIfAborted();
    onProgress({ stage: id, state: 'running' });
    await yieldControl(); signal?.throwIfAborted();
    const result = work();
    signal?.throwIfAborted(); onProgress({ stage: id, state: 'complete' });
    signal?.throwIfAborted();
    return result;
  };
  const analysis = await stage('analysis', () => analyzeDocumentaryScript(source, { wordsPerMinute }));
  const assets = await stage('assets', () => createDocumentaryAssets(analysis));
  const project = await stage('animation', () => composeDocumentary(analysis, assets, (completed, total) => {
    signal?.throwIfAborted(); onProgress({ stage: 'animation', state: 'running', completed, total });
  }));
  const plan = await stage('validation', () => {
    const output = createExportPlan(project);
    if (output.output.frameCount !== analysis.output.frameCount || output.output.fps !== 30) throw new Error('Automatic sequence timing did not match its frame schedule.');
    return output;
  });
  return { analysis, project, plan };
}
