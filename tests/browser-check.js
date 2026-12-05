import { makeScene, makeObject, applyRig, evaluate, evaluateCamera, cameraAtDepth, sampleProject, sequenceFrame, validateProject } from '../js/engine.js';
import { SceneRenderer, DocumentaryRenderer, renderSVG, particlePosition } from '../js/renderer.js';

async function runChecks() {
const results = [], errors = [];
const status = document.getElementById('status'), output = document.getElementById('results');
const assert = (condition, message) => { if (!condition) throw new Error(message); };
window.addEventListener('error', (event) => errors.push(event.message));
window.addEventListener('unhandledrejection', (event) => errors.push(String(event.reason)));
const check = async (name, action) => {
  try { await action(); results.push({ name, passed: true }); }
  catch (error) { results.push({ name, passed: false, error: error.message }); }
  output.textContent = JSON.stringify(results, null, 2);
};
const iframe = document.getElementById('studio');
if (iframe.contentDocument?.readyState !== 'complete' || iframe.contentWindow.location.href === 'about:blank') await new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
const doc = iframe.contentDocument, win = iframe.contentWindow;
win.addEventListener('error', (event) => errors.push(`Studio: ${event.message}`));
win.addEventListener('unhandledrejection', (event) => errors.push(`Studio: ${String(event.reason)}`));
const get = (id) => doc.getElementById(id);
const click = (element) => { assert(element, 'Control missing'); element.click(); };
const change = (element, value) => { assert(element, 'Field missing'); element.value = value; element.dispatchEvent(new win.Event('change', { bubbles: true })); };
const pointer = (element, type, init = {}) => element.dispatchEvent(new win.PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1, ...init }));
const host = document.getElementById('native-preview');

await check('Actual app bootstrap and every ES module load on Android', () => {
  assert(get('stage-canvas').querySelector('svg'), 'Initial SVG missing');
  assert(get('scene-tabs').children.length === 2, 'Sample scenes missing');
  assert(get('toast-region').children.length === 0, 'App reported a startup error');
  assert(getComputedStyle(get('stage-canvas')).touchAction === 'none', 'Touch editing style missing');
});

await check('Diver creation, nested independent limbs and editable keyframes', () => {
  change(get('add-layer-type'), 'diver'); click(get('add-layer'));
  const stage = get('stage-canvas');
  assert(stage.querySelector('[data-part="legLeft"] [data-part="kneeLeft"]'), 'Knee is not attached to hip');
  const key = get('timeline-rows').querySelector('[data-key-track="head"]');
  assert(key, 'Joint track missing'); pointer(key, 'pointerdown');
  change(get('inspector-content').querySelector('[data-key-edit="value"]'), '16');
  const head = stage.querySelector('[data-part="head"]');
  const heads = [...stage.querySelectorAll('[data-part="head"]')];
  assert(head && heads.some((node) => node.getAttribute('transform').includes('rotate(16)')), 'Joint value did not reach the renderer');
  change(get('inspector-content').querySelector('[data-key-edit="time"]'), '0.3');
  assert(get('stage-time').textContent === '00:00:09', 'Keyframe retiming did not seek exactly');
  change(get('inspector-content').querySelector('[data-key-edit="easing"]'), 'linear');
  assert(get('timeline-rows').querySelector('[data-key-time="0.3"][data-key-track="head"]'), 'Moved key missing');
});

await check('All-track timeline, asset library and continued scene controls', () => {
  change(get('timeline-scope'), 'all');
  assert(get('timeline-rows').textContent.includes('Camera'), 'Camera absent from multitrack view');
  click(get('inspector-content').querySelector('[data-action="save-asset"]'));
  assert(get('asset-select').options.length === 2, 'Layer asset missing');
  click(get('save-environment'));
  assert(get('asset-select').options.length === 3, 'Environment asset missing');
  click(get('continue-scene'));
  assert(get('scene-tabs').children.length === 3, 'Continuation was not inserted');
  assert(get('stage-canvas').querySelector('[data-part="kneeRight"]'), 'Continued cast missing');
  change(get('asset-select'), get('asset-select').options[1].value); click(get('insert-asset'));
  assert(get('stage-canvas').querySelectorAll('[data-part="kneeRight"]').length === 2, 'Reusable diver was not inserted');
});

