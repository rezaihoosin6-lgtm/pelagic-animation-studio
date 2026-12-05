import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudio } from '../js/app.js';
import { validateProject } from '../js/engine.js';
import { fakeBrowser, target } from './helpers/fake-browser.js';

function setup(t) {
  const browser = fakeBrowser();
  const studio = createStudio(browser.doc, browser.win, browser.Renderer);
  t.after(() => studio.dispose());
  return { ...browser, studio };
}

test('controller binds the actual HTML and mounts the initial scene', (t) => {
  const { studio, elements } = setup(t);
  assert.equal(elements.get('project-name').textContent, 'Ocean field notes');
  assert.match(elements.get('scene-tabs').innerHTML, /Into the blue/);
  assert.match(elements.get('timeline-rows').innerHTML, /Camera X/);
  assert.equal(elements.get('stage-time').textContent, '00:00:00');
  assert.doesNotThrow(() => validateProject(studio.editor.project));
});

test('playback advances on animation frames, stops at the end, and can reset', async (t) => {
  const { studio, frame, frames, elements } = setup(t);
  await elements.get('play-pause').emit('click');
  frame(500);
  assert.equal(studio.editor.time, 0.5);
  frame(13000);
  assert.equal(studio.editor.time, 12);
  assert.equal(frames.size, 0);
  await elements.get('stop').emit('click');
  assert.equal(studio.editor.time, 0);
});

test('toolbar layer additions and inspector edits produce reloadable JSON', async (t) => {
  const { studio, elements } = setup(t);
  await elements.get('add-layer').emit('click');
  assert.equal(studio.editor.owner.type, 'fish');
  await elements.get('inspector-content').emit('change', { target: target({ property: 'tail' }, 'input[data-property]', '35') });
  assert.equal(studio.editor.pose.tail, 35);
  assert.doesNotThrow(() => validateProject(JSON.parse(studio.editor.serialize())));
});

test('ruler pointer capture supports continuous scrubbing without changing the project', async (t) => {
  const { studio, elements } = setup(t);
  const before = studio.editor.serialize();
  const ruler = elements.get('timeline-ruler');
  await ruler.emit('pointerdown', { clientX: 250 });
  assert.equal(studio.editor.time, 3);
  await ruler.emit('pointermove', { clientX: 750 });
  assert.equal(studio.editor.time, 9);
  await ruler.emit('pointerup');
  assert.equal(ruler.hasPointerCapture(1), false);
  assert.equal(studio.editor.serialize(), before);
});

test('a cancelled character drag restores tracks and the previous unsaved state', async (t) => {
  const { studio, elements } = setup(t);
  const fish = studio.editor.scene.objects.find((object) => object.type === 'fish');
  const group = target({ layerId: fish.id }, '[data-layer-id]');
  const stage = elements.get('stage-canvas');
  const before = studio.editor.serialize();
  await stage.emit('pointerdown', { target: group, clientX: 400, clientY: 200 });
  await stage.emit('pointermove', { clientX: 450, clientY: 250 });
  assert.equal(studio.editor.dirty, true);
  await stage.emit('pointercancel');
  assert.equal(studio.editor.serialize(), before);
  assert.equal(studio.editor.dirty, false);
});

