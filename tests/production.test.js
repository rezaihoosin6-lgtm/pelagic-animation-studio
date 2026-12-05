import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../js/editor.js';
import { ProductionEditor, splitScript } from '../js/production.js';
import { clone, validateProject } from '../js/engine.js';

test('script headings, visual directions and narration split without losing original source', () => {
  const source = '\uFEFFSCENE 1: The reef\r\nVISUAL: Dawn on coral.\r\nNARRATOR: Fish shelter here. A diver observes.\r\n\r\nSCENE 2: The forest\r\nTrees connect the forest.';
  const draft = splitScript(source);
  assert.equal(draft.script, source); assert.equal(draft.cards.length, 2);
  assert.equal(draft.cards[0].title, 'The reef'); assert.equal(draft.cards[0].visual, 'Dawn on coral.');
  assert.deepEqual(draft.cards[0].narration.map((segment) => segment.text), ['Fish shelter here.', 'A diver observes.']);
  assert.match(draft.cards[1].environment, /Forest/);
  assert.ok(draft.cards.every((card) => !card.approved && !card.sceneId));
});

test('paragraph scripts, Unicode and long prose produce bounded reviewable scenes', () => {
  const draft = splitScript('海水中有鱼。潜水员在观察！\n\nA new location.');
  assert.equal(draft.cards.length, 2); assert.equal(draft.cards[0].narration.length, 2);
  const long = splitScript('A fish swims. '.repeat(800));
  assert.equal(long.cards.flatMap((card) => card.narration).length, 800);
  assert.ok(long.cards.every((card) => card.duration <= 120));
  assert.throws(() => splitScript('   ')); assert.throws(() => splitScript('x'.repeat(100001)));
  assert.throws(() => splitScript('A sentence.', 0));
});

test('script import and editable suggestions survive save/reload without altering prior scenes', () => {
  const editor = new Editor(), production = new ProductionEditor(editor), scenes = clone(editor.project.scenes);
  production.importScript('# The reef\nA fish moves. A diver follows.');
  const card = production.data.cards[0];
  production.editCard(card.id, 'visual', 'Reviewed visual');
  production.editSegment(card.id, card.narration[0].id, 'text', 'Reviewed narration.');
  production.editCard(card.id, 'approved', true);
  assert.deepEqual(editor.project.scenes, scenes);
  assert.deepEqual(new Editor(JSON.parse(editor.serialize())).project, editor.project);
  assert.equal(production.data.cards[0].approved, true);
  production.editCard(card.id, 'duration', 12);
  assert.equal(production.data.cards[0].approved, false);
  assert.ok(production.data.cards[0].narration.at(-1).end <= 12);
});

test('invalid production imports and overlapping narration fail atomically', () => {
  const editor = new Editor(), production = new ProductionEditor(editor);
  production.importScript('A fish swims. It searches the reef.');
  const before = editor.serialize(), card = production.data.cards[0];
  assert.throws(() => production.editSegment(card.id, card.narration[1].id, 'start', 0), /overlap/);
  assert.equal(editor.serialize(), before);
  for (const corrupt of [
    (value) => { value.version = 99; }, (value) => { value.cards[0].shot = 'fake'; },
    (value) => { value.cards[0].sceneId = 'missing'; }, (value) => { value.cards[0].assetIds = ['missing']; },
    (value) => { value.cards[0] = null; }, (value) => { value.cards[0].narration[0] = null; },
  ]) {
    const bad = JSON.parse(before); corrupt(bad.production);
    assert.throws(() => editor.replaceProject(bad), /Invalid production/); assert.equal(editor.serialize(), before);
  }
  const clean = validateProject(editor.project); assert.deepEqual(clean, editor.project);
});

