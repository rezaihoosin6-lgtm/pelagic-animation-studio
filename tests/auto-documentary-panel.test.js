import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutomaticDocumentaryPanel } from '../js/auto-documentary-panel.js';
import { createStudio } from '../js/app.js';
import { validateProject } from '../js/engine.js';
import { fakeBrowser } from './helpers/fake-browser.js';

function setup(t, options = {}) {
  const browser = fakeBrowser(), downloads = [];
  if (options.fetch) browser.win.fetch = options.fetch;
  browser.elements.get('auto-pace').value = '140';
  const panel = createAutomaticDocumentaryPanel({ ...browser, download: (...args) => downloads.push(args), yieldControl: async () => {}, ...options });
  t.after(() => panel.dispose());
  return { ...browser, panel, downloads };
}

test('Start Production publishes a real validated project and exposes only implemented downloads', async (t) => {
  const { panel, elements, downloads } = setup(t);
  elements.get('auto-script').value = 'صحنه ۱: دریا\nماهی شنا می‌کند.\nSCENE 2: Reef\nA diver observes the fish.';
  await elements.get('auto-start').emit('click');
  assert.ok(panel.result); assert.equal(panel.result.project.scenes.length, 2);
  assert.equal((elements.get('auto-stages').innerHTML.match(/data-state="complete"/g) || []).length, 4);
  assert.match(elements.get('auto-status').textContent, /audio and MP4 were not created/);
  assert.equal(elements.get('auto-mp4').disabled, true);
  assert.equal(elements.get('auto-play').disabled, false);
  await elements.get('auto-project').emit('click');
  await elements.get('auto-frame').emit('click');
  await elements.get('auto-srt').emit('click');
  assert.equal(validateProject(JSON.parse(downloads[0][0])).fps, 30);
  assert.match(downloads[1][0], /^<svg[^>]*width="1920" height="1080"/);
  assert.match(downloads[2][0], /ماهی شنا می‌کند/);
  assert.ok(downloads.every(([, filename]) => !filename.endsWith('.mp4')));
});

test('independent preview supports playback, scrubbing, end state and pausing while hidden', async (t) => {
  const { panel, elements, frame, frames, doc } = setup(t);
  elements.get('auto-script').value = 'A fish swims beside a diver in the ocean.';
  await panel.start();
  await elements.get('auto-play').emit('click'); frame(500);
  assert.equal(panel.position, 0.5);
  assert.match(elements.get('auto-subtitles').textContent, /A fish swims/);
  elements.get('auto-seek').value = '1'; await elements.get('auto-seek').emit('input');
  assert.equal(panel.position, 1); assert.equal(frames.size, 0);
  await elements.get('auto-play').emit('click'); doc.hidden = true; await doc.emit('visibilitychange');
  assert.equal(frames.size, 0);
  doc.hidden = false; panel.play(); frame(100000);
  assert.equal(panel.position, panel.result.plan.output.duration);
  assert.equal(frames.size, 0); assert.equal(elements.get('auto-subtitles').hidden, true);
});

test('failed or cancelled reruns preserve the last complete production', async (t) => {
  let cancelNext = false, panel;
  const browser = setup(t, { yieldControl: async () => { if (cancelNext) panel.cancel(); } });
  panel = browser.panel;
  browser.elements.get('auto-script').value = 'A fish swims.';
  await panel.start(); const original = panel.result;
  browser.elements.get('auto-script').value = 'A whale dives into the ocean.';
  await panel.start(); assert.equal(panel.result, original);
  assert.match(browser.elements.get('auto-status').textContent, /Previous production is still available/);
  browser.elements.get('auto-script').value = 'A diver watches a fish.'; cancelNext = true;
  await panel.start(); assert.equal(panel.result, original);
  assert.match(browser.elements.get('auto-status').textContent, /cancelled/);
  assert.equal(browser.elements.get('auto-start').disabled, false);
});

test('disposing a running production releases pending browser yields and prevents late publication', async (t) => {
  const { panel, elements, timers } = setup(t, { yieldControl: undefined });
  elements.get('auto-script').value = 'A fish swims.';
  const pending = panel.start(); assert.equal(timers.size, 1);
  panel.dispose(); await pending;
  assert.equal(panel.result, null); assert.equal(timers.size, 0);
});

test('capability inspection only fetches the local read-only endpoint and never enables MP4', async (t) => {
  const requests = [];
  const { elements } = setup(t, { fetch: async (...args) => {
    requests.push(args);
    return { ok: true, json: async () => ({ mode: 'local-only', networkRequests: false, mp4: { available: false, blockers: ['FFmpeg unavailable.', 'Rasterizer unavailable.'] } }) };
  } });
  await new Promise(setImmediate);
  assert.deepEqual(requests.map(([url]) => url), ['/api/local-capabilities']);
  assert.match(elements.get('auto-export-status').textContent, /FFmpeg unavailable/);
  assert.equal(elements.get('auto-mp4').disabled, true);
});

test('the integrated studio preserves unsaved editor work and protects the separate production on unload', async (t) => {
  const browser = fakeBrowser();
  const studio = createStudio(browser.doc, browser.win, browser.Renderer);
  t.after(() => studio.dispose());
  studio.editor.setProjectName('Keep my authored project');
  const original = studio.editor.serialize();
  browser.elements.get('auto-pace').value = '140';
  browser.elements.get('auto-script').value = 'A diver observes a fish.';
  const pending = browser.elements.get('auto-start').emit('click');
  // Flush the four stage yields using the deliberately small timer double.
  for (let i = 0; i < 30; i++) {
    for (const [id, callback] of [...browser.timers]) { browser.timers.delete(id); callback(); }
    await Promise.resolve();
  }
  await pending;
  assert.ok(studio.automatic.result);
  assert.equal(studio.editor.serialize(), original);
  const event = await browser.win.emit('beforeunload'); assert.equal(event.returnValue, '');
  await browser.elements.get('open-auto-production').emit('click');
  assert.equal(browser.elements.get('auto-panel').open, true);
});
