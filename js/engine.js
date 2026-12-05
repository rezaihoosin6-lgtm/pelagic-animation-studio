import { RIGS, rigTracks } from './rigs.js';
import { readProduction, choice, ASSET_CATEGORIES, requireText } from './production-schema.js';
export { RIGS } from './rigs.js';
export const WIDTH = 1280;
export const HEIGHT = 720;
export const VERSION = 2;
export const EASINGS = ['smooth', 'linear', 'hold'];
export const TYPES = ['background', 'fish', 'diver', 'kelp', 'rock', 'bubbles', 'particles', 'rays', 'water', 'text'];

const transform = {
  x: { label: 'Position X', min: -2560, max: 3840, step: 1, unit: 'px' },
  y: { label: 'Position Y', min: -1440, max: 2160, step: 1, unit: 'px' },
  scale: { label: 'Scale', min: 0.05, max: 8, step: 0.01, unit: '×' },
  rotation: { label: 'Rotation', min: -720, max: 720, step: 1, unit: '°' },
  opacity: { label: 'Opacity', min: 0, max: 1, step: 0.01, unit: '' },
  depth: { label: 'Parallax depth', min: 0, max: 2, step: 0.05, unit: '×' },
};

export function propertiesFor(type) {
  if (type === 'camera') return {
    x: { ...transform.x, label: 'Camera X' },
    y: { ...transform.y, label: 'Camera Y' },
    zoom: { label: 'Zoom', min: 0.2, max: 5, step: 0.01, unit: '×' },
    rotation: { ...transform.rotation, label: 'Camera rotation' },
  };
  if (RIGS[type]) return { ...transform, ...RIGS[type].joints };
  if (['bubbles', 'particles', 'rays', 'water'].includes(type)) return { ...transform,
    speed: { label: 'Current speed', min: 0, max: 3, step: 0.05, unit: '×' },
  };
  if (type === 'kelp') return { ...transform, bend: { label: 'Frond bend', min: -50, max: 50, step: 1, unit: '°' } };
  if (type === 'text') return { ...transform, fontSize: { label: 'Text size', min: 10, max: 120, step: 1, unit: 'px' } };
  return { ...transform };
}

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const round = (value, places = 3) => Number(value.toFixed(places));
export const clone = (value) => JSON.parse(JSON.stringify(value));
export function uid(prefix = 'layer') {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`;
}
export function frameTime(time, fps = 30) { return round(Math.round(time * fps) / fps, 6); }
export function timecode(time, fps = 30) {
  const frames = Math.max(0, Math.round(time * fps));
  const seconds = Math.floor(frames / fps);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}:${String(frames % fps).padStart(2, '0')}`;
}

export function interpolate(keys, time, fallback = 0) {
  if (!keys?.length) return fallback;
  if (time <= keys[0].time) return keys[0].value;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.value;
  let low = 0;
  let high = keys.length - 1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (keys[middle].time <= time) low = middle;
    else high = middle;
  }
  const left = keys[low];
  const right = keys[high];
  let progress = (time - left.time) / (right.time - left.time);
  if (left.easing === 'hold') progress = 0;
  if (left.easing === 'smooth') progress = progress * progress * (3 - 2 * progress);
  return left.value + (right.value - left.value) * progress;
}

export function evaluate(owner, time, pose = {}) {
  for (const property of Object.keys(owner.base)) {
    pose[property] = interpolate(owner.tracks[property], time, owner.base[property]);
  }
  return pose;
}

