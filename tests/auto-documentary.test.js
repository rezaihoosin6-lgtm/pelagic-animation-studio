import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocumentaryScript, createDocumentaryAssets, composeDocumentary, produceDocumentary, AUTOMATIC_STAGES } from '../js/auto-documentary.js';
import { validateProject, evaluate, evaluateCamera, clone, sequenceSchedule } from '../js/engine.js';
import { splitScript } from '../js/production.js';
import { subtitleCues } from '../js/audio.js';
import { renderExportSVG } from '../js/export.js';
import { renderSVG } from '../js/renderer.js';

test('Persian headings, directives, punctuation and ZWNJ produce actual linked animation without a review step', async () => {
  const source = 'صحنه ۱: زندگی زیر آب\nتصویر: جلبک و مرجان.\nراوی: ماهی شنا می‌کند؛ چه چیزی دیده می‌شود؟\n\nسکانس ٢: غواص\nگوینده: غواص به ماهی نگاه می‌کند.';
  const split = splitScript(source);
  assert.equal(split.cards.length, 2);
  assert.deepEqual(split.cards[0].narration.map((entry) => entry.text), ['ماهی شنا می‌کند؛', 'چه چیزی دیده می‌شود؟']);
  const { analysis, project, plan } = await produceDocumentary(source);
  assert.equal(analysis.language, 'fa'); assert.equal(project.production.script, source);
  assert.equal(project.scenes.length, 2); assert.equal(plan.output.fps, 30);
  assert.ok(project.scenes[1].objects.some((object) => object.type === 'diver'));
  assert.ok(project.production.cards.every((card) => !card.approved && card.sceneId));
  assert.ok(project.production.audio.tracks[0].clips.every((clip) => clip.sourceId === null));
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(project))), project);
  const svg = renderExportSVG(plan, 0);
  assert.match(svg, /ماهی شنا می‌کند؛/); assert.match(svg, /direction="rtl"/);
  assert.doesNotMatch(svg, /گوینده:|راوی:|data-selection|data-guides|NaN|undefined/);
});

test('long English prose becomes bounded shots while retaining every narration word', () => {
  const narration = 'A fish swims past coral while the diver observes the moving kelp. '.repeat(6).trim();
  const analysis = analyzeDocumentaryScript(`SCENE 1: Reef\nNARRATOR: ${narration}`);
  assert.ok(analysis.shots.length > 3);
  assert.deepEqual(analysis.shots.flatMap((shot) => shot.text.split(/\s+/u)), narration.split(/\s+/u));
  assert.ok(analysis.shots.every((shot) => shot.contentFrames <= 240));
  assert.equal(analysis.shots[0].camera, 'wide');
  assert.ok(analysis.shots.some((shot) => shot.camera === 'tracking'));
  assert.ok(analysis.shots.some((shot) => shot.camera === 'close'));
});

test('fractional-second shots retain an exact 30 FPS sequence without adding frames or overlapping subtitles', async () => {
  const line = 'A fish swims beside coral as the water moves around the reef.';
  for (const pace of [80, 140, 240]) {
    const source = Array.from({ length: 9 }, (_, index) => `SCENE ${index + 1}: Reef\n${line}`).join('\n');
    const { analysis, project, plan } = await produceDocumentary(source, { wordsPerMinute: pace });
    assert.equal(plan.output.frameCount, analysis.shots.reduce((sum, shot) => sum + shot.contentFrames, 0));
    assert.ok(Math.abs(sequenceSchedule(project).at(-1).end - plan.output.frameCount / 30) < 1e-10);
    const cues = subtitleCues(project);
    assert.ok(Math.abs(cues.at(-1).end - plan.output.duration) < 1e-10);
    for (let i = 1; i < cues.length; i++) {
      assert.ok(Math.abs(cues[i].start - cues[i - 1].end) < 1e-10);
      const index = Math.round(cues[i].start * 30), svg = renderExportSVG(plan, index);
      const subtitle = svg.slice(svg.indexOf('<g data-export-subtitle'));
      assert.equal((subtitle.match(/<tspan /g) || []).length, 1);
      assert.ok(subtitle.includes(`>${cues[i].text}</tspan>`), 'Only the incoming cue is active at its boundary.');
    }
  }
});

