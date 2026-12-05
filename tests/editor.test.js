import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../js/editor.js';
import { clone, sampleProject, validateProject } from '../js/engine.js';

test('a new editor has a valid sample and selects its camera', () => {
  const editor = new Editor();
  assert.equal(editor.owner.type, 'camera');
  assert.equal(editor.dirty, false);
  assert.equal(editor.scene.id, editor.project.activeSceneId);
  assert.doesNotThrow(() => JSON.parse(editor.serialize()));
});

test('failed import preserves all current work, selection, time, and dirty state', () => {
  const editor = new Editor();
  editor.addLayer('fish');
  editor.seek(2);
  const before = { json: editor.serialize(), id: editor.selectedId, time: editor.time, dirty: editor.dirty };
  assert.throws(() => editor.replaceProject({ format: 'unknown' }));
  assert.deepEqual({ json: editor.serialize(), id: editor.selectedId, time: editor.time, dirty: editor.dirty }, before);
});

test('loaded data and duplicated layers never share mutable references', () => {
  const source = sampleProject();
  const editor = new Editor(source);
  editor.project.name = 'Edited';
  assert.notEqual(source.name, 'Edited');
  const fish = editor.addLayer('fish');
  const copy = editor.duplicateLayer();
  copy.tracks.tail[0].value = 1;
  assert.notEqual(fish.tracks.tail[0].value, 1);
  assert.notEqual(copy.id, fish.id);
});

test('locked layers reject changes, duplication, removal, and key edits', () => {
  const editor = new Editor();
  const layer = editor.addLayer('fish');
  editor.toggleLayer(layer.id, 'locked');
  const before = editor.serialize();
  for (const action of [() => editor.setProperty('x', 200), () => editor.toggleKey('x'), () => editor.setLayerDetails('name', 'Changed'), () => editor.duplicateLayer(), () => editor.removeLayer(), () => editor.moveLayer(1)]) {
    assert.throws(action, /Unlock/);
    assert.equal(editor.serialize(), before);
  }
  editor.toggleLayer(layer.id, 'locked');
  assert.doesNotThrow(() => editor.setProperty('x', 200));
});

test('editing, saving, loading, and editing again retains valid animation', () => {
  const editor = new Editor();
  const fish = editor.addLayer('fish');
  editor.seek(2);
  editor.setProperty('tail', 30);
  editor.setLayerDetails('name', 'Recurring character');
  editor.setDuration(8);
  editor.setProjectName('Pilot');
  editor.setSceneName('Opening');
  const saved = editor.serialize();
  const reloaded = new Editor(JSON.parse(saved));
  reloaded.select(fish.id);
  assert.equal(reloaded.owner.name, 'Recurring character');
  assert.equal(reloaded.project.name, 'Pilot');
  assert.equal(reloaded.scene.duration, 8);
  reloaded.seek(3);
  reloaded.setProperty('fin', -15);
  assert.equal(reloaded.dirty, true);
  assert.doesNotThrow(() => validateProject(JSON.parse(reloaded.serialize())));
});

test('scene switching resets selection and playback time', () => {
  const editor = new Editor();
  editor.addLayer('text');
  editor.seek(8);
  editor.selectScene(editor.project.scenes[1].id);
  assert.equal(editor.time, 0);
  assert.equal(editor.selectedId, 'camera');
  const scene = editor.addScene(true);
  assert.equal(editor.scene, scene);
  assert.equal(editor.dirty, true);
});

test('blank projects, layer removal, reordering, and key toggles stay valid', () => {
  const editor = new Editor(); editor.newProject();
  assert.equal(editor.scene.objects.length, 0);
  const fish = editor.addLayer('fish');
  editor.toggleKey('x');
  assert.equal(fish.tracks.x.length, 1);
  editor.toggleKey('x');
  assert.equal(fish.tracks.x, undefined);
  const text = editor.addLayer('text');
  editor.moveLayer(-1);
  assert.equal(editor.scene.objects[0].id, text.id);
  editor.removeLayer();
  assert.equal(editor.scene.objects.length, 1);
  assert.equal(editor.selectedId, 'camera');
  assert.throws(() => editor.removeLayer(), /camera/);
  assert.doesNotThrow(() => editor.serialize());
});

test('seeking clamps, snaps, and can select an exact authored key', () => {
  const editor = new Editor();
  editor.seek(-10); assert.equal(editor.time, 0);
  editor.seek(999); assert.equal(editor.time, editor.scene.duration);
  editor.seek(0.017); assert.equal(editor.time, 0.033333);
  editor.seek(0.012345, false); assert.equal(editor.time, 0.012345);
  assert.throws(() => editor.seek(NaN));
});

test('editing and adding keys at subframe scene endpoints remains reloadable', () => {
  for (const fps of [24, 25, 30, 60]) {
    for (const duration of [1.02, 2.05, 12.004]) {
      const editor = new Editor(); editor.newProject();
      editor.project.fps = fps;
      editor.setDuration(duration);
      editor.seek(duration, false);
      editor.setProperty('x', 100);
      assert.ok(editor.scene.camera.tracks.x.every((key) => key.time <= duration));
      editor.toggleKey('y');
      assert.ok(editor.scene.camera.tracks.y.every((key) => key.time <= duration));
      assert.doesNotThrow(() => validateProject(JSON.parse(editor.serialize())));
    }
  }
});

test('invalid metadata does not replace existing values', () => {
  const editor = new Editor(); editor.addLayer('text');
  const before = clone(editor.project);
  for (const action of [() => editor.setProjectName(''), () => editor.setSceneName('x'.repeat(101)), () => editor.setLayerDetails('color', 'bad'), () => editor.setLayerDetails('text', 'x'.repeat(1001)), () => editor.setDuration(0), () => editor.setEasing('bad')]) assert.throws(action);
  assert.deepEqual(editor.project, before);
});

test('scene and layer limits fail without replacing existing content', () => {
  const editor = new Editor(); editor.newProject();
  for (let index = 0; index < 100; index += 1) editor.addLayer('rock');
  const before = editor.serialize();
  assert.throws(() => editor.addLayer('fish'), /100 layers/);
  assert.throws(() => editor.duplicateLayer(), /100 layers/);
  assert.equal(editor.serialize(), before);
  for (let index = 1; index < 50; index += 1) editor.addScene();
  assert.throws(() => editor.addScene(), /50 scenes/);
});
