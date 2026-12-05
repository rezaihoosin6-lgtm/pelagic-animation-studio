import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sampleProject, validateProject, makeScene, makeObject, rigFish, interpolate,
  evaluate, setKey, removeKey, editProperty, retimeScene, duplicateScene,
  allKeys, screenToWorld, frameTime, timecode, clone, keyAt,
} from '../js/engine.js';

test('the shipped sample survives JSON save and validated reload', () => {
  const project = sampleProject();
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(project))), project);
});

test('fish cycles have unique ordered keys and exactly one duration endpoint', () => {
  for (const duration of [1, 1.2, 1.2000001, 3.6, 9.6, 10, 12, 24, 60, 120]) {
    const fish = rigFish(makeObject('fish'), duration);
    for (const keys of Object.values(fish.tracks)) {
      assert.equal(keys[0].time, 0);
      assert.equal(keys.at(-1).time, duration);
      assert.equal(keys.filter((key) => key.time === duration).length, 1);
      for (let index = 1; index < keys.length; index += 1) assert.ok(keys[index].time - keys[index - 1].time >= 0.000001, `duplicate at duration ${duration}`);
    }
    const project = sampleProject();
    project.scenes = [makeScene('Regression', duration, 'underwater')];
    project.activeSceneId = project.scenes[0].id;
    assert.doesNotThrow(() => validateProject(project));
  }
});

test('interpolation handles defaults, endpoints, linear, smooth, and hold', () => {
  assert.equal(interpolate([], 1, 7), 7);
  const keys = [{ time: 0, value: 0, easing: 'linear' }, { time: 1, value: 100, easing: 'smooth' }];
  assert.equal(interpolate(keys, -1), 0);
  assert.equal(interpolate(keys, 2), 100);
  assert.equal(interpolate(keys, 0.25), 25);
  keys[0].easing = 'smooth';
  assert.equal(interpolate(keys, 0.25), 15.625);
  keys[0].easing = 'hold';
  assert.equal(interpolate(keys, 0.99), 0);
  assert.equal(interpolate(keys, 1), 100);
});

test('setKey merges timestamps that quantize to the same frame', () => {
  const fish = makeObject('fish');
  const first = setKey(fish, 'tail', 0, 3);
  assert.equal(setKey(fish, 'tail', 0.0151, 900, 'linear'), first);
  assert.equal(fish.tracks.tail.length, 1);
  assert.equal(first.value, 75);
  assert.equal(first.easing, 'linear');
});

test('setKey sorts new keys and supports the project frame rates', () => {
  for (const fps of [24, 25, 30, 60]) {
    const fish = makeObject('fish');
    setKey(fish, 'x', 1, 100, 'smooth', fps);
    setKey(fish, 'x', 0, 0, 'smooth', fps);
    setKey(fish, 'x', 0.5, 50, 'smooth', fps);
    assert.deepEqual(fish.tracks.x.map((key) => key.time), [0, frameTime(0.5, fps), 1]);
  }
});

test('an exact authored subframe key takes priority over a neighboring key', () => {
  const fish = makeObject('fish');
  fish.tracks.x = [{ time: 0.01, value: 10, easing: 'linear' }, { time: 0.02, value: 20, easing: 'linear' }];
  const exact = fish.tracks.x[1];
  assert.equal(keyAt(fish, 'x', 0.02), exact);
  assert.equal(setKey(fish, 'x', 0.02, 99), exact);
  assert.equal(fish.tracks.x[0].value, 10);
  assert.equal(fish.tracks.x[1].value, 99);
  assert.equal(fish.tracks.x.length, 2);
});

test('invalid keyframe arguments fail before changing an owner', () => {
  for (const args of [['unknown', 0, 1], ['tail', -1, 1], ['tail', NaN, 1], ['tail', 0, Infinity], ['tail', 0, 1, 'bad'], ['tail', 0, 1, 'smooth', 0]]) {
    const fish = makeObject('fish');
    const before = clone(fish);
    assert.throws(() => setKey(fish, ...args), /Invalid keyframe/);
    assert.deepEqual(fish, before);
  }
});

