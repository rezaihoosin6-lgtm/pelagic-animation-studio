import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../js/editor.js';
import { rigTracks, jointTransform } from '../js/rigs.js';
import {
  RIGS, TYPES, SHOTS, sampleProject, makeScene, makeObject, applyRig, evaluate, evaluateCamera,
  cameraAtDepth, screenToWorld, validateProject, clone, sequenceFrame, sequenceSchedule,
  continuationScene, duplicateScene, applyShot, propertiesFor,
} from '../js/engine.js';
import { renderSVG, particlePosition, rayTransform } from '../js/renderer.js';

test('Phase 1 projects migrate without changing authored transforms, tracks or anatomy', () => {
  const legacy = sampleProject(); legacy.version = 1; delete legacy.assets;
  for (const scene of legacy.scenes) {
    delete scene.transition; delete scene.environmentOffset; delete scene.camera.tracking;
    scene.objects = scene.objects.filter((object) => !['particles', 'rays', 'water'].includes(object.type));
    for (const object of scene.objects) {
      delete object.continuityId; delete object.motionOffset;
      delete object.base.depth; delete object.base.speed; delete object.base.head; delete object.tracks.head;
    }
  }
  const before = clone(legacy);
  const migrated = validateProject(legacy);
  assert.equal(migrated.version, 2); assert.deepEqual(legacy, before);
  for (const [index, scene] of migrated.scenes.entries()) {
    scene.objects.forEach((object, i) => {
      assert.equal(object.base.depth, 1);
      assert.deepEqual(object.tracks, legacy.scenes[index].objects[i].tracks);
      for (const [property, value] of Object.entries(legacy.scenes[index].objects[i].base)) assert.equal(object.base[property], value);
    });
  }
  assert.deepEqual(validateProject(migrated), migrated);
});

test('shared rigs are immutable and every joint has independent bounded swim tracks', () => {
  assert.ok(Object.isFrozen(RIGS.diver.pivots.head));
  for (const type of Object.keys(RIGS)) {
    const first = applyRig(makeObject(type), 9.6), second = applyRig(makeObject(type), 9.6);
    for (const property of Object.keys(RIGS[type].joints)) {
      const keys = first.tracks[property], spec = propertiesFor(type)[property];
      assert.equal(keys[0].time, 0); assert.equal(keys.at(-1).time, 9.6);
      assert.ok(keys.every((key, index) => key.value >= spec.min && key.value <= spec.max && (!index || key.time > keys[index - 1].time)));
      assert.match(jointTransform(type, property, 20), /rotate\(20\)/);
    }
    const property = Object.keys(first.tracks)[0];
    first.tracks[property][0].value = 60;
    assert.notEqual(second.tracks[property][0].value, 60);
    assert.notEqual(evaluate(second, 0)[property], evaluate(second, 0.2)[property]);
  }
  assert.throws(() => rigTracks('unknown', 10));
});

test('resetting a character rig preserves authored movement and proportions and respects locks', () => {
  const editor = new Editor(); const fish = editor.scene.objects.find((object) => object.type === 'fish');
  editor.select(fish.id); editor.seek(1); editor.setProperty('tail', 55); editor.setProperty('scale', 1.7);
  const x = clone(fish.tracks.x), scale = clone(fish.tracks.scale), base = clone(fish.base);
  editor.applyCharacterRig();
  assert.deepEqual(fish.tracks.x, x); assert.deepEqual(fish.tracks.scale, scale); assert.deepEqual(fish.base, base);
  assert.notEqual(evaluate(fish, 1).tail, 55);
  fish.locked = true; const before = editor.serialize();
  assert.throws(() => editor.applyCharacterRig(), /Unlock/); assert.equal(editor.serialize(), before);
});

test('diver nested limbs and fish heads are real independent SVG joints', () => {
  const scene = makeScene('Rigs');
  for (const type of ['fish', 'diver']) scene.objects.push(applyRig(makeObject(type), scene.duration));
  const svg = renderSVG(scene, 0.3);
  for (const rig of Object.values(RIGS)) for (const property of Object.keys(rig.joints)) assert.ok(svg.includes(`data-part="${property}"`));
  assert.match(svg, /data-part="armLeft"[\s\S]*data-part="forearmLeft"/);
  const proportions = clone(RIGS);
  scene.objects[1].base.scale = 3; renderSVG(scene, 4);
  assert.deepEqual(RIGS, proportions);
  assert.notEqual(svg, renderSVG(scene, 0.6));
});