export function getOwner(scene, id) { return id === 'camera' ? scene.camera : scene.objects.find((object) => object.id === id); }
export function keyAt(owner, property, time, fps = 30) {
  let nearest;
  let distance = 0.45 / fps;
  for (const key of owner.tracks[property] || []) {
    const delta = Math.abs(key.time - time);
    if (delta < distance) { nearest = key; distance = delta; }
  }
  return nearest;
}
export function setKey(owner, property, time, value, easing = 'smooth', fps = 30) {
  const spec = propertiesFor(owner.type)[property];
  if (!spec || !Number.isFinite(value) || !Number.isFinite(time) || time < 0 || !Number.isFinite(fps) || fps <= 0 || !EASINGS.includes(easing)) throw new Error('Invalid keyframe.');
  const requestedTime = time;
  time = frameTime(time, fps);
  const keys = owner.tracks[property] ||= [];
  const existing = keyAt(owner, property, requestedTime, fps) || keyAt(owner, property, time, fps);
  if (existing) { existing.value = clamp(value, spec.min, spec.max); existing.easing = easing; return existing; }
  const key = { time, value: clamp(value, spec.min, spec.max), easing };
  keys.push(key);
  keys.sort((a, b) => a.time - b.time);
  return key;
}
export function removeKey(owner, property, time, fps = 30) {
  const key = keyAt(owner, property, time, fps);
  if (!key) return false;
  // Keep the last displayed value when the final keyframe is removed.
  const value = evaluate(owner, time)[property];
  owner.tracks[property] = owner.tracks[property].filter((item) => item !== key);
  if (!owner.tracks[property].length) { owner.base[property] = value; delete owner.tracks[property]; }
  return true;
}
export function editProperty(owner, property, value, time, autoKey, easing = 'smooth', fps = 30) {
  const spec = propertiesFor(owner.type)[property];
  if (!spec || !Number.isFinite(value)) throw new Error('Enter a valid number.');
  value = clamp(value, spec.min, spec.max);
  if (autoKey) return setKey(owner, property, time, value, easing, fps);
  const delta = value - evaluate(owner, time)[property];
  owner.base[property] = clamp(owner.base[property] + delta, spec.min, spec.max);
  for (const key of owner.tracks[property] || []) key.value = clamp(key.value + delta, spec.min, spec.max);
  return null;
}
export function retimeScene(scene, duration) {
  if (!Number.isFinite(duration) || duration < 1 || duration > 120 || !Number.isFinite(scene.duration) || scene.duration <= 0) throw new Error('Scene duration must be between 1 and 120 seconds.');
  const ratio = duration / scene.duration;
  const updates = [];
  for (const owner of [scene.camera, ...scene.objects]) {
    for (const keys of Object.values(owner.tracks)) {
      const times = keys.map((key) => key.time === scene.duration ? duration : round(key.time * ratio, 6));
      if (times.some((time, index) => index > 0 && time - times[index - 1] < 0.000001)) throw new Error('Retiming would merge keyframes. Choose a longer duration.');
      updates.push({ keys, times });
    }
  }
  for (const { keys, times } of updates) keys.forEach((key, index) => { key.time = times[index]; });
  scene.duration = duration;
  if (scene.transition) scene.transition.duration = Math.min(scene.transition.duration, duration / 2);
}
export function allKeys(scene, ownerId) {
  const owners = ownerId ? [getOwner(scene, ownerId)] : [scene.camera, ...scene.objects];
  return owners.filter(Boolean).flatMap((owner) => Object.entries(owner.tracks).flatMap(([property, keys]) =>
    keys.map((key) => ({ ownerId: owner.id, property, ...key })))).sort((a, b) => a.time - b.time);
}

export function makeObject(type, options = {}) {
  if (!TYPES.includes(type)) throw new Error('Unknown layer type.');
  const names = { fish: 'Silver tang', diver: 'Reef diver', background: 'Deep water', kelp: 'Sea garden', rock: 'Reef formation', bubbles: 'Rising bubbles', particles: 'Drifting particles', rays: 'Moving light rays', water: 'Surface caustics', text: 'Documentary title' };
  const colors = { fish: '#edb76b', diver: '#dfb65d', background: '#0b3446', kelp: '#247d78', rock: '#28515e', bubbles: '#b2e5df', particles: '#b2e5df', rays: '#caeada', water: '#9bd9cf', text: '#edf4ef' };
  const base = { x: 640, y: 360, scale: 1, rotation: 0, opacity: 1, depth: 1 };
  if (type === 'background') Object.assign(base, { x: 0, y: 0 });
  if (RIGS[type]) for (const property of Object.keys(RIGS[type].joints)) base[property] = 0;
  if (['bubbles', 'particles', 'rays', 'water'].includes(type)) base.speed = 1;
  if (['particles', 'rays', 'water'].includes(type)) Object.assign(base, { x: 0, y: 0, opacity: type === 'particles' ? 0.6 : 0.35, depth: 0.4 });
  if (type === 'kelp') Object.assign(base, { x: 180, y: 700, bend: 0 });
  if (type === 'rock') Object.assign(base, { x: 1000, y: 700 });
  if (type === 'bubbles') Object.assign(base, { x: 900, y: 360 });
  if (type === 'text') Object.assign(base, { x: 100, y: 560, fontSize: 44 });
  const id = uid();
  return {
    id, continuityId: id, motionOffset: 0, type, name: names[type], visible: true, locked: false, color: colors[type],
    text: type === 'text' ? 'The quiet current' : '', base, tracks: {}, ...options,
    base: { ...base, ...options.base }, tracks: clone(options.tracks || {}),
  };
}