test('removing the final key retains the displayed pose', () => {
  const fish = makeObject('fish');
  setKey(fish, 'tail', 1, 22);
  assert.equal(removeKey(fish, 'tail', 1), true);
  assert.equal(fish.base.tail, 22);
  assert.equal(fish.tracks.tail, undefined);
  assert.equal(evaluate(fish, 1).tail, 22);
  assert.equal(removeKey(fish, 'tail', 1), false);
});

test('editing without auto key shifts the complete property track', () => {
  const fish = makeObject('fish');
  setKey(fish, 'x', 0, 100, 'linear');
  setKey(fish, 'x', 2, 200, 'linear');
  editProperty(fish, 'x', 175, 1, false);
  assert.deepEqual(fish.tracks.x.map((key) => key.value), [125, 225]);
  assert.equal(evaluate(fish, 1).x, 175);
});

test('scene retiming preserves endpoints and relative timing', () => {
  const scene = makeScene('Timing', 12, 'underwater');
  const cameraEnd = scene.camera.tracks.x.at(-1).value;
  retimeScene(scene, 6);
  assert.equal(scene.duration, 6);
  assert.equal(scene.camera.tracks.x.at(-1).time, 6);
  assert.equal(scene.camera.tracks.x.at(-1).value, cameraEnd);
  assert.ok(allKeys(scene).every((key) => key.time >= 0 && key.time <= 6));
});

test('unsafe retiming and invalid durations leave all existing keys intact', () => {
  const scene = makeScene('Dense', 10);
  scene.camera.tracks.x = [0, 0.000002, 10].map((time) => ({ time, value: 640, easing: 'linear' }));
  const before = clone(scene);
  assert.throws(() => retimeScene(scene, 1), /merge keyframes/);
  assert.deepEqual(scene, before);
  for (const value of [0, -1, 121, NaN, Infinity]) {
    assert.throws(() => retimeScene(scene, value), /duration/);
    assert.deepEqual(scene, before);
  }
});

test('duplicating scenes gives independent tracks and fresh layer IDs', () => {
  const source = makeScene('Original', 12, 'underwater');
  const copy = duplicateScene(source);
  assert.notEqual(copy.id, source.id);
  copy.objects.forEach((object, index) => assert.notEqual(object.id, source.objects[index].id));
  copy.camera.tracks.x[0].value = 999;
  assert.notEqual(source.camera.tracks.x[0].value, 999);
});

test('project validation rejects duplicate keys without mutating input', () => {
  const project = sampleProject();
  const track = project.scenes[0].objects.find((object) => object.type === 'fish').tracks.fin;
  track.push(clone(track.at(-1)));
  const before = clone(project);
  assert.throws(() => validateProject(project), /duplicate keyframe times/);
  assert.deepEqual(project, before);
});

test('project validation allowlists data and rejects invalid format and markup IDs', () => {
  const project = sampleProject();
  project.untrusted = '<script>bad()</script>';
  project.scenes[0].objects[0].onclick = 'bad()';
  const clean = validateProject(project);
  assert.equal(Object.hasOwn(clean, 'untrusted'), false);
  assert.equal(Object.hasOwn(clean.scenes[0].objects[0], 'onclick'), false);
  for (const update of [
    (value) => { value.width = 1920; },
    (value) => { value.version = 999; },
    (value) => { value.scenes[0].objects[0].id = '\"/><script>'; },
    (value) => { value.scenes[0].camera.base.zoom = NaN; },
  ]) {
    const invalid = sampleProject(); update(invalid);
    assert.throws(() => validateProject(invalid), /Invalid project/);
  }
});

test('camera inverse handles translation, zoom, and rotation', () => {
  assert.deepEqual(screenToWorld({ x: 640, y: 360 }, { x: 100, y: 200, zoom: 2, rotation: 90 }), { x: 100, y: 200 });
  const world = screenToWorld({ x: 660, y: 360 }, { x: 100, y: 200, zoom: 2, rotation: 90 });
  assert.ok(Math.abs(world.x - 100) < 0.000001);
  assert.ok(Math.abs(world.y - 210) < 0.000001);
});

test('timecode and frame snapping agree at frame boundaries', () => {
  assert.equal(timecode(61.5, 30), '01:01:15');
  assert.equal(timecode(-1), '00:00:00');
  assert.equal(frameTime(0.0151, 30), 0);
  assert.equal(frameTime(0.017, 30), 0.033333);
});
