import {
  WIDTH, HEIGHT, VERSION, EASINGS, clamp, clone, uid, frameTime, sampleProject,
  validateProject, makeScene, makeObject, applyRig, duplicateScene, getOwner,
  evaluate, editProperty, setKey, removeKey, keyAt, retimeScene,
  RIGS, propertiesFor, allKeys, applyShot, continuationScene, evaluateCamera,
} from './engine.js';

function nameValue(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new Error('Use a name between 1 and 100 characters.');
  return value.trim();
}

// Browser-independent editor state. Import validation completes before replacing work.
export class Editor {
  constructor(project = sampleProject()) {
    this.project = validateProject(project);
    this.selectedId = 'camera';
    this.time = 0;
    this.autoKey = true;
    this.easing = 'smooth';
    this.dirty = false;
    this.selectedKey = null;
  }

  get scene() { return this.project.scenes.find((scene) => scene.id === this.project.activeSceneId); }
  get owner() { return getOwner(this.scene, this.selectedId); }
  get pose() { return evaluate(this.owner, this.time); }

  replaceProject(input) {
    const project = validateProject(input);
    this.project = project;
    this.selectedId = 'camera';
    this.time = 0;
    this.dirty = false;
    this.selectedKey = null;
  }

  newProject() {
    const scene = makeScene('Scene 1');
    this.replaceProject({ format: 'pelagic-studio', version: VERSION, name: 'Untitled project', width: WIDTH, height: HEIGHT, fps: 30, activeSceneId: scene.id, scenes: [scene], assets: [] });
    this.dirty = true;
  }

  serialize() { return JSON.stringify(validateProject(this.project), null, 2) + '\n'; }
  markSaved() { this.dirty = false; }

  select(id) {
    if (!getOwner(this.scene, id)) throw new Error('Layer not found.');
    this.selectedId = id;
    this.selectedKey = null;
  }

  selectScene(id) {
    if (!this.project.scenes.some((scene) => scene.id === id)) throw new Error('Scene not found.');
    this.project.activeSceneId = id;
    this.selectedId = 'camera';
    this.time = 0;
    this.selectedKey = null;
  }

  seek(time, snap = true) {
    if (!Number.isFinite(time)) throw new Error('Invalid timeline position.');
    this.time = clamp(snap ? frameTime(time, this.project.fps) : time, 0, this.scene.duration);
  }

  addScene(duplicate = false) {
    if (this.project.scenes.length >= 50) throw new Error('A project supports up to 50 scenes.');
    const scene = duplicate ? duplicateScene(this.scene) : makeScene(`Scene ${this.project.scenes.length + 1}`);
    this.project.scenes.push(scene);
    this.selectScene(scene.id);
    this.dirty = true;
    return scene;
  }

  setProjectName(value) { this.project.name = nameValue(value); this.dirty = true; }
  setSceneName(value) { this.scene.name = nameValue(value); this.dirty = true; }

  setDuration(value) {
    for (const track of this.project.production?.audio?.tracks || []) {
      if (track.clips.some((clip) => clip.sceneId === this.scene.id && clip.start + clip.duration > value + 0.000001)) throw new Error('Shorten or move this scene’s audio cues before reducing its duration.');
    }
    if (this.project.production?.audio) {
      const trial = clone(this.project);
      retimeScene(trial.scenes.find((scene) => scene.id === this.scene.id), value);
      validateProject(trial);
    }
    retimeScene(this.scene, value);
    this.time = Math.min(this.time, value);
    this.selectedKey = null;
    this.dirty = true;
  }

  editableOwner() {
    const owner = this.owner;
    if (owner.locked) throw new Error('Unlock this layer before editing it.');
    return owner;
  }

  setProperty(property, value) {
    if (property === 'depth' && this.scene.camera.tracking?.targetId === this.selectedId && value < 0.05) throw new Error('Choose a different camera shot before pinning its tracked layer.');
    const key = editProperty(this.editableOwner(), property, value, this.time, this.autoKey, this.easing, this.project.fps);
    // Imported scenes may end between frame boundaries; never write past the end.
    if (key && key.time > this.scene.duration) key.time = this.scene.duration;
    this.dirty = true;
  }

  toggleKey(property) {
    const owner = this.editableOwner();
    if (keyAt(owner, property, this.time, this.project.fps)) removeKey(owner, property, this.time, this.project.fps);
    else {
      const key = setKey(owner, property, this.time, this.pose[property], this.easing, this.project.fps);
      if (key.time > this.scene.duration) key.time = this.scene.duration;
    }
    this.dirty = true;
  }

  setEasing(value) {
    if (!EASINGS.includes(value)) throw new Error('Unknown keyframe easing.');
    this.easing = value;
  }