test('depth projection and inverse dragging agree for pinned, distant and foreground layers', () => {
  const camera = { x: 900, y: 480, rotation: 35, zoom: 1.8 };
  assert.deepEqual(cameraAtDepth(camera, 0), { x: 640, y: 360, rotation: 0, zoom: 1 });
  assert.deepEqual(cameraAtDepth(camera, 1), camera);
  for (const depth of [0, 0.25, 1, 1.7, 2]) {
    const view = cameraAtDepth(camera, depth), world = { x: 500, y: 200 };
    const angle = -view.rotation * Math.PI / 180;
    const dx = world.x - view.x, dy = world.y - view.y;
    const screen = { x: 640 + (dx * Math.cos(angle) - dy * Math.sin(angle)) * view.zoom, y: 360 + (dx * Math.sin(angle) + dy * Math.cos(angle)) * view.zoom };
    const result = screenToWorld(screen, view);
    assert.ok(Math.abs(result.x - world.x) < 0.000001 && Math.abs(result.y - world.y) < 0.000001);
  }
});

test('every shot preset creates smooth bounded keys and tracking follows subject displacement', () => {
  for (const preset of Object.keys(SHOTS)) {
    const scene = makeScene('Shot', 10, 'underwater');
    const target = scene.objects.find((object) => object.type === 'fish');
    const before = evaluateCamera(scene, 2);
    applyShot(scene, preset, 2, 3, target.id);
    const start = evaluateCamera(scene, 2);
    for (const property of Object.keys(start)) assert.ok(Math.abs(start[property] - before[property]) < 0.000001, `${preset} ${property} start continuity`);
    for (const keys of Object.values(scene.camera.tracks)) assert.ok(keys.some((key) => key.time === 5 && key.easing === 'smooth'));
    if (preset === 'tracking') {
      // Existing authored camera keys outside the interval are preserved.
      const cameraDelta = evaluateCamera(scene, 4).x - evaluateCamera(scene, 2).x;
      assert.ok(Math.abs(cameraDelta - (evaluate(target, 4).x - evaluate(target, 2).x)) < 0.000001);
    }
    const project = sampleProject(); project.scenes = [scene]; project.activeSceneId = scene.id;
    assert.doesNotThrow(() => validateProject(project));
  }
});

test('invalid shots are atomic and tracked subjects survive scene duplication', () => {
  const editor = new Editor(); const original = editor.serialize();
  assert.throws(() => editor.cameraShot('tracking', 3, 'missing'));
  assert.equal(editor.serialize(), original);
  const fish = editor.scene.objects.find((object) => object.type === 'fish');
  editor.cameraShot('tracking', 3, fish.id);
  const duplicate = duplicateScene(editor.scene);
  assert.equal(duplicate.camera.tracking.targetId, duplicate.objects.find((object) => object.type === 'fish').id);
  assert.notEqual(duplicate.camera.tracking.targetId, fish.id);
});

test('camera tracking compensates for parallax depth and rejects screen-pinned targets', () => {
  const scene = makeScene('Depth tracking', 10), fish = makeObject('fish');
  fish.base.depth = 0.4; scene.objects.push(fish);
  fish.tracks.x = [{ time: 0, value: 400, easing: 'linear' }, { time: 10, value: 800, easing: 'linear' }];
  applyShot(scene, 'tracking', 0, 10, fish.id);
  const start = evaluate(fish, 0).x - cameraAtDepth(evaluateCamera(scene, 0), 0.4).x;
  const end = evaluate(fish, 10).x - cameraAtDepth(evaluateCamera(scene, 10), 0.4).x;
  assert.ok(Math.abs(start - end) < 0.000001);
  fish.base.depth = 0;
  assert.throws(() => applyShot(scene, 'tracking', 0, 10, fish.id), /parallax depth/);
});