await check('Camera presets, tracking subject, duration and transition UI', () => {
  click(get('layer-list').querySelector('[data-select="camera"]'));
  change(get('inspector-content').querySelector('[data-shot="preset"]'), 'tracking');
  const subject = get('inspector-content').querySelector('[data-shot="subject"]');
  change(subject, [...subject.options].find((option) => option.textContent.includes('Silver tang')).value);
  click(get('inspector-content').querySelector('[data-action="apply-shot"]'));
  assert(get('inspector-content').textContent.includes('Tracking follows'), 'Follow shot was not activated');
  change(get('inspector-content').querySelector('[data-field="scene-duration"]'), '4');
  assert(get('duration-display').textContent === '00:04:00', 'Duration was not updated');
  change(get('inspector-content').querySelector('[data-field="transition-type"]'), 'dissolve');
  assert(get('inspector-content').querySelector('[data-field="transition-type"]').value === 'dissolve', 'Transition not saved');
});

await check('Retained SVG matches evaluated joints, parallax and moving environment', () => {
  const scene = makeScene('Native test', 8, 'underwater'); scene.objects.push(applyRig(makeObject('diver'), 8));
  const renderer = new SceneRenderer(host); renderer.mount(scene);
  renderer.frame(0); const before = host.querySelector('[data-water]').getAttribute('transform');
  renderer.frame(2.15, scene.objects.at(-1).id, true);
  assert(host.querySelector('[data-water]').getAttribute('transform') !== before, 'Caustics did not move');
  const fresh = document.createElement('div'); fresh.innerHTML = renderSVG(scene, 2.15, true);
  for (const object of scene.objects) {
    for (const selector of [`[data-layer-id="${object.id}"]`, `[data-depth-id="${object.id}"]`]) {
      assert(host.querySelector(selector).getAttribute('transform') === fresh.querySelector(selector).getAttribute('transform'), 'Retained pose diverges from deterministic renderer');
    }
    const group = host.querySelector(`[data-layer-id="${object.id}"]`);
    for (const part of group.querySelectorAll('[data-part]')) assert(part.getAttribute('transform') === fresh.querySelector(`[data-layer-id="${object.id}"] [data-part="${part.dataset.part}"]`).getAttribute('transform'), 'Joint pivot mismatch');
    assert(Object.values(evaluate(object, 2.15)).every(Number.isFinite), 'Nonfinite pose');
    const actual = group.getScreenCTM(), expectedCamera = cameraAtDepth(evaluateCamera(scene, 2.15), object.base.depth);
    assert(actual && Number.isFinite(actual.a) && Number.isFinite(expectedCamera.zoom), 'SVG transform is not renderable');
    const inverse = group.getCTM().inverse();
    for (const mote of group.querySelectorAll('[data-mote]')) {
      const point = new DOMPoint(Number(mote.getAttribute('cx')), Number(mote.getAttribute('cy'))).matrixTransform(mote.getCTM()).matrixTransform(inverse);
      const expected = particlePosition(Number(mote.dataset.mote), (2.15 + scene.environmentOffset) * (evaluate(object, 2.15).speed ?? 1));
      assert(Math.abs(point.x - expected.x) < 0.001 && Math.abs(point.y - expected.y) < 0.001, 'Particle drift changed the original rendered trajectory');
    }
  }
  assert(host.querySelector('[data-selection]').getAttribute('display') === 'inline', 'Selection overlay missing');
});

await check('Dissolve and fade compositor retain two SVG shots with correct opacity', () => {
  host.replaceChildren(); const project = sampleProject(); project.scenes[0].transition = { type: 'dissolve', duration: 2 };
  const renderer = new DocumentaryRenderer(host); renderer.frame(sequenceFrame(project, 11));
  assert(host.querySelectorAll('svg').length === 2, 'Two-shot compositor missing');
  assert(host.children[1].style.opacity === '0.5', 'Dissolve opacity incorrect');
  project.scenes[0].transition.type = 'fade'; renderer.frame(sequenceFrame(project, 11));
  assert(host.children[0].style.opacity === '0' && host.children[1].style.opacity === '0', 'Fade should pass through dark');
  assert(validateProject(project).version === 2, 'Compositor project cannot reload');
  host.replaceChildren();
});