  addLayer(type) {
    if (this.scene.objects.length >= 100) throw new Error('A scene supports up to 100 layers.');
    let object = makeObject(type);
    if (RIGS[type]) object = applyRig(object, this.scene.duration);
    this.scene.objects.push(object);
    this.selectedId = object.id;
    this.dirty = true;
    return object;
  }

  setLayerDetails(field, value) {
    const owner = this.editableOwner();
    if (owner.type === 'camera') throw new Error('Select a layer first.');
    if (field === 'name') owner.name = nameValue(value);
    else if (field === 'color') {
      if (typeof value !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(value)) throw new Error('Choose a valid color.');
      owner.color = value;
    } else if (field === 'text') {
      if (typeof value !== 'string' || value.length > 1000) throw new Error('Captions support up to 1,000 characters.');
      owner.text = value;
    } else throw new Error('Unknown layer property.');
    this.dirty = true;
  }

  toggleLayer(id, field) {
    const object = this.scene.objects.find((item) => item.id === id);
    if (!object || !['visible', 'locked'].includes(field)) throw new Error('Invalid layer control.');
    object[field] = !object[field];
    this.dirty = true;
  }

  duplicateLayer() {
    const source = this.editableOwner();
    if (source.type === 'camera') throw new Error('Select a layer first.');
    if (this.scene.objects.length >= 100) throw new Error('A scene supports up to 100 layers.');
    const object = clone(source);
    object.id = uid();
    object.continuityId = object.id;
    object.name = `${source.name} copy`.slice(0, 100);
    this.scene.objects.push(object);
    this.selectedId = object.id;
    this.dirty = true;
    return object;
  }

  removeLayer() {
    const owner = this.editableOwner();
    if (owner.type === 'camera') throw new Error('The camera cannot be removed.');
    if (this.scene.camera.tracking?.targetId === owner.id) {
      const pose = evaluateCamera(this.scene, this.time);
      for (const property of ['x', 'y']) editProperty(this.scene.camera, property, pose[property], this.time, false);
      this.scene.camera.tracking = null;
    }
    this.scene.objects = this.scene.objects.filter((object) => object.id !== owner.id);
    this.selectedId = 'camera';
    this.selectedKey = null;
    this.dirty = true;
  }

  moveLayer(direction) {
    const owner = this.editableOwner();
    if (owner.type === 'camera' || ![-1, 1].includes(direction)) throw new Error('Select a layer to reorder.');
    const objects = this.scene.objects;
    const index = objects.indexOf(owner);
    const next = index + direction;
    if (next < 0 || next >= objects.length) return;
    [objects[index], objects[next]] = [objects[next], objects[index]];
    this.dirty = true;
  }

  selectKey(ownerId, property, time) {
    const owner = getOwner(this.scene, ownerId);
    const key = owner?.tracks[property]?.find((item) => item.time === time);
    if (!key) throw new Error('Keyframe not found.');
    this.select(ownerId);
    this.selectedKey = { ownerId, property, time };
    this.seek(time, false);
  }

  get key() {
    const selected = this.selectedKey;
    return selected && getOwner(this.scene, selected.ownerId)?.tracks[selected.property]?.find((key) => key.time === selected.time);
  }

  editKey(time, value, easing) {
    const key = this.key;
    if (!key) throw new Error('Select a keyframe first.');
    const owner = this.editableOwner();
    const spec = propertiesFor(owner.type)[this.selectedKey.property];
    if (this.selectedKey.property === 'depth' && this.scene.camera.tracking?.targetId === owner.id && value < 0.05) throw new Error('Tracked layers need parallax depth of at least 0.05.');
    if (!Number.isFinite(time) || time < 0 || time > this.scene.duration || !Number.isFinite(value) || value < spec.min || value > spec.max || !EASINGS.includes(easing)) throw new Error('Enter a key time and value within the displayed limits.');
    // Preserve exact imported timestamps when editing only value or easing.
    const at = time === key.time ? time : Math.min(this.scene.duration, frameTime(time, this.project.fps));
    const keys = owner.tracks[this.selectedKey.property];
    if (keys.some((item) => item !== key && Math.abs(item.time - at) < 0.000001)) throw new Error('A keyframe already exists at this time.');
    Object.assign(key, { time: at, value, easing });
    keys.sort((a, b) => a.time - b.time);
    this.selectedKey.time = at;
    this.seek(at, false);
    this.dirty = true;
  }

  deleteSelectedKey() {
    if (!this.key) throw new Error('Select a keyframe first.');
    const { property, time } = this.selectedKey;
    removeKey(this.editableOwner(), property, time, this.project.fps);
    this.selectedKey = null;
    this.dirty = true;
  }