export function rigFish(fish, duration) {
  return applyRig(fish, duration);
}
export function applyRig(object, duration) {
  Object.assign(object.tracks, rigTracks(object.type, duration, object.motionOffset || 0));
  return object;
}
const motion = (start, end, duration, easing = 'smooth') => [
  { time: 0, value: start, easing }, { time: duration, value: end, easing },
];

export function makeScene(name = 'Untitled scene', duration = 10, template = 'blank') {
  const scene = {
    id: uid('scene'), name, duration,
    camera: { id: 'camera', type: 'camera', base: { x: 640, y: 360, zoom: 1, rotation: 0 }, tracks: {}, tracking: null },
    transition: { type: 'cut', duration: Math.min(1, duration / 2) }, environmentOffset: 0,
    objects: [],
  };
  if (template === 'underwater') {
    scene.objects.push(makeObject('background', { locked: true }));
    scene.objects.push(makeObject('rock', { name: 'Distant reef', base: { x: 1080, y: 725, scale: 1.8 }, color: '#21444f' }));
    scene.objects.at(-1).base.depth = 0.45;
    scene.objects.push(makeObject('rays'));
    scene.objects.push(makeObject('particles'));
    scene.objects.push(makeObject('water'));
    scene.objects.push(makeObject('kelp', { name: 'Kelp · left', base: { x: 120, y: 725, scale: 1.25 } }));
    scene.objects.push(makeObject('kelp', { name: 'Kelp · right', base: { x: 1160, y: 730, scale: 0.8 }, color: '#226b69' }));
    scene.objects.push(makeObject('bubbles', { name: 'Bubbles · water column', base: { x: 880, y: 360, opacity: 0.55 } }));
    const fish = rigFish(makeObject('fish', { base: { x: 580, y: 335, scale: 1.28 } }), duration);
    fish.tracks.x = motion(540, 770, duration);
    fish.tracks.y = [{ time: 0, value: 335, easing: 'smooth' }, { time: duration / 2, value: 305, easing: 'smooth' }, { time: duration, value: 335, easing: 'smooth' }];
    fish.tracks.rotation = motion(-4, 3, duration);
    scene.objects.push(fish);
    scene.objects.push(makeObject('text', { name: 'Location caption', text: 'NORTH ATLANTIC  /  28 M BELOW', base: { x: 92, y: 568, fontSize: 12, opacity: 0.65 }, color: '#a4d3cc' }));
    scene.objects.push(makeObject('text', { name: 'Film title', text: 'The quiet current', base: { x: 90, y: 622, fontSize: 45 }, color: '#eef3e9' }));
    scene.camera.tracks.x = motion(622, 666, duration);
    scene.camera.tracks.y = motion(356, 346, duration);
    scene.camera.tracks.zoom = motion(1, 1.1, duration);
  }
  return scene;
}
export function duplicateScene(source) {
  const scene = clone(source);
  scene.id = uid('scene');
  scene.name = `${source.name} copy`.slice(0, 100);
  const ids = new Map(scene.objects.map((object) => [object.id, uid()]));
  for (const object of scene.objects) object.id = ids.get(object.id);
  if (scene.camera.tracking) scene.camera.tracking.targetId = ids.get(scene.camera.tracking.targetId);
  return scene;
}
export function sampleProject() {
  const opening = makeScene('Into the blue', 12, 'underwater');
  const reef = makeScene('Along the reef', 10, 'underwater');
  const fish = reef.objects.find((object) => object.type === 'fish');
  fish.color = '#8ed3c3';
  fish.name = 'Reef explorer';
  fish.base.scale = 0.95;
  fish.tracks.x = motion(420, 840, reef.duration);
  reef.objects.find((object) => object.name === 'Film title').text = 'A world in motion';
  reef.objects.find((object) => object.name === 'Location caption').text = 'THE REEF  /  AN INTERCONNECTED WORLD';
  reef.camera.tracks.zoom = motion(1.05, 1.18, reef.duration);
  return { format: 'pelagic-studio', version: VERSION, name: 'Ocean field notes', width: WIDTH, height: HEIGHT, fps: 30, activeSceneId: opening.id, scenes: [opening, reef], assets: [] };
}