await check('Portrait and landscape panel layouts stay within their viewport', async () => {
  for (const width of [360, 412, 844]) {
    iframe.style.width = `${width}px`;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    assert(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 2, `Horizontal document overflow at ${width}px`);
    assert(get('stage-canvas').getBoundingClientRect().width > 150, `Preview too small at ${width}px`);
  }
  iframe.style.width = '100%';
});

let benchmark, profile;
function profilePlayback() {
  if (!new URL(location.href).searchParams.has('profile')) return () => {};
  const mutations = {}, longFrames = [];
  let batches = 0, unchangedAttributes = 0;
  const observer = new win.MutationObserver((records) => {
    batches++;
    for (const record of records) {
      const kind = record.target instanceof win.SVGElement ? 'svg' : 'ui';
      const key = `${kind}:${record.attributeName || record.type}`;
      mutations[key] = (mutations[key] || 0) + 1;
      if (record.type === 'attributes' && record.oldValue === record.target.getAttribute(record.attributeName)) unchangedAttributes++;
    }
  });
  observer.observe(doc.body, { attributes: true, attributeOldValue: true, childList: true, subtree: true });
  let frames;
  const longAnimationFrameSupported = globalThis.PerformanceObserver?.supportedEntryTypes.includes('long-animation-frame') || false;
  if (longAnimationFrameSupported) {
    frames = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longFrames.push({
        durationMs: entry.duration, blockingMs: entry.blockingDuration,
        renderMs: entry.renderStart ? entry.startTime + entry.duration - entry.renderStart : 0,
        styleLayoutMs: entry.styleAndLayoutStart ? entry.startTime + entry.duration - entry.styleAndLayoutStart : 0,
        scripts: entry.scripts.map((script) => ({ durationMs: script.duration, forcedLayoutMs: script.forcedStyleAndLayoutDuration, source: script.sourceURL, function: script.sourceFunctionName, invoker: script.invoker })),
      });
    });
    frames.observe({ type: 'long-animation-frame' });
  }
  return () => {
    observer.disconnect(); frames?.disconnect();
    profile = { instrumented: true, mutationBatches: batches, mutations, unchangedAttributes, longAnimationFrameSupported,
      longFrameCount: longFrames.length,
      longFrameTotals: Object.fromEntries(['durationMs', 'blockingMs', 'renderMs', 'styleLayoutMs'].map((key) => [key, Number(longFrames.reduce((sum, frame) => sum + frame[key], 0).toFixed(2))])),
      longestFrames: longFrames.sort((a, b) => b.durationMs - a.durationMs).slice(0, 8),
    };
  };
}
await check('Foreground Android playback meets the sample 30 fps budget', async () => {
  // Start the actual app's connected-scene preview, including a dissolve boundary.
  click(get('scene-tabs').children[1]); click(get('sequence-mode'));
  get('sequence-canvas').scrollIntoView({ block: 'center' });
  const oldVisibility = document.visibilityState;
  let hiddenDuringRun = false;
  const visibility = () => { if (document.hidden) hiddenDuringRun = true; };
  document.addEventListener('visibilitychange', visibility);
  const intervals = []; let previous = 0; let start = 0;
  const stopProfile = profilePlayback();
  get('play-pause').click();
  await new Promise((resolve) => {
    const frame = (now) => {
      if (!start) start = now;
      if (previous && now - start > 600) intervals.push(now - previous);
      previous = now;
      if (now - start < 6500) requestAnimationFrame(frame); else resolve();
    };
    requestAnimationFrame(frame);
  });
  get('play-pause').click();
  stopProfile();
  document.removeEventListener('visibilitychange', visibility);
  const sorted = [...intervals].sort((a, b) => a - b);
  const mean = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
  benchmark = { sample: 'Actual studio sequence with fish, two diver rigs, environment and dissolve', seconds: 6.5, callbacks: intervals.length, callbackFps: Number((1000 / mean).toFixed(2)), p95IntervalMs: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)), maxIntervalMs: Number(sorted.at(-1).toFixed(2)), over50ms: intervals.filter((value) => value > 50).length, visibility: oldVisibility, viewport: { width: doc.documentElement.clientWidth, height: doc.documentElement.clientHeight }, appReadout: get('playback-stats').textContent };
  assert(oldVisibility === 'visible' && document.visibilityState === 'visible' && !hiddenDuringRun, 'Browser was not visible throughout the measurement');
  assert(benchmark.callbackFps >= 27 && benchmark.p95IntervalMs <= 50, `Playback budget missed: ${JSON.stringify(benchmark)}`);
  assert(get('stage-canvas').hidden && get('sequence-canvas').querySelector('svg'), 'Sequence playback did not render');
  assert(get('playback-stats').textContent.includes('callbacks/s'), 'Studio did not receive playback callbacks');
});