test('assets retain identity and design across shots while rig instances and tracks remain independent', () => {
  const analysis = analyzeDocumentaryScript('SCENE 1: Ocean\nA fish and a diver swim.\nSCENE 2: Reef\nThe fish passes the diver.');
  const assets = createDocumentaryAssets(analysis), original = clone(assets), project = composeDocumentary(analysis, assets);
  const fish = project.scenes.map((scene) => scene.objects.find((object) => object.type === 'fish'));
  const stored = project.assets.find((asset) => asset.objects[0].type === 'fish').objects[0];
  assert.equal(fish[0].continuityId, fish[1].continuityId);
  assert.equal(fish[0].color, fish[1].color); assert.equal(fish[0].base.scale, fish[1].base.scale);
  assert.notEqual(fish[0].id, fish[1].id);
  const previous = fish[1].tracks.tail[0].value;
  fish[0].tracks.tail[0].value = 71;
  assert.equal(fish[1].tracks.tail[0].value, previous); assert.notEqual(stored.tracks.tail[0].value, 71);
  assert.deepEqual(assets, original);
});

test('character joints and environmental geometry move independently with the camera frozen', async () => {
  const { project } = await produceDocumentary('A fish and a diver move through the reef.');
  const scene = clone(project.scenes[0]); scene.camera.tracks = {}; scene.camera.tracking = null;
  assert.deepEqual(evaluateCamera(scene, 0), evaluateCamera(scene, 0.19));
  for (const type of ['fish', 'diver']) {
    const object = scene.objects.find((item) => item.type === type);
    assert.notEqual(evaluate(object, 0).head, evaluate(object, 0.19).head);
    const joints = type === 'fish' ? ['tail', 'fin', 'dorsal'] : ['armLeft', 'forearmRight', 'legLeft', 'kneeRight'];
    for (const joint of joints) assert.notEqual(evaluate(object, 0)[joint], evaluate(object, 0.19)[joint], `${type}.${joint}`);
  }
  const first = renderSVG(scene, 0), later = renderSVG(scene, 0.19);
  for (const pattern of [/data-frond="0" transform="[^"]+"/, /data-bubble="0" cx="[^"]+" cy="[^"]+"/, /data-water="0" transform="[^"]+"/]) {
    assert.notEqual(first.match(pattern)[0], later.match(pattern)[0]);
  }
});

test('identical script and pace reproduce the same project, casts and SVG output without a provider', async () => {
  const source = 'An ocean fish swims.\n\nA diver follows the fish.';
  const first = await produceDocumentary(source), second = await produceDocumentary(source);
  assert.deepEqual(first, second);
  assert.equal(renderExportSVG(first.plan, 10), renderExportSVG(second.plan, 10));
  assert.deepEqual(first.analysis.limitations, second.analysis.limitations);
});

test('unsupported settings, unrenderable species, invalid text and excessive work fail before publishing a project', async () => {
  for (const source of ['A forest full of trees.', 'An ocean whale dives.', 'A fish swims beside a city.', 'ماهی و کوسه در دریا شنا می‌کنند.', 'SCENE 1: Ocean\nVISUAL: Coral only.', 'A fish\u0000swims.', 'A fish\ud800 swims.']) {
    await assert.rejects(produceDocumentary(source));
  }
  for (const pace of [NaN, 0, 241]) await assert.rejects(produceDocumentary('A fish swims.', { wordsPerMinute: pace }));
  await assert.rejects(produceDocumentary('A fish swims. '.repeat(300)), /180-second|50 shots/);
  await assert.rejects(produceDocumentary('x'.repeat(100001)), /maximum/);
  const water = await produceDocumentary('Ocean waves move above the kelp.');
  assert.equal(water.analysis.cast.length, 0);
  assert.ok(water.project.scenes[0].objects.some((object) => object.type === 'water'));
});

test('stages describe completed local work and cancellation returns no partial production', async () => {
  const progress = [];
  await produceDocumentary('A fish swims.', { onProgress: (event) => progress.push(event) });
  assert.deepEqual(progress.filter((event) => event.state === 'complete').map((event) => event.stage), AUTOMATIC_STAGES.map(([id]) => id));
  for (const stage of ['assets', 'validation']) {
    const controller = new AbortController();
    await assert.rejects(produceDocumentary('A fish swims.', { signal: controller.signal,
      onProgress: (event) => { if (event.stage === stage && event.state === 'complete') controller.abort(); } }), { name: 'AbortError' });
  }
});