// Rebuild imported data from an allowlist; never insert imported markup or attributes.
export function validateProject(input) {
  const fail = (message) => { throw new Error(`Invalid project: ${message}`); };
  const finite = (value, min, max, label) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(label);
    return value;
  };
  const text = (value, max, label) => {
    if (typeof value !== 'string' || value.length > max) fail(label);
    return value;
  };
  const identifier = (value) => {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value) || value === 'camera') fail('layer or scene ID');
    return value;
  };
  if (!input || input.format !== 'pelagic-studio' || ![1, VERSION].includes(input.version)) fail('unsupported format or version');
  if (input.width !== WIDTH || input.height !== HEIGHT) fail('canvas must be 1280 × 720');
  if (![24, 25, 30, 60].includes(input.fps)) fail('frame rate');
  if (!Array.isArray(input.scenes) || input.scenes.length < 1 || input.scenes.length > 50) fail('use 1–50 scenes');
  let totalKeys = 0;
  const readOwner = (raw, type, duration) => {
    if (!raw || typeof raw.base !== 'object' || !raw.base || !raw.tracks || typeof raw.tracks !== 'object' || Array.isArray(raw.tracks)) fail('layer data');
    const specs = propertiesFor(type);
    const base = {};
    const tracks = {};
    for (const [property, spec] of Object.entries(specs)) {
      const legacyDefault = property === 'depth' || property === 'speed' ? 1 : property === 'head' ? 0 : undefined;
      const value = input.version === 1 && raw.base[property] === undefined ? legacyDefault : raw.base[property];
      base[property] = finite(value, spec.min, spec.max, `${property} value`);
    }
    for (const property of Object.keys(raw.tracks)) {
      if (!Object.hasOwn(specs, property)) fail('unknown animation property');
      const source = raw.tracks[property];
      if (!Array.isArray(source) || source.length > 2000) fail('too many keyframes');
      totalKeys += source.length;
      if (totalKeys > 50000) fail('project exceeds 50,000 keyframes');
      const keys = source.map((key) => {
        if (!key || !EASINGS.includes(key.easing)) fail('keyframe easing');
        return { time: finite(key.time, 0, duration, 'keyframe time'), value: finite(key.value, specs[property].min, specs[property].max, 'keyframe value'), easing: key.easing };
      }).sort((a, b) => a.time - b.time);
      if (keys.some((key, index) => index > 0 && Math.abs(key.time - keys[index - 1].time) < 0.000001)) fail('duplicate keyframe times');
      if (keys.length) tracks[property] = keys;
    }
    return { base, tracks };
  };
  const readObjects = (source, duration) => {
    if (!Array.isArray(source) || source.length > 100) fail('use up to 100 layers per scene or asset');
    const objectIds = new Set();
    return source.map((object) => {
      if (!object || !TYPES.includes(object.type)) fail('unknown layer type');
      const objectId = identifier(object.id);
      if (objectIds.has(objectId)) fail('duplicate layer ID');
      objectIds.add(objectId);
      if (typeof object.visible !== 'boolean' || typeof object.locked !== 'boolean') fail('visibility or lock state');
      if (typeof object.color !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(object.color)) fail('layer color');
      return {
        id: objectId, continuityId: identifier(object.continuityId ?? objectId), motionOffset: finite(object.motionOffset ?? 0, 0, 1000000, 'motion offset'), type: object.type, name: text(object.name, 100, 'layer name'), visible: object.visible, locked: object.locked,
        color: object.color, text: text(object.text ?? '', 1000, 'caption'), ...readOwner(object, object.type, duration),
      };
    });
  };
  const sceneIds = new Set();
  const scenes = input.scenes.map((raw) => {
    if (!raw) fail('scene data');
    const id = identifier(raw.id);
    if (sceneIds.has(id)) fail('duplicate scene ID');
    sceneIds.add(id);
    const duration = finite(raw.duration, 1, 120, 'scene duration (1–120 seconds)');
    const camera = { id: 'camera', type: 'camera', ...readOwner(raw.camera, 'camera', duration), tracking: null };
    const objects = readObjects(raw.objects, duration);
    if (raw.camera.tracking != null) {
      const targetId = identifier(raw.camera.tracking.targetId);
      const target = objects.find((object) => object.id === targetId);
      if (!target) fail('camera tracking target');
      if (target.base.depth < 0.05 || target.tracks.depth?.some((key) => key.value < 0.05)) fail('tracked layers need parallax depth of at least 0.05');
      camera.tracking = { targetId };
    }
    const transition = raw.transition ?? { type: 'cut', duration: Math.min(1, duration / 2) };
    if (!['cut', 'dissolve', 'fade'].includes(transition.type)) fail('scene transition');
    return { id, name: text(raw.name, 100, 'scene name'), duration, camera, objects,
      transition: { type: transition.type, duration: finite(transition.duration, 0.1, Math.min(5, duration / 2), 'transition duration') },
      environmentOffset: finite(raw.environmentOffset ?? 0, 0, 1000000, 'environment offset') };
  });
  if (!Array.isArray(input.assets ?? []) || (input.assets?.length ?? 0) > 50) fail('use up to 50 reusable assets');
  const assetIds = new Set();
  const assets = (input.assets ?? []).map((asset) => {
    if (!asset) fail('asset');
    const id = identifier(asset.id);
    if (assetIds.has(id)) fail('duplicate asset ID');
    assetIds.add(id);
    const duration = finite(asset.duration, 1, 120, 'asset duration');
    const metadata = asset.category === undefined ? {} : { category: choice(asset.category, ASSET_CATEGORIES, 'asset category') };
    if (asset.description !== undefined) metadata.description = requireText(asset.description, 2000, 'asset consistency notes');
    return { id, name: text(asset.name, 100, 'asset name'), duration, objects: readObjects(asset.objects, duration), ...metadata };
  });
  const production = input.production === undefined ? {} : { production: readProduction(input.production, sceneIds, assetIds) };
  for (const track of production.production?.audio?.tracks || []) for (const clip of track.clips) {
    const duration = clip.sceneId ? scenes.find((scene) => scene.id === clip.sceneId).duration : sequenceSchedule({ scenes }).at(-1).end;
    if (clip.start + clip.duration > duration + 0.000001) fail('audio cue exceeds its scene or sequence duration');
  }
  return { format: 'pelagic-studio', version: VERSION, name: text(input.name, 100, 'project name'), width: WIDTH, height: HEIGHT, fps: input.fps, activeSceneId: sceneIds.has(input.activeSceneId) ? input.activeSceneId : scenes[0].id, scenes, assets, ...production };
}