await check('No runtime errors or application error toasts', () => {
  assert(!errors.length, errors.join('; '));
  assert(!get('toast-region').querySelector('.toast-error'), 'Studio reported an error toast');
});
if (new URL(location.href).searchParams.has('production')) {
  const { checkProduction } = await import('./production-browser-check.js');
  await checkProduction({ check, assert, get, doc, win, click, change });
  await check('No runtime errors after Phase 3 controls', () => {
    assert(!errors.length, errors.join('; '));
    assert(!get('toast-region').querySelector('.toast-error'), 'Production controls reported an error toast');
  });
}
if (profile) {
  // Diagnostic control after acceptance: same visible page, studio paused. It
  // never contributes callbacks to the animation benchmark or its assertions.
  const intervals = [];
  let started = 0, previous = 0, hidden = document.hidden;
  const visibility = () => { if (document.hidden) hidden = true; };
  document.addEventListener('visibilitychange', visibility);
  await new Promise((resolve) => {
    const frame = (now) => {
      if (!started) started = now;
      if (previous && now - started > 600) intervals.push(now - previous);
      previous = now;
      if (now - started < 3000) requestAnimationFrame(frame); else resolve();
    };
    requestAnimationFrame(frame);
  });
  document.removeEventListener('visibilitychange', visibility);
  const sorted = [...intervals].sort((a, b) => a - b);
  profile.pausedControl = { seconds: 3, callbacks: intervals.length,
    callbackFps: Number((1000 * intervals.length / intervals.reduce((sum, value) => sum + value, 0)).toFixed(2)),
    p95IntervalMs: Number(sorted[Math.floor(sorted.length * 0.95)]?.toFixed(2)),
    continuouslyVisible: !hidden && !document.hidden, studioVisibility: doc.visibilityState,
    playbackPaused: get('play-pause').getAttribute('aria-label') === 'Play' };
}
const report = { phase: new URL(location.href).searchParams.has('production') ? 3 : 2, createdAt: new Date().toISOString(), userAgent: navigator.userAgent, platform: navigator.platform, devicePixelRatio, visibility: document.visibilityState, tests: results, passed: results.filter((result) => result.passed).length, failed: results.filter((result) => !result.passed).length, benchmark, ...(profile ? { profile } : {}), errors, limitations: ['Programmatic DOM and pointer checks do not certify physical finger accuracy or subjective motion quality.', 'Single short foreground sample; thermal throttling, backgrounding, and maximum-size projects are not certified.'] };
output.textContent = JSON.stringify(report, null, 2);
status.textContent = report.failed ? `${report.failed} browser check(s) failed` : `All ${report.passed} real-browser checks passed`;
const token = new URL(location.href).searchParams.get('token');
try { await fetch(`/__browser-result/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) }); }
catch (error) { status.textContent += ` · Result upload failed: ${error.message}`; }
}

runChecks().catch(async (error) => {
  const report = { phase: new URL(location.href).searchParams.has('production') ? 3 : 2, createdAt: new Date().toISOString(), userAgent: navigator.userAgent, passed: 0, failed: 1, tests: [{ name: 'Browser test harness', passed: false, error: error.stack || error.message }], errors: [error.message] };
  document.getElementById('status').textContent = 'Browser checks aborted';
  document.getElementById('results').textContent = JSON.stringify(report, null, 2);
  const token = new URL(location.href).searchParams.get('token');
  await fetch(`/__browser-result/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) });
});
