import { produceDocumentary, AUTOMATIC_STAGES } from './auto-documentary.js';
import { DocumentaryRenderer, SceneRenderer } from './renderer.js';
import { sequenceFrame, sequenceSchedule, timecode } from './engine.js';
import { subtitleCues, exportSubtitles } from './audio.js';
import { renderExportSVG } from './export.js';

export function createAutomaticDocumentaryPanel({ doc, win, download, pauseEditor = () => {}, Renderer = SceneRenderer, yieldControl }) {
  const names = ['panel', 'script', 'pace', 'start', 'cancel', 'status', 'stages', 'preview', 'subtitles', 'play', 'seek', 'time', 'project', 'frame', 'plan', 'srt', 'mp4', 'export-status'];
  const ui = Object.fromEntries(names.map((name) => [name, doc.getElementById(`auto-${name}`)]));
  const listeners = [], pendingYields = new Map();
  let disposed = false, active = null, result = null, renderer = null, playing = false;
  let animation = null, position = 0, schedule = [], cues = [], request = 0;
  const stageState = new Map();
  const on = (element, name, fn) => { element.addEventListener(name, fn); listeners.push(() => element.removeEventListener(name, fn)); };
  const yieldToBrowser = yieldControl || (() => new Promise((resolve) => {
    const timer = win.setTimeout(() => { pendingYields.delete(timer); resolve(); }, 0);
    pendingYields.set(timer, resolve);
  }));
  const wake = () => { for (const [timer, resolve] of pendingYields) { win.clearTimeout(timer); resolve(); } pendingYields.clear(); };
  function showStages(event) {
    if (event) stageState.set(event.stage, event);
    ui.stages.innerHTML = AUTOMATIC_STAGES.map(([id, label]) => {
      const entry = stageState.get(id), state = entry?.state || 'pending';
      return `<li data-state="${state}">${label}: ${state}${entry?.completed ? ` (${entry.completed}/${entry.total})` : ''}</li>`;
    }).join('');
  }
  function pause() {
    playing = false;
    if (animation !== null) win.cancelAnimationFrame(animation);
    animation = null; ui.play.textContent = 'Play preview';
    ui.play.setAttribute('aria-pressed', 'false');
  }
  function frame(time) {
    if (!result || !renderer) return;
    const duration = result.plan.output.duration;
    position = Math.max(0, Math.min(duration, time));
    renderer.frame(sequenceFrame(result.project, Math.min(position, (result.plan.output.frameCount - 1) / 30), schedule));
    ui.seek.value = String(position);
    ui.time.textContent = `${timecode(position, 30)} / ${timecode(duration, 30)}`;
    const text = cues.filter((cue) => position >= cue.start - 0.000001 && position < cue.end - 0.000001).map((cue) => cue.text).join('\n');
    ui.subtitles.textContent = text; ui.subtitles.hidden = !text;
  }
  function play() {
    if (!result || active || disposed) return;
    if (playing) { pause(); return; }
    pauseEditor();
    if (position >= result.plan.output.duration) frame(0);
    const origin = win.performance.now() - position * 1000;
    playing = true; ui.play.textContent = 'Pause preview'; ui.play.setAttribute('aria-pressed', 'true');
    const tick = (now) => {
      if (!playing || disposed) return;
      frame((now - origin) / 1000);
      if (position >= result.plan.output.duration) pause();
      else animation = win.requestAnimationFrame(tick);
    };
    animation = win.requestAnimationFrame(tick);
  }
  function controls() {
    ui.start.disabled = Boolean(active); ui.cancel.disabled = !active;
    for (const name of ['play', 'seek', 'project', 'frame', 'plan', 'srt']) ui[name].disabled = !result || Boolean(active);
    ui.script.disabled = Boolean(active); ui.pace.disabled = Boolean(active);
    ui.mp4.disabled = true;
  }
  async function start() {
    if (active || disposed) return;
    pause(); pauseEditor();
    const controller = new AbortController(); active = controller;
    stageState.clear(); showStages(); controls();
    ui.status.textContent = 'Producing local SVG animation…';
    ui.panel.setAttribute('aria-busy', 'true');
    try {
      const next = await produceDocumentary(ui.script.value, { wordsPerMinute: Number(ui.pace.value), signal: controller.signal,
        yieldControl: yieldToBrowser, onProgress: (event) => { if (!disposed) showStages(event); } });
      controller.signal.throwIfAborted();
      if (disposed) return;
      // Publish only a fully validated result. The studio's current project is
      // never replaced, and a failed/cancelled run retains the previous preview.
      result = next; position = 0;
      schedule = sequenceSchedule(result.project); cues = subtitleCues(result.project);
      ui.preview.innerHTML = '';
      renderer = new DocumentaryRenderer(ui.preview, Renderer);
      ui.seek.max = String(result.plan.output.duration);
      frame(0);
      ui.status.textContent = `${result.analysis.scenes.length} script scene(s), ${result.analysis.shots.length} animated shot(s), ${result.plan.output.duration.toFixed(2)} seconds. SVG ready at a 1080p / 30 FPS export schedule. Timing is estimated; audio and MP4 were not created.`;
    } catch (error) {
      if (!disposed) {
        const current = [...stageState.entries()].find(([, event]) => event.state === 'running');
        if (current) showStages({ stage: current[0], state: controller.signal.aborted ? 'cancelled' : 'failed' });
        ui.status.textContent = `${controller.signal.aborted ? 'Production cancelled.' : error.message}${result ? ' Previous production is still available.' : ''}`;
      }
    } finally {
      active = null;
      if (!disposed) { controls(); ui.panel.setAttribute('aria-busy', 'false'); }
    }
  }
  function cancel() { active?.abort(); wake(); }
  const save = (fn) => () => { if (result && !active) fn(result); };
  on(ui.start, 'click', start);
  on(ui.cancel, 'click', cancel);
  on(ui.play, 'click', play);
  on(ui.seek, 'input', () => { pause(); frame(Number(ui.seek.value)); });
  on(ui.project, 'click', save(({ project }) => download(JSON.stringify(project, null, 2), 'automatic-documentary.json', 'application/json')));
  on(ui.plan, 'click', save(({ plan }) => download(JSON.stringify(plan, null, 2), 'automatic-export-plan.json', 'application/json')));
  on(ui.frame, 'click', save(({ plan }) => download(renderExportSVG(plan, 0), 'automatic-frame-000000.svg', 'image/svg+xml')));
  on(ui.srt, 'click', save(({ project }) => download(exportSubtitles(project), 'automatic-subtitles.srt', 'application/x-subrip')));
  on(doc, 'visibilitychange', () => { if (doc.hidden) pause(); });
  on(ui.panel, 'toggle', () => { if (!ui.panel.open) pause(); });
  on(win, 'beforeunload', (event) => {
    if (result || ui.script.value.trim()) { event.preventDefault(); event.returnValue = ''; }
  });
  const open = doc.getElementById('open-auto-production');
  on(open, 'click', () => { ui.panel.open = true; ui.panel.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); ui.script.focus?.(); });

  async function inspectCapabilities() {
    const current = ++request;
    // Same-origin, read-only tool detection. This endpoint never reads provider
    // configuration, contacts Xingchi, installs packages, or returns credentials.
    if (!win.fetch) return;
    try {
      const response = await win.fetch('/api/local-capabilities', { cache: 'no-store' });
      if (!response.ok) throw new Error('Local capability inspection unavailable.');
      const capabilities = await response.json();
      if (disposed || current !== request) return;
      if (capabilities.mode !== 'local-only' || capabilities.networkRequests !== false || !Array.isArray(capabilities.mp4?.blockers)) throw new Error('Unverified local capabilities.');
      ui['export-status'].textContent = `MP4 blocked. ${capabilities.mp4.blockers.join(' ')}`;
    } catch {
      if (!disposed && current === request) ui['export-status'].textContent = 'MP4 unavailable in this build. Local tool detection could not be verified.';
    }
  }
  showStages(); controls(); inspectCapabilities();
  return { start, cancel, pause, play, frame, get result() { return result; }, get position() { return position; },
    dispose() { disposed = true; request++; cancel(); pause(); listeners.forEach((remove) => remove()); } };
}