// A depth of zero pins a layer to the screen; one retains Phase 1 geometry.
export function cameraAtDepth(camera, depth = 1) {
  return { x: WIDTH / 2 + (camera.x - WIDTH / 2) * depth, y: HEIGHT / 2 + (camera.y - HEIGHT / 2) * depth,
    zoom: camera.zoom ** depth, rotation: camera.rotation * depth };
}
export function evaluateCamera(scene, time, pose = {}) {
  const camera = evaluate(scene.camera, time, pose);
  const target = scene.camera.tracking && scene.objects.find((object) => object.id === scene.camera.tracking.targetId);
  if (target) {
    const offset = trackingOffset(scene, target, time);
    camera.x += offset.x;
    camera.y += offset.y;
  }
  return camera;
}
function trackingOffset(scene, target, time) {
  const origin = evaluate(target, 0), pose = evaluate(target, time), camera = evaluate(scene.camera, 0);
  if (pose.depth < 0.05) return { x: 0, y: 0 };
  return { x: (pose.x - origin.x + (camera.x - 640) * (origin.depth - pose.depth)) / pose.depth,
    y: (pose.y - origin.y + (camera.y - 360) * (origin.depth - pose.depth)) / pose.depth };
}

export const SHOTS = { wide: 'Wide establishing', close: 'Close-up', push: 'Slow push in', pull: 'Slow pull out', panLeft: 'Pan left', panRight: 'Pan right', tracking: 'Track selected subject' };
export function applyShot(scene, preset, time, seconds, targetId = null) {
  if (!Object.hasOwn(SHOTS, preset) || !Number.isFinite(time) || time < 0 || time >= scene.duration || !Number.isFinite(seconds) || seconds <= 0) throw new Error('Choose a shot before the end of the scene.');
  const target = scene.objects.find((object) => object.id === targetId);
  if (['tracking', 'close'].includes(preset) && !target) throw new Error('Choose a subject for this shot.');
  if (preset === 'tracking' && (target.base.depth < 0.05 || target.tracks.depth?.some((key) => key.value < 0.05))) throw new Error('Tracking subjects need parallax depth of at least 0.05.');
  const start = evaluateCamera(scene, time);
  const end = { ...start };
  if (preset === 'wide') Object.assign(end, { x: 640, y: 360, zoom: 0.85, rotation: 0 });
  if (preset === 'close') Object.assign(end, { x: evaluate(target, time).x, y: evaluate(target, time).y, zoom: 1.65 });
  if (preset === 'push') end.zoom *= 1.25;
  if (preset === 'pull') end.zoom /= 1.25;
  if (preset === 'panLeft') end.x -= 240;
  if (preset === 'panRight') end.x += 240;
  if (preset === 'tracking') {
    const offset = trackingOffset(scene, target, time);
    for (const property of ['x', 'y']) start[property] -= offset[property];
    Object.assign(end, start);
  }
  const until = Math.min(scene.duration, time + seconds);
  // Bake an existing follow into all authored camera samples before detaching it.
  if (scene.camera.tracking) {
    const samples = new Set([0, scene.duration, ...allKeys(scene, 'camera').map((key) => key.time)]);
    const tracked = scene.objects.find((object) => object.id === scene.camera.tracking.targetId);
    for (const property of ['x', 'y']) for (const key of tracked?.tracks[property] || []) samples.add(key.time);
    const poses = [...samples].sort((a, b) => a - b).map((at) => ({ time: at, pose: evaluateCamera(scene, at) }));
    for (const property of ['x', 'y']) scene.camera.tracks[property] = poses.map(({ time: at, pose }) => ({ time: at, value: pose[property], easing: 'smooth' }));
  }
  scene.camera.tracking = preset === 'tracking' ? { targetId } : null;
  for (const [property, spec] of Object.entries(propertiesFor('camera'))) {
    const keys = (scene.camera.tracks[property] || []).filter((key) => key.time < time - 0.000001 || key.time > until + 0.000001);
    keys.push({ time, value: clamp(start[property], spec.min, spec.max), easing: 'smooth' }, { time: until, value: clamp(end[property], spec.min, spec.max), easing: 'smooth' });
    scene.camera.tracks[property] = keys.sort((a, b) => a.time - b.time);
  }
}