  adjacentKey(direction, all = false) {
    const keys = allKeys(this.scene, all ? null : this.selectedId);
    const available = keys.filter((key) => direction > 0 ? key.time > this.time + 0.000001 : key.time < this.time - 0.000001);
    const key = direction > 0 ? available[0] : available.at(-1);
    if (key) this.selectKey(key.ownerId, key.property, key.time);
  }

  applyCharacterRig() {
    const owner = this.editableOwner(), draft = applyRig(clone(owner), this.scene.duration);
    const trial = clone(this.project);
    trial.scenes.find((scene) => scene.id === this.scene.id).objects[this.scene.objects.indexOf(owner)] = draft;
    validateProject(trial);
    owner.tracks = draft.tracks;
    this.selectedKey = null;
    this.dirty = true;
  }

  cameraShot(preset, seconds, targetId) {
    const draft = clone(this.scene);
    applyShot(draft, preset, this.time, seconds, targetId);
    const trial = clone(this.project);
    trial.scenes[trial.scenes.findIndex((scene) => scene.id === draft.id)] = draft;
    validateProject(trial);
    this.scene.camera = draft.camera;
    this.select('camera');
    this.dirty = true;
  }

  setTransition(type, duration) {
    if (!['cut', 'dissolve', 'fade'].includes(type) || !Number.isFinite(duration) || duration < 0.1 || duration > Math.min(5, this.scene.duration / 2)) throw new Error('Transition duration must be 0.1–5 seconds and at most half the scene.');
    if (this.project.production?.audio) {
      const trial = clone(this.project); trial.scenes.find((scene) => scene.id === this.scene.id).transition = { type, duration }; validateProject(trial);
    }
    this.scene.transition = { type, duration };
    this.dirty = true;
  }

  continueScene() {
    if (this.project.scenes.length >= 50) throw new Error('A project supports up to 50 scenes.');
    const scene = continuationScene(this.scene);
    const index = this.project.scenes.indexOf(this.scene);
    const trial = clone(this.project); trial.scenes.splice(index + 1, 0, scene);
    validateProject(trial);
    this.project.scenes.splice(index + 1, 0, scene);
    this.selectScene(scene.id);
    this.dirty = true;
  }

  matchPreviousShot() {
    const index = this.project.scenes.indexOf(this.scene);
    const previous = this.project.scenes[index - 1];
    if (!previous) throw new Error('This is the first scene.');
    const pose = evaluateCamera(previous, previous.duration);
    const draft = clone(this.scene.camera);
    draft.tracking = null;
    for (const property of Object.keys(draft.base)) setKey(draft, property, 0, pose[property], 'smooth', this.project.fps);
    this.scene.camera = draft;
    this.dirty = true;
  }

  moveScene(direction) {
    if (![-1, 1].includes(direction)) throw new Error('Invalid scene order.');
    const index = this.project.scenes.indexOf(this.scene), next = index + direction;
    if (next < 0 || next >= this.project.scenes.length) return;
    if (this.project.production?.audio) {
      const trial = clone(this.project); [trial.scenes[index], trial.scenes[next]] = [trial.scenes[next], trial.scenes[index]]; validateProject(trial);
    }
    [this.project.scenes[index], this.project.scenes[next]] = [this.project.scenes[next], this.project.scenes[index]];
    this.dirty = true;
  }

  saveAsset(environment = false) {
    if (this.project.assets.length >= 50) throw new Error('A project supports up to 50 reusable assets.');
    const objects = environment ? this.scene.objects.filter((object) => !RIGS[object.type] && object.type !== 'text') : [this.owner];
    if (!objects.length || objects.some((object) => object.type === 'camera')) throw new Error('Select a layer or create an environment first.');
    const asset = { id: uid('asset'), name: environment ? `${this.scene.name} environment`.slice(0, 100) : this.owner.name, duration: this.scene.duration, objects: clone(objects) };
    const trial = clone(this.project); trial.assets.push(asset); validateProject(trial);
    this.project.assets.push(asset);
    this.dirty = true;
    return asset;
  }

  insertAsset(id) {
    const asset = this.project.assets.find((item) => item.id === id);
    if (!asset) throw new Error('Choose an asset from the library.');
    if (this.scene.objects.length + asset.objects.length > 100) throw new Error('A scene supports up to 100 layers.');
    const copy = clone(asset);
    retimeScene({ duration: copy.duration, camera: { tracks: {} }, objects: copy.objects }, this.scene.duration);
    for (const object of copy.objects) object.id = uid();
    const trial = clone(this.project);
    trial.scenes.find((scene) => scene.id === this.scene.id).objects.push(...copy.objects);
    validateProject(trial);
    this.scene.objects.push(...copy.objects);
    this.select(copy.objects[0].id);
    this.dirty = true;
  }
}
