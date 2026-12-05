import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportPlan, exportFrames, renderExportSVG } from '../js/export.js';
import { sampleProject, clone } from '../js/engine.js';
import { Editor } from '../js/editor.js';
import { ProductionEditor } from '../js/production.js';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

test('1080p plan uses exact offline timestamps across all project rates and preserves source data', () => {
  for (const fps of [24, 25, 30, 60]) {
    const project = sampleProject(); project.fps = fps; project.scenes[0].transition = { type: 'dissolve', duration: 2 };
    const before = clone(project), plan = createExportPlan(project);
    assert.deepEqual(project, before); assert.equal(plan.output.width, 1920); assert.equal(plan.output.height, 1080);
    assert.equal(plan.output.frameCount, 20 * fps);
    const frames = [...exportFrames(plan)];
    assert.equal(frames[11 * fps].time, 11); assert.equal(frames[11 * fps].timestampUs, 11000000);
    assert.equal(frames.at(-1).timestampUs + frames.at(-1).durationUs, 20000000);
    assert.match(plan.readiness.mp4, /not implemented/);
    assert.throws(() => [...exportFrames(plan, { from: -1 })]);
  }
});

test('actual 1080p SVG sequence frames retain shots, fades, gradients and omit editor overlays', () => {
  const project = sampleProject(); project.scenes[0].transition = { type: 'dissolve', duration: 2 };
  const plan = createExportPlan(project), svg = renderExportSVG(plan, 330);
  assert.equal(svg, renderExportSVG(plan, 330));
  assert.match(svg, /^<svg[^>]*width="1920" height="1080" viewBox="0 0 1280 720"/);
  assert.equal((svg.match(/data-export-shot=/g) || []).length, 2);
  assert.match(svg, /data-export-shot="1" opacity="0.5"/);
  assert.doesNotMatch(svg, /data-selection|data-guides|NaN|undefined/);
  const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]); assert.equal(ids.length, new Set(ids).size);
  project.scenes[0].transition.type = 'fade';
  const fade = renderExportSVG(createExportPlan(project), 330);
  assert.match(fade, /data-export-shot="0" opacity="0"/); assert.match(fade, /data-export-shot="1" opacity="0"/);
});

test('export frames can include real subtitle text without inventing audio', () => {
  const editor = new Editor(), production = new ProductionEditor(editor);
  production.importScript('A fish swims.'); const card = production.data.cards[0];
  production.editCard(card.id, 'approved', true); const [scene] = production.createScenes(); production.prepareNarration();
  const plan = createExportPlan(editor.project); const clip = plan.audio[0];
  assert.equal(clip.sceneId, scene); assert.equal(clip.sourceId, null);
  const svg = renderExportSVG(plan, Math.round(clip.sequenceStart * plan.output.fps));
  assert.match(svg, /data-export-subtitle/); assert.match(svg, /A fish swims\./);
  assert.doesNotMatch(renderExportSVG(createExportPlan(editor.project, { subtitles: false }), Math.round(clip.sequenceStart * plan.output.fps)), /data-export-subtitle/);
});

test('real frame CLI writes 1080p SVG artifacts, marks MP4 unavailable and refuses overwrites', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'pelagic-phase3-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, 'project.json'), output = join(directory, 'frames');
  await writeFile(project, JSON.stringify(sampleProject()));
  const args = ['scripts/export-frames.mjs', project, '--out', output, '--from', '29', '--count', '2'];
  const { stdout } = await exec(process.execPath, args); assert.equal(JSON.parse(stdout).mp4Created, false);
  assert.match(await readFile(join(output, 'frame-000029.svg'), 'utf8'), /width="1920" height="1080"/);
  const parsed = await exec('python3', ['-B', '-c', 'import sys, xml.etree.ElementTree as ET; root=ET.parse(sys.argv[1]).getroot(); assert root.attrib["width"]=="1920"; assert root.attrib["height"]=="1080"; print("Standalone SVG parsed as XML")', join(output, 'frame-000029.svg')]);
  assert.match(parsed.stdout, /parsed as XML/);
  const manifest = JSON.parse(await readFile(join(output, 'export-plan.json'), 'utf8'));
  assert.equal(manifest.mp4Created, false); assert.deepEqual(manifest.writtenRange, { from: 29, count: 2 });
  await assert.rejects(exec(process.execPath, args));
  await assert.rejects(exec(process.execPath, ['scripts/export-frames.mjs', project, '--out', join(directory, 'invalid'), '--from', '-1']));
});