export function sequenceSchedule(project) {
  let start = 0;
  return project.scenes.map((scene, index) => {
    const next = project.scenes[index + 1];
    const overlap = next && scene.transition.type !== 'cut' ? Math.min(scene.transition.duration, next.duration / 2) : 0;
    const item = { scene, start, end: start + scene.duration, overlap };
    start = item.end - overlap;
    return item;
  });
}
export function sequenceFrame(project, time, schedule = sequenceSchedule(project)) {
  time = clamp(time, 0, schedule.at(-1).end);
  const index = schedule.findIndex((item, i) => time < item.end - item.overlap || i === schedule.length - 1);
  const item = schedule[index];
  // During overlaps retain the outgoing shot and blend the incoming shot on top.
  const previous = schedule[index - 1];
  if (previous?.overlap && time < previous.end) {
    const progress = clamp((time - item.start) / previous.overlap, 0, 1);
    return { scene: previous.scene, time: time - previous.start, next: item.scene, nextTime: time - item.start, mix: progress * progress * (3 - 2 * progress), transition: previous.scene.transition.type };
  }
  return { scene: item.scene, time: time - item.start, next: null, nextTime: 0, mix: 0, transition: 'cut' };
}

export function continuationScene(source) {
  const scene = duplicateScene(source);
  scene.name = `${source.name} continued`.slice(0, 100);
  scene.environmentOffset += source.duration;
  scene.camera.base = evaluateCamera(source, source.duration);
  scene.camera.tracks = {};
  scene.objects.forEach((object, index) => {
    const original = source.objects[index];
    const end = evaluate(original, source.duration);
    object.base = end;
    object.tracks = {};
    object.motionOffset += source.duration;
    if (RIGS[object.type]) {
      applyRig(object, scene.duration);
      for (const property of Object.keys(RIGS[object.type].joints)) object.tracks[property][0].value = end[property];
    }
    for (const property of ['x', 'y']) {
      if (!original.tracks[property]?.length) continue;
      const spec = propertiesFor(object.type)[property];
      object.tracks[property] = motion(end[property], clamp(end[property] + end[property] - evaluate(original, 0)[property], spec.min, spec.max), scene.duration);
    }
  });
  return scene;
}

export function screenToWorld(point, camera) {
  const angle = camera.rotation * Math.PI / 180;
  const x = (point.x - WIDTH / 2) / camera.zoom;
  const y = (point.y - HEIGHT / 2) / camera.zoom;
  return { x: camera.x + x * Math.cos(angle) - y * Math.sin(angle), y: camera.y + x * Math.sin(angle) + y * Math.cos(angle) };
}