test('JSON download contains valid data and keeps unsaved-change protection active', async (t) => {
  const { studio, elements, created, blobs, revoked, win } = setup(t);
  studio.editor.setProjectName('Download test');
  await elements.get('save-project').emit('click');
  const link = created.find((element) => element.tagName === 'A');
  assert.equal(link.clicked, true);
  assert.match(link.download, /^Download-test-.*\.json$/);
  const downloaded = JSON.parse(await blobs.get(link.href).text());
  assert.equal(validateProject(downloaded).name, 'Download test');
  assert.equal(studio.editor.dirty, true);
  let prevented = false;
  const event = await win.emit('beforeunload', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(event.returnValue, '');
  studio.dispose();
  assert.ok(revoked.includes(link.href));
});

test('declining replacement retains unsaved work for new and load actions', async (t) => {
  const { studio, elements, win } = setup(t);
  studio.editor.setProjectName('Keep this work');
  const before = studio.editor.serialize();
  win.approveReplacement = false;
  await elements.get('new-project').emit('click');
  assert.equal(studio.editor.serialize(), before);
  const load = elements.get('load-project');
  load.files = [{ size: 2, text: async () => before.replace('Keep this work', 'Different project') }];
  await load.emit('change');
  assert.equal(studio.editor.serialize(), before);
});

test('invalid and oversized imports leave current data intact and report errors', async (t) => {
  const { studio, elements } = setup(t);
  const before = studio.editor.serialize();
  const load = elements.get('load-project');
  for (const file of [{ size: 1, text: async () => '{' }, { size: 6 * 1024 * 1024, text: async () => { throw new Error('must not read oversized input'); } }]) {
    load.files = [file];
    await load.emit('change');
    assert.equal(studio.editor.serialize(), before);
  }
  assert.equal(elements.get('toast-region').children.length, 2);
});

test('valid JSON loading replaces the session only after validation', async (t) => {
  const { studio, elements } = setup(t);
  const next = JSON.parse(studio.editor.serialize()); next.name = 'Loaded project';
  const load = elements.get('load-project');
  load.files = [{ size: 100, text: async () => JSON.stringify(next) }];
  await load.emit('change');
  assert.equal(studio.editor.project.name, 'Loaded project');
  assert.equal(studio.editor.dirty, false);
  assert.equal(elements.get('project-name').textContent, 'Loaded project');
});

test('playback uses continuous timestamps, supports speed and loop, and pauses when hidden', async (t) => {
  const { studio, frame, frames, elements, doc } = setup(t);
  elements.get('playback-speed').value = '2';
  await elements.get('loop-playback').emit('click');
  studio.play(); frame(16.5);
  assert.equal(studio.editor.time, 0.033);
  frame(6250); assert.equal(studio.editor.time, 0.5);
  assert.equal(frames.size, 1);
  doc.hidden = true; await doc.emit('visibilitychange');
  assert.equal(frames.size, 0);
  assert.equal(elements.get('play-pause').getAttribute('aria-label'), 'Play');
});

test('connected-scene playback composites transitions and stops at the documentary endpoint', async (t) => {
  const { studio, frame, frames, elements } = setup(t);
  studio.editor.setTransition('dissolve', 2);
  await elements.get('sequence-mode').emit('click');
  assert.equal(elements.get('stage-canvas').hidden, true);
  studio.play(); frame(11000);
  assert.match(elements.get('sequence-readout').textContent, /Into the blue → Along the reef/);
  assert.equal(elements.get('sequence-canvas').children.length, 2);
  frame(12500);
  assert.equal(studio.editor.scene.name, 'Along the reef');
  assert.equal(studio.editor.time, 2.5);
  frame(30000);
  assert.equal(studio.editor.time, 10); assert.equal(frames.size, 0);
  await elements.get('stop').emit('click');
  assert.equal(studio.editor.scene.name, 'Into the blue'); assert.equal(studio.editor.time, 0);
});

test('all-owner timeline keys select their exact owner, property and timestamp for editing', async (t) => {
  const { studio, elements } = setup(t);
  elements.get('timeline-scope').value = 'all'; await elements.get('timeline-scope').emit('change');
  assert.match(elements.get('timeline-rows').innerHTML, /Silver tang/);
  const fish = studio.editor.scene.objects.find((object) => object.type === 'fish');
  const key = target({ keyTime: '0.2', keyOwner: fish.id, keyTrack: 'tail' }, '[data-key-time]');
  await elements.get('timeline-rows').emit('pointerdown', { target: key });
  await elements.get('timeline-rows').emit('click', { target: key });
  assert.equal(studio.editor.selectedId, fish.id); assert.equal(studio.editor.time, 0.2);
  assert.equal(studio.editor.selectedKey.property, 'tail');
  await elements.get('inspector-content').emit('change', { target: target({ keyEdit: 'value' }, '', '31') });
  assert.equal(studio.editor.key.value, 31);
  await elements.get('inspector-content').emit('click', { target: target({ action: 'delete-key' }, '[data-action]') });
  assert.equal(studio.editor.key, null);
});

test('new scene, library and transition controls persist Phase 2 data', async (t) => {
  const { studio, elements } = setup(t);
  elements.get('add-layer-type').value = 'diver'; await elements.get('add-layer').emit('click');
  await elements.get('inspector-content').emit('click', { target: target({ action: 'save-asset' }, '[data-action]') });
  await elements.get('save-environment').emit('click');
  assert.equal(studio.editor.project.assets.length, 2);
  const source = studio.editor.scene;
  await elements.get('continue-scene').emit('click');
  assert.equal(studio.editor.project.scenes.indexOf(studio.editor.scene), 1);
  assert.equal(studio.editor.scene.environmentOffset, source.duration);
  elements.get('asset-select').value = studio.editor.project.assets[0].id;
  await elements.get('insert-asset').emit('click');
  assert.equal(studio.editor.scene.objects.filter((object) => object.type === 'diver').length, 2);
  await elements.get('inspector-content').emit('change', { target: target({ field: 'transition-type' }, '', 'fade') });
  assert.equal(studio.editor.scene.transition.type, 'fade');
  assert.doesNotThrow(() => validateProject(JSON.parse(studio.editor.serialize())));
});

test('inspector applies camera presets and confirms replacing character joint animation', async (t) => {
  const { studio, elements, win } = setup(t);
  const inspector = elements.get('inspector-content');
  inspector.querySelector = (selector) => ({ value: ({ '[data-shot="preset"]': 'pull', '[data-shot="seconds"]': '3', '[data-shot="subject"]': '' })[selector] });
  await inspector.emit('click', { target: target({ action: 'apply-shot' }, '[data-action]') });
  assert.equal(studio.editor.scene.camera.tracks.zoom.find((key) => key.time === 3).value, 0.8);
  const fish = studio.editor.scene.objects.find((object) => object.type === 'fish');
  studio.editor.select(fish.id); studio.editor.setProperty('tail', 55);
  win.approveReplacement = false;
  await inspector.emit('click', { target: target({ action: 'apply-rig' }, '[data-action]') });
  assert.equal(studio.editor.pose.tail, 55);
  win.approveReplacement = true;
  await inspector.emit('click', { target: target({ action: 'apply-rig' }, '[data-action]') });
  assert.equal(studio.editor.pose.tail, 24);
});

test('playback caches inspector controls, refreshes precisely on pause and preserves committed edits', async (t) => {
  const { studio, elements, frame } = setup(t);
  const input = target({ property: 'x' }, 'input[data-property]');
  const inspector = elements.get('inspector-content');
  let queries = 0;
  inspector.querySelectorAll = (selector) => { queries++; return selector === 'input[data-property]' ? [input] : []; };
  studio.render(); queries = 0;
  studio.play(); frame(16.5);
  const first = input.value;
  frame(50.5);
  assert.equal(input.value, first, 'inspector values may be batched while the scene keeps moving');
  studio.pause();
  assert.equal(input.value, String(Number(studio.editor.pose.x.toFixed(3))));
  assert.equal(queries, 0, 'playback must use retained inspector controls');
  studio.editor.seek(0);
  input.value = '700';
  await inspector.emit('change', { target: input });
  assert.equal(studio.editor.pose.x, 700, 'pausing for a committed edit must not overwrite its input value');
  assert.match(elements.get('playhead').style.transform, /^translateX\(/);
});

test('production controls split, review and create scenes without replacing authored animation', async (t) => {
  const { studio, elements } = setup(t);
  const source = elements.get('script-input'); source.value = 'SCENE 1: Reef\nFish gather in the reef.';
  await elements.get('split-script').emit('click');
  assert.equal(studio.production.data.cards.length, 1); assert.equal(studio.editor.project.scenes.length, 2);
  const card = studio.production.data.cards[0];
  const reviewed = target({ card: card.id, pfield: 'approved' }, ''); reviewed.checked = true;
  await elements.get('production-panel').emit('change', { target: reviewed });
  await elements.get('production-panel').emit('click', { target: target({ card: card.id, productionAction: 'create-scene' }, '[data-production-action]') });
  assert.equal(studio.editor.project.scenes.length, 3); assert.equal(studio.production.data.cards[0].approved, true);
  assert.doesNotThrow(() => validateProject(JSON.parse(studio.editor.serialize())));
});

test('subtitle preview follows playback, seeking and toggles without creating audio for text cues', async (t) => {
  const { studio, elements, frame } = setup(t);
  studio.production.importScript('A fish swims.'); const card = studio.production.data.cards[0];
  studio.production.editCard(card.id, 'approved', true);
  const [scene] = studio.production.createScenes(); studio.production.prepareNarration();
  studio.editor.selectScene(scene); studio.render();
  assert.equal(elements.get('subtitle-preview').textContent, 'A fish swims.');
  studio.play(); frame(100); assert.equal(studio.audioSession.active.size, 0);
  frame(3000); assert.equal(elements.get('subtitle-preview').hidden, true);
  studio.pause(); studio.production.setSubtitles(false); studio.editor.seek(0); studio.render();
  assert.equal(elements.get('subtitle-preview').hidden, true);
});

test('script file import keeps text for explicit review and rejects oversized files before reading', async (t) => {
  const { studio, elements } = setup(t), input = elements.get('script-file');
  const before = studio.editor.serialize();
  input.files = [{ size: 50, text: async () => '# Imported\nNarration text.' }];
  await input.emit('change'); assert.equal(elements.get('script-input').value, '# Imported\nNarration text.');
  assert.equal(studio.editor.serialize(), before);
  input.files = [{ size: 300 * 1024, text: async () => { throw new Error('Oversized file must not be read'); } }];
  await input.emit('change'); assert.equal(studio.editor.serialize(), before);
  assert.equal(elements.get('toast-region').children.length, 2);
});

test('production download actions produce real plan, subtitle and SVG blobs with honest output states', async (t) => {
  const { studio, elements, created, blobs } = setup(t);
  studio.production.importScript('Fish gather.'); const card = studio.production.data.cards[0];
  studio.production.editCard(card.id, 'approved', true); studio.production.createScenes(); studio.production.prepareNarration(); studio.render();
  for (const action of ['srt', 'export-plan', 'export-frame', 'request-image']) {
    await elements.get('production-panel').emit('click', { target: target({ card: card.id, productionAction: action }, '[data-production-action]') });
    const link = created.filter((element) => element.tagName === 'A').at(-1), content = await blobs.get(link.href).text();
    if (action === 'srt') assert.match(content, /Fish gather\./);
    if (action === 'export-plan') { const plan = JSON.parse(content); assert.equal(plan.output.width, 1920); assert.match(plan.readiness.mp4, /not implemented/); }
    if (action === 'export-frame') assert.match(content, /^<svg[^>]*width="1920" height="1080"/);
    if (action === 'request-image') assert.equal(JSON.parse(content).kind, 'image');
  }
});

test('declining a new script split preserves reviewed draft suggestions', async (t) => {
  const { studio, elements, win } = setup(t);
  elements.get('script-input').value = 'Fish gather.'; await elements.get('split-script').emit('click');
  const card = studio.production.data.cards[0]; studio.production.editCard(card.id, 'visual', 'My reviewed visual.');
  const before = studio.editor.serialize(); win.approveReplacement = false;
  elements.get('script-input').value = 'A different documentary.'; await elements.get('split-script').emit('click');
  assert.equal(studio.editor.serialize(), before);
});