test('reviewed storyboard appends editable scenes once, keeping original scenes and planning links', () => {
  const editor = new Editor(), production = new ProductionEditor(editor), before = clone(editor.project.scenes);
  production.importScript('SCENE 1: Reef\nA fish lives in the reef.\nSCENE 2: Village\nPeople gather.');
  const [a, b] = production.data.cards;
  assert.throws(() => production.createScenes([a.id]), /reviewed/);
  production.editCard(a.id, 'approved', true); production.editCard(b.id, 'approved', true);
  production.moveCard(b.id, -1);
  const ids = production.createScenes();
  assert.deepEqual(editor.project.scenes.slice(0, 2), before);
  assert.equal(editor.project.scenes[2].name, 'Village');
  assert.equal(production.data.cards[0].sceneId, ids[0]);
  assert.equal(editor.project.scenes[3].objects.find((object) => object.type === 'text').text, 'Reef');
  assert.ok(editor.project.scenes[3].objects.some((object) => object.type === 'fish'));
  assert.throws(() => production.createScenes([a.id]), /linked/);
  assert.throws(() => production.importScript('Replacement'), /linked scenes/);
  assert.deepEqual(new Editor(JSON.parse(editor.serialize())).project, editor.project);
});

test('invalid shot subjects and project caps reject storyboard materialization atomically', () => {
  const editor = new Editor(), production = new ProductionEditor(editor);
  production.importScript('A village at sunrise.'); const card = production.data.cards[0];
  production.editCard(card.id, 'shot', 'tracking'); production.editCard(card.id, 'approved', true);
  let before = editor.serialize(); assert.throws(() => production.createScenes(), /needs a character/);
  assert.equal(editor.serialize(), before);
  production.editCard(card.id, 'shot', 'wide'); production.editCard(card.id, 'approved', true);
  while (editor.project.scenes.length < 50) editor.addScene();
  before = editor.serialize(); assert.throws(() => production.createScenes(), /50 scenes/); assert.equal(editor.serialize(), before);
});

test('categorized characters, backgrounds and props reuse appearance and identity across independent scenes', () => {
  const editor = new Editor(), production = new ProductionEditor(editor);
  const character = production.createAsset('diver', 'Mara', 'Ochre suit and blue mask in every shot');
  const background = production.createAsset('background', 'Reef water');
  const prop = production.createAsset('rock', 'Marker rock');
  assert.deepEqual(editor.project.assets.map((asset) => asset.category), ['character', 'background', 'prop']);
  production.importScript('SCENE 1: A\nMara arrives.\nSCENE 2: B\nMara leaves.');
  const [a, b] = production.data.cards;
  for (const card of [a, b]) {
    production.useAsset(card.id, character); production.useAsset(card.id, background); production.useAsset(card.id, prop);
    production.editCard(card.id, 'approved', true);
  }
  production.createScenes();
  const first = editor.project.scenes[2].objects.find((object) => object.type === 'diver');
  const second = editor.project.scenes[3].objects.find((object) => object.type === 'diver');
  assert.equal(first.continuityId, second.continuityId); assert.equal(first.color, second.color); assert.notEqual(first.id, second.id);
  const stored = clone(editor.project.assets[0]); first.tracks.head[0].value = 22;
  assert.notEqual(second.tracks.head[0].value, 22); assert.deepEqual(editor.project.assets[0], stored);
  const roundTrip = new Editor(JSON.parse(editor.serialize())); assert.deepEqual(roundTrip.project, editor.project);
  production.editAsset(character, 'description', 'Updated reference notes');
  assert.ok(production.data.cards.every((card) => !card.approved));
});

test('invalid asset metadata and excessive library size preserve the complete project', () => {
  const editor = new Editor(), production = new ProductionEditor(editor);
  const id = production.createAsset('fish', 'Recurring fish'); let before = editor.serialize();
  assert.throws(() => production.editAsset(id, 'category', 'fake')); assert.equal(editor.serialize(), before);
  while (editor.project.assets.length < 50) production.createAsset('rock', 'Rock');
  before = editor.serialize(); assert.throws(() => production.createAsset('fish', 'Overflow'), /50 reusable/); assert.equal(editor.serialize(), before);
});