test('independent environment layers animate deterministically and zero current freezes their motion', () => {
  for (const type of ['particles', 'water', 'rays', 'bubbles']) {
    const scene = makeScene(type); const object = makeObject(type); scene.objects.push(object);
    assert.notEqual(renderSVG(scene, 0), renderSVG(scene, 1));
    assert.equal(renderSVG(scene, 1), renderSVG(scene, 1));
    object.base.speed = 0;
    assert.equal(renderSVG(scene, 0), renderSVG(scene, 5));
  }
  assert.notDeepEqual(particlePosition(3, 0), particlePosition(3, 1));
  assert.notEqual(rayTransform(0), rayTransform(1));
  assert.ok(TYPES.includes('diver'));
});

test('scene-scoped gradients prevent collisions while two scenes overlap', () => {
  const project = sampleProject();
  const ids = project.scenes.flatMap((scene) => [...renderSVG(scene).matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
  assert.equal(new Set(ids).size, ids.length);
});

test('sequence cuts, cross dissolves and fades choose correct scenes at exact boundaries', () => {
  for (const type of ['cut', 'dissolve', 'fade']) {
    const project = sampleProject(); project.scenes[0].transition = { type, duration: 2 };
    const schedule = sequenceSchedule(project), overlap = type === 'cut' ? 0 : 2;
    assert.equal(schedule[1].start, 12 - overlap);
    assert.equal(schedule.at(-1).end, 22 - overlap);
    const first = sequenceFrame(project, 0); assert.equal(first.scene.id, project.scenes[0].id);
    if (overlap) {
      const blend = sequenceFrame(project, 11);
      assert.equal(blend.scene.id, project.scenes[0].id); assert.equal(blend.next.id, project.scenes[1].id);
      assert.equal(blend.mix, 0.5); assert.equal(blend.time, 11); assert.equal(blend.nextTime, 1);
    }
    assert.equal(sequenceFrame(project, 12).scene.id, project.scenes[1].id);
    assert.equal(sequenceFrame(project, 999).time, 10);
  }
});

test('short adjacent scenes clamp overlaps without triple compositing or negative times', () => {
  const project = sampleProject(); project.scenes = [makeScene('A', 10), makeScene('B', 1), makeScene('C', 1)];
  project.scenes[0].transition = { type: 'dissolve', duration: 5 };
  project.scenes[1].transition = { type: 'fade', duration: 0.5 };
  const schedule = sequenceSchedule(project);
  assert.equal(schedule[0].overlap, 0.5); assert.equal(schedule.at(-1).end, 11);
  for (let time = 0; time <= 11; time += 0.01) {
    const frame = sequenceFrame(project, time);
    assert.ok(frame.time >= 0 && frame.time <= frame.scene.duration);
    if (frame.next) assert.ok(frame.nextTime >= 0 && frame.nextTime <= frame.next.duration);
  }
});

test('continuations preserve every final pose, water phase, camera and actor identity', () => {
  const source = makeScene('Continuity', 9.6, 'underwater');
  source.objects.push(applyRig(makeObject('diver'), source.duration));
  source.camera.tracking = { targetId: source.objects.find((object) => object.type === 'fish').id };
  const next = continuationScene(source);
  assert.deepEqual(evaluateCamera(next, 0), evaluateCamera(source, source.duration));
  assert.equal(next.environmentOffset, source.environmentOffset + source.duration);
  source.objects.forEach((object, index) => {
    assert.notEqual(next.objects[index].id, object.id);
    assert.equal(next.objects[index].continuityId, object.continuityId);
    assert.deepEqual(evaluate(next.objects[index], 0), evaluate(object, source.duration));
  });
});

test('keyframe time, value and easing edits are atomic on collisions and respect locks', () => {
  const editor = new Editor();
  editor.selectKey('camera', 'x', 0);
  editor.editKey(1, 700, 'linear');
  assert.equal(editor.key.time, 1); assert.equal(editor.key.value, 700); assert.equal(editor.key.easing, 'linear');
  const before = editor.serialize();
  assert.throws(() => editor.editKey(12, 800, 'smooth'), /already exists/);
  assert.equal(editor.serialize(), before);
  assert.throws(() => editor.editKey(-1, 800, 'smooth'));
  editor.deleteSelectedKey(); assert.equal(editor.key, null);
  const fish = editor.addLayer('fish'); fish.locked = true;
  editor.selectKey(fish.id, 'tail', 0);
  assert.throws(() => editor.editKey(1, 10, 'linear'), /Unlock/);
  assert.throws(() => editor.deleteSelectedKey(), /Unlock/);
});

test('exact imported subframe keys keep their time when editing their value', () => {
  const editor = new Editor();
  editor.scene.camera.tracks.x = [{ time: 0.011, value: 10, easing: 'smooth' }, { time: 0.02, value: 20, easing: 'smooth' }];
  editor.selectKey('camera', 'x', 0.02); editor.editKey(0.02, 30, 'hold');
  assert.equal(editor.key.time, 0.02);
  editor.deleteSelectedKey(); assert.equal(editor.scene.camera.tracks.x[0].time, 0.011);
});

test('assets, environments, continued scenes and new properties survive JSON round trips independently', () => {
  const editor = new Editor(); const fish = editor.scene.objects.find((object) => object.type === 'fish');
  editor.select(fish.id); const asset = editor.saveAsset(); const environment = editor.saveAsset(true);
  editor.continueScene(); const originalCount = editor.scene.objects.length;
  editor.insertAsset(asset.id); const instance = editor.owner;
  assert.equal(instance.continuityId, fish.continuityId); assert.notEqual(instance.id, fish.id);
  editor.setProperty('tail', 55);
  assert.notEqual(asset.objects[0].tracks.tail[0].value, 55);
  editor.insertAsset(environment.id); assert.equal(editor.scene.objects.length, originalCount + 1 + environment.objects.length);
  const data = editor.serialize(); const restored = new Editor(JSON.parse(data));
  assert.equal(restored.serialize(), data);
});

test('asset insertion retimes without changing stored assets and enforces layer limits atomically', () => {
  const editor = new Editor(); editor.addLayer('diver'); const asset = editor.saveAsset();
  editor.addScene(); editor.setDuration(5); const before = clone(asset);
  editor.insertAsset(asset.id); assert.equal(editor.owner.tracks.head.at(-1).time, 5);
  assert.deepEqual(asset, before);
  while (editor.scene.objects.length < 100) editor.scene.objects.push(makeObject('rock'));
  const data = editor.serialize(); assert.throws(() => editor.insertAsset(asset.id), /100 layers/);
  assert.equal(editor.serialize(), data);
});

test('invalid tracking, transitions, depths, assets and rig keys are rejected before replacing work', () => {
  for (const corrupt of [
    (project) => { project.scenes[0].camera.tracking = { targetId: 'missing' }; },
    (project) => { project.scenes[0].transition.type = 'script'; },
    (project) => { project.scenes[0].transition.duration = 99; },
    (project) => { project.scenes[0].objects[0].base.depth = -1; },
    (project) => { project.assets = [{}]; },
    (project) => { project.scenes[0].objects.find((object) => object.type === 'fish').base.head = 100; },
  ]) {
    const editor = new Editor(), before = editor.serialize(), input = sampleProject(); corrupt(input);
    assert.throws(() => editor.replaceProject(input), /Invalid project/); assert.equal(editor.serialize(), before);
  }
});

test('scene order, transition duration, matching camera and previous/next keys are editable', () => {
  const editor = new Editor(); const first = editor.scene;
  editor.setTransition('dissolve', 2); editor.setDuration(2); assert.equal(editor.scene.transition.duration, 1);
  editor.selectScene(editor.project.scenes[1].id); editor.matchPreviousShot();
  assert.deepEqual(evaluateCamera(editor.scene, 0), evaluateCamera(first, first.duration));
  editor.moveScene(-1); assert.equal(editor.project.scenes[0], editor.scene);
  editor.adjacentKey(1); assert.ok(editor.time > 0 && editor.key);
  editor.adjacentKey(-1); assert.equal(editor.time, 0);
  assert.doesNotThrow(() => validateProject(editor.project));
});
