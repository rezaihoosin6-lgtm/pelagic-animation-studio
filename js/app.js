import { Editor } from './editor.js';
import { SceneRenderer, DocumentaryRenderer, escapeHTML } from './renderer.js';
import { createProductionPanel } from './production-panel.js';
import { createAutomaticDocumentaryPanel } from './auto-documentary-panel.js';
import { AudioSession, timedAudio } from './audio.js';
import {
  WIDTH, HEIGHT, propertiesFor, evaluate, keyAt, timecode, screenToWorld,
  validateProject, clone, round, RIGS, SHOTS, evaluateCamera, cameraAtDepth, sequenceSchedule, sequenceFrame,
} from './engine.js';

export function createStudio(doc, win, Renderer = SceneRenderer) {
  const ids = [
    'project-name', 'save-status', 'new-project', 'save-project', 'export-video', 'load-project',
    'scene-tabs', 'add-scene', 'duplicate-scene', 'toggle-layer-panel', 'add-layer-type', 'add-layer',
    'layer-list', 'select-tool', 'guides-toggle', 'scene-meta-name', 'scene-meta-duration', 'fit-stage',
    'preview-zoom', 'preview-zoom-value', 'stage-wrap', 'stage-canvas', 'stage-hint', 'stage-time',
    'inspector-title', 'selection-badge', 'inspector-content', 'go-start', 'play-pause', 'stop',
    'time-display', 'duration-display', 'auto-key', 'timeline-zoom', 'timeline-scroll', 'timeline-inner',
    'timeline-ruler', 'timeline-rows', 'playhead', 'toast-region',
    'continue-scene', 'asset-select', 'insert-asset', 'save-environment', 'sequence-canvas',
    'previous-key', 'next-key', 'sequence-mode', 'loop-playback', 'playback-speed', 'timeline-scope', 'sequence-readout', 'playback-stats',
  ];
  const ui = Object.fromEntries(ids.map((id) => {
    const element = doc.getElementById(id);
    if (!element) throw new Error(`Missing editor element: ${id}`);
    return [id, element];
  }));
  const editor = new Editor();
  const renderer = new Renderer(ui['stage-canvas']);
  const listeners = [];
  const timers = new Set();
  const downloadUrls = new Set();
  let playing = false;
  let animationFrame = null;
  let guides = false;
  let drag = null;
  let scrubbing = null;
  let loadRequest = 0;
  let disposed = false;
  let status = 'Sample project · save JSON to keep';
  let sequenceMode = false;
  let sequenceTime = 0;
  let sequenceRenderer = null;
  let loop = false;
  let inspectorInputs = [];
  let inspectorKeys = [];
  let lastInspectorUpdate = -Infinity;
  let productionPanel = null;
  let automaticPanel = null;
  const audioSession = new AudioSession(win, (message, error) => toast(message, error));
  let audioClips = [];
  const setText = (element, value) => { if (element.textContent !== value) element.textContent = value; };

  function later(callback, delay) {
    const id = win.setTimeout(() => { timers.delete(id); if (!disposed) callback(); }, delay);
    timers.add(id);
  }

  function toast(message, error = false) {
    const item = doc.createElement('div');
    item.className = `toast${error ? ' toast-error' : ''}`;
    item.textContent = message;
    ui['toast-region'].append(item);
    later(() => item.remove(), 6000);
  }

  function updateStatus() {
    ui['save-status'].textContent = editor.dirty ? '● Unsaved changes' : status;
    ui['save-status'].classList.toggle('is-dirty', editor.dirty);
  }

  function pause(editedInput = null) {
    playing = false;
    audioSession.pause();
    if (animationFrame !== null) win.cancelAnimationFrame(animationFrame);
    animationFrame = null;
    ui['play-pause'].textContent = '▶';
    ui['play-pause'].title = 'Play';
    ui['play-pause'].setAttribute('aria-label', 'Play');
    updateInspectorValues(editedInput);
  }

  function fail(error) {
    pause();
    toast(error instanceof Error ? error.message : 'The operation could not be completed.', true);
    renderInspector();
    updateStatus();
  }

  function on(target, event, action) {
    const handler = (value) => {
      try {
        const pending = action(value);
        if (pending && typeof pending.catch === 'function') return pending.catch(fail);
      } catch (error) { fail(error); }
    };
    target.addEventListener(event, handler);
    listeners.push(() => target.removeEventListener(event, handler));
  }

  function fitStage() {
    const width = Math.max(160, ui['stage-wrap'].clientWidth - 32);
    const height = Math.max(100, ui['stage-wrap'].clientHeight - 52);
    const fit = Math.min(width, height * WIDTH / HEIGHT);
    const zoom = Number(ui['preview-zoom'].value) || 100;
    ui['stage-canvas'].style.width = `${Math.round(fit * zoom / 100)}px`;
    ui['sequence-canvas'].style.width = ui['stage-canvas'].style.width;
    ui['preview-zoom-value'].textContent = `${zoom}%`;
  }

  function renderScenes() {
    ui['project-name'].textContent = editor.project.name;
    ui['scene-tabs'].innerHTML = editor.project.scenes.map((scene, index) =>
      `<button type="button" class="scene-tab${scene.id === editor.scene.id ? ' is-active' : ''}" data-scene="${scene.id}" aria-pressed="${scene.id === editor.scene.id}"><span>${String(index + 1).padStart(2, '0')}</span>${escapeHTML(scene.name)}</button>`).join('');
    ui['add-scene'].disabled = editor.project.scenes.length >= 50;
    ui['duplicate-scene'].disabled = editor.project.scenes.length >= 50;
    ui['continue-scene'].disabled = editor.project.scenes.length >= 50;
    ui['scene-meta-name'].textContent = editor.scene.name;
    ui['scene-meta-duration'].textContent = timecode(editor.scene.duration, editor.project.fps);
    ui['duration-display'].textContent = timecode(editor.scene.duration, editor.project.fps);
    const rate = doc.querySelector('.frame-rate');
    if (rate) rate.textContent = `${editor.project.fps} FPS`;
    ui['asset-select'].innerHTML = '<option value="">Choose saved asset…</option>' + editor.project.assets.map((asset) => `<option value="${asset.id}">${escapeHTML(asset.name)} · ${asset.objects.length} layer(s)</option>`).join('');
    ui['insert-asset'].disabled = !editor.project.assets.length;
  }

  function renderLayers() {
    const camera = `<div class="layer-row${editor.selectedId === 'camera' ? ' is-selected' : ''}"><button class="layer-select" type="button" data-select="camera" aria-pressed="${editor.selectedId === 'camera'}"><span class="layer-symbol">CAM</span><span>Camera</span></button></div>`;
    ui['layer-list'].innerHTML = camera + [...editor.scene.objects].reverse().map((object) =>
      `<div class="layer-row${object.id === editor.selectedId ? ' is-selected' : ''}${object.visible ? '' : ' is-hidden'}"><button class="layer-select" type="button" data-select="${object.id}" aria-pressed="${object.id === editor.selectedId}"><span class="layer-symbol" style="color:${object.color}">${escapeHTML(object.type.slice(0, 3).toUpperCase())}</span><span>${escapeHTML(object.name)}</span></button><button class="layer-action" type="button" data-toggle="visible" data-id="${object.id}" title="${object.visible ? 'Hide' : 'Show'} layer" aria-label="${object.visible ? 'Hide' : 'Show'} ${escapeHTML(object.name)}">${object.visible ? '◉' : '○'}</button><button class="layer-action" type="button" data-toggle="locked" data-id="${object.id}" title="${object.locked ? 'Unlock' : 'Lock'} layer" aria-label="${object.locked ? 'Unlock' : 'Lock'} ${escapeHTML(object.name)}">${object.locked ? '▣' : '□'}</button></div>`).join('');
    ui['add-layer'].disabled = editor.scene.objects.length >= 100;
  }

  function renderInspector() {
    const owner = editor.owner;
    const pose = editor.pose;
    const disabled = owner.locked ? ' disabled' : '';
    const field = (label, control) => `<label class="field"><span>${label}</span>${control}</label>`;
    const input = (name, value, extra = '') => `<input data-field="${name}" value="${escapeHTML(value)}" ${extra}>`;
    const projectFields = field('Project name', input('project-name', editor.project.name, 'maxlength="100"')) +
      field('Scene name', input('scene-name', editor.scene.name, 'maxlength="100"')) +
      field('Scene duration · seconds', input('scene-duration', editor.scene.duration, 'type="number" min="1" max="120" step="0.1"')) +
      field('Outgoing transition', `<select data-field="transition-type">${[['cut', 'Cut'], ['dissolve', 'Cross dissolve'], ['fade', 'Fade through dark']].map(([value, label]) => `<option value="${value}"${editor.scene.transition.type === value ? ' selected' : ''}>${label}</option>`).join('')}</select>`) +
      field('Transition · seconds', input('transition-duration', editor.scene.transition.duration, `type="number" min="0.1" max="${Math.min(5, editor.scene.duration / 2)}" step="0.1"`)) +
      '<p class="field-note">Transitions overlap adjacent shots. The final scene has no outgoing transition.</p><div class="inspector-actions"><button type="button" data-action="scene-earlier">Scene earlier</button><button type="button" data-action="scene-later">Scene later</button></div>';
    let details = '';
    if (owner.type !== 'camera') {
      details = field('Layer name', input('layer-name', owner.name, `maxlength="100"${disabled}`)) +
        field('Color', input('layer-color', owner.color, `type="color"${disabled}`));
      if (owner.type === 'text') details += field('Caption', `<textarea data-field="caption" maxlength="1000" rows="3"${disabled}>${escapeHTML(owner.text)}</textarea>`);
      if (RIGS[owner.type]) details += `<p class="field-note">Rig: ${RIGS[owner.type].name}. Joint pivots and proportions are shared across instances.</p><div class="inspector-actions"><button type="button" data-action="apply-rig"${disabled}>Reset swim cycle</button></div>`;
      details += `<div class="inspector-actions"><button type="button" data-action="save-asset"${disabled}>Save layer as asset</button></div><p class="field-note">Depth 0 pins a layer to the screen; 1 is the scene plane; larger values move the foreground faster.</p>`;
      details += `<div class="inspector-actions"><button type="button" data-action="duplicate-layer"${disabled}>Duplicate</button><button type="button" data-action="remove-layer" class="danger-button"${disabled}>Remove…</button><button type="button" data-action="forward"${disabled}>Forward</button><button type="button" data-action="backward"${disabled}>Backward</button></div>`;
    }
    if (owner.type === 'camera') details = field('Shot preset', `<select data-shot="preset">${Object.entries(SHOTS).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>`) +
      field('Shot subject', `<select data-shot="subject"><option value="">Choose subject…</option>${editor.scene.objects.filter((object) => !['background', 'text', 'rays', 'water', 'particles'].includes(object.type)).map((object) => `<option value="${object.id}"${editor.scene.camera.tracking?.targetId === object.id ? ' selected' : ''}>${escapeHTML(object.name)}</option>`).join('')}</select>`) +
      field('Shot movement · seconds', '<input data-shot="seconds" type="number" min="0.1" max="120" step="0.1" value="3">') +
      `<div class="inspector-actions"><button type="button" data-action="apply-shot">Apply shot at playhead</button><button type="button" data-action="match-camera">Match previous camera</button></div><p class="field-note">${editor.scene.camera.tracking ? 'Tracking follows the subject’s animated path.' : 'Presets author smooth camera keys over the chosen interval.'}</p>`;
    const props = Object.entries(propertiesFor(owner.type)).map(([property, spec]) => {
      const keyed = Boolean(keyAt(owner, property, editor.time, editor.project.fps));
      return `<div class="property-row"><label for="property-${property}">${spec.label}<span>${spec.unit}</span></label><input id="property-${property}" type="number" data-property="${property}" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${round(pose[property])}"${disabled}><button type="button" class="key-button${keyed ? ' is-keyed' : ''}" data-key-property="${property}" aria-pressed="${keyed}" aria-label="Add or remove ${spec.label} keyframe" title="Add or remove keyframe at the playhead"${disabled}>◆</button></div>`;
    }).join('');
    ui['inspector-title'].textContent = owner.type === 'camera' ? 'Camera' : owner.name;
    ui['selection-badge'].textContent = owner.type.slice(0, 3).toUpperCase();
    const key = editor.key;
    const keySpec = key && propertiesFor(owner.type)[editor.selectedKey.property];
    const keyEditor = key ? `<div class="key-editor"><h3>Selected key · ${keySpec.label}</h3>${field('Time · seconds', `<input data-key-edit="time" type="number" min="0" max="${editor.scene.duration}" step="${1 / editor.project.fps}" value="${key.time}"${disabled}>`)}${field('Value', `<input data-key-edit="value" type="number" min="${keySpec.min}" max="${keySpec.max}" step="${keySpec.step}" value="${key.value}"${disabled}>`)}${field('Outgoing interpolation', `<select data-key-edit="easing"${disabled}>${['smooth', 'linear', 'hold'].map((value) => `<option value="${value}"${value === key.easing ? ' selected' : ''}>${value}</option>`).join('')}</select>`)}<button type="button" data-action="delete-key"${disabled}>Delete selected key</button></div>` : '';
    ui['inspector-content'].innerHTML = `<div class="inspector-section"><h3>Project & scene</h3>${projectFields}<p class="field-note">Changing duration scales existing keyframe times.</p></div><div class="inspector-section"><h3>${owner.type === 'camera' ? 'Camera motion' : 'Selected layer'}</h3>${owner.locked ? '<p class="lock-notice">Layer locked. Unlock it in Layers to edit.</p>' : ''}${details}${props}${field('New / edited key easing', `<select data-field="easing"><option value="smooth"${editor.easing === 'smooth' ? ' selected' : ''}>Smooth</option><option value="linear"${editor.easing === 'linear' ? ' selected' : ''}>Linear</option><option value="hold"${editor.easing === 'hold' ? ' selected' : ''}>Hold</option></select>`)}<p class="field-note">Auto key adds a key at the playhead. With auto key off, changes offset the whole property track.</p>${keyEditor}</div>`;
    inspectorInputs = [...ui['inspector-content'].querySelectorAll('input[data-property]')];
    inspectorKeys = [...ui['inspector-content'].querySelectorAll('[data-key-property]')];
    lastInspectorUpdate = -Infinity;
  }

  function renderTimeline() {
    const pixelsPerSecond = 48 * (Number(ui['timeline-zoom'].value) || 100) / 100;
    const trackWidth = Math.max(400, editor.scene.duration * pixelsPerSecond);
    ui['timeline-inner'].style.width = `${160 + trackWidth}px`;
    ui['timeline-ruler'].style.width = `${trackWidth}px`;
    const markers = [];
    for (let second = 0; second <= editor.scene.duration; second += 1) markers.push(`<span class="ruler-tick" style="left:${second / editor.scene.duration * 100}%">${second}s</span>`);
    ui['timeline-ruler'].innerHTML = markers.join('');
    const all = ui['timeline-scope'].value === 'all';
    const owners = all ? [editor.scene.camera, ...editor.scene.objects] : [editor.owner];
    ui['timeline-rows'].innerHTML = owners.map((owner) => {
      const tracks = Object.entries(propertiesFor(owner.type)).filter(([property]) => !all || owner.tracks[property]?.length);
      return (all && tracks.length ? `<div class="timeline-owner">${escapeHTML(owner.name || 'Camera')}</div>` : '') + tracks.map(([property, spec]) =>
        `<div class="timeline-row"><div class="track-label">${spec.label}</div><div class="track-lane" data-lane="${property}">${(owner.tracks[property] || []).map((key) => `<button class="timeline-key${editor.selectedKey?.ownerId === owner.id && editor.selectedKey.property === property && editor.selectedKey.time === key.time ? ' is-selected' : ''}" type="button" style="left:${key.time / editor.scene.duration * 100}%" data-key-time="${key.time}" data-key-owner="${owner.id}" data-key-track="${property}" title="${spec.label}: ${round(key.value)} at ${key.time}s" aria-label="${escapeHTML(owner.name || 'Camera')} ${spec.label} keyframe at ${timecode(key.time, editor.project.fps)}">◆</button>`).join('')}</div></div>`).join('');
    }).join('');
    ui['timeline-ruler'].setAttribute('aria-valuemax', String(editor.scene.duration));
    positionPlayhead();
  }

  function positionPlayhead() {
    const width = Math.max(400, editor.scene.duration * 48 * (Number(ui['timeline-zoom'].value) || 100) / 100);
    const position = `translateX(${160 + editor.time / editor.scene.duration * width}px)`;
    if (ui.playhead.style.transform !== position) ui.playhead.style.transform = position;
    ui['timeline-ruler'].setAttribute('aria-valuenow', String(editor.time));
    const code = timecode(editor.time, editor.project.fps);
    if (ui['timeline-ruler'].getAttribute('aria-valuetext') !== code) ui['timeline-ruler'].setAttribute('aria-valuetext', code);
  }

  function updateInspectorValues(editedInput = null) {
    const owner = editor.owner;
    const pose = evaluate(owner, editor.time);
    for (const input of inspectorInputs) {
      const value = String(round(pose[input.dataset.property]));
      if (input !== editedInput && doc.activeElement !== input && input.value !== value) input.value = value;
    }
    for (const button of inspectorKeys) {
      const keyed = Boolean(keyAt(owner, button.dataset.keyProperty, editor.time, editor.project.fps));
      if (button.getAttribute('aria-pressed') === String(keyed)) continue;
      button.classList.toggle('is-keyed', keyed);
      button.setAttribute('aria-pressed', String(keyed));
    }
  }

  function renderFrame(schedule = sequenceMode ? sequenceSchedule(editor.project) : null, now = win.performance.now()) {
    if (sequenceMode) {
      const frame = sequenceFrame(editor.project, sequenceTime, schedule);
      if (editor.scene.id !== frame.scene.id) { editor.selectScene(frame.scene.id); renderScenes(); renderLayers(); renderInspector(); renderTimeline(); }
      editor.seek(frame.time, false);
      if (!sequenceRenderer) sequenceRenderer = new DocumentaryRenderer(ui['sequence-canvas'], Renderer);
      sequenceRenderer.frame(frame);
      const total = schedule.at(-1).end;
      setText(ui['sequence-readout'], `Sequence ${timecode(sequenceTime, editor.project.fps)} / ${timecode(total, editor.project.fps)} · ${frame.scene.name}${frame.next ? ` → ${frame.next.name}` : ''}`);
    } else {
      renderer.frame(editor.time, editor.selectedId, guides);
      setText(ui['sequence-readout'], 'Scene playback');
    }
    const code = timecode(editor.time, editor.project.fps);
    setText(ui['stage-time'], code);
    setText(ui['time-display'], code);
    positionPlayhead();
    if (audioClips.length) {
      audioSession.sync(audioClips, { sequence: sequenceMode, sceneId: editor.scene.id, time: sequenceMode ? sequenceTime : editor.time }, playing, Number(ui['playback-speed'].value) || 1);
      const at = sequenceMode ? sequenceTime : editor.time;
      const text = editor.project.production.audio.subtitlesEnabled ? audioClips.filter((clip) => clip.kind === 'narration' && (sequenceMode || clip.sceneId === editor.scene.id) && at >= (sequenceMode ? clip.sequenceStart : clip.start) && at < (sequenceMode ? clip.sequenceStart : clip.start) + clip.duration).map((clip) => clip.text).filter(Boolean).join('\n') : '';
      setText(doc.getElementById('subtitle-preview'), text);
      doc.getElementById('subtitle-preview').hidden = !text;
    }
    // The scene, timecode and playhead follow every callback. Numeric inspector
    // fields need only a readable 10 Hz refresh, plus an exact refresh on pause.
    if (!playing || now - lastInspectorUpdate >= 100) {
      updateInspectorValues();
      lastInspectorUpdate = now;
    }
  }

  function render() {
    audioClips = timedAudio(editor.project);
    if (!audioClips.length) { setText(doc.getElementById('subtitle-preview'), ''); doc.getElementById('subtitle-preview').hidden = true; }
    leaveSequence();
    renderer.mount(editor.scene);
    renderScenes(); renderLayers(); renderInspector(); renderTimeline();
    fitStage(); renderFrame(); updateStatus();
    productionPanel?.render();
  }

  function leaveSequence() {
    sequenceMode = false;
    ui['stage-canvas'].hidden = false;
    ui['sequence-canvas'].hidden = true;
    ui['sequence-mode'].setAttribute('aria-pressed', 'false');
  }

  function play() {
    automaticPanel?.pause();
    if (playing) { pause(); return; }
    const schedule = sequenceMode ? sequenceSchedule(editor.project) : null;
    const total = sequenceMode ? schedule.at(-1).end : editor.scene.duration;
    if (sequenceMode && sequenceTime >= total) sequenceTime = 0;
    if (!sequenceMode && editor.time >= total) editor.seek(0);
    playing = true;
    const startedAt = win.performance.now();
    const startedTime = sequenceMode ? sequenceTime : editor.time;
    const speed = Number(ui['playback-speed'].value) || 1;
    let previous = startedAt;
    const intervals = [];
    const costs = [];
    let lastStatsUpdate = -Infinity;
    ui['play-pause'].textContent = 'Ⅱ';
    ui['play-pause'].title = 'Pause';
    ui['play-pause'].setAttribute('aria-label', 'Pause');
    const tick = (now) => {
      if (!playing || disposed) return;
      const elapsed = startedTime + (now - startedAt) / 1000 * speed;
      const time = loop ? elapsed % total : Math.min(total, elapsed);
      if (sequenceMode) sequenceTime = time;
      else editor.seek(time, false);
      const before = win.performance.now();
      renderFrame(schedule, now);
      costs.push(win.performance.now() - before);
      intervals.push(now - previous); previous = now;
      if (intervals.length > 60) { intervals.shift(); costs.shift(); }
      if (intervals.length >= 10 && now - lastStatsUpdate >= 250) {
        const average = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
        const cost = costs.reduce((sum, value) => sum + value, 0) / costs.length;
        setText(ui['playback-stats'], `${Math.round(1000 / average)} callbacks/s · ${cost.toFixed(1)} ms update · ${intervals.filter((value) => value > 1500 / editor.project.fps).length} long intervals / ${intervals.length}`);
        lastStatsUpdate = now;
      }
      if (!loop && elapsed >= total) { pause(); return; }
      animationFrame = win.requestAnimationFrame(tick);
    };
    animationFrame = win.requestAnimationFrame(tick);
  }

  function safeToReplace() {
    return !editor.dirty || win.confirm('This will replace the current editor session. Save JSON first if you need to keep your changes. Continue?');
  }

  function saveProject() {
    const data = editor.serialize();
    const blob = new win.Blob([data], { type: 'application/json' });
    const url = win.URL.createObjectURL(blob);
    downloadUrls.add(url);
    const anchor = doc.createElement('a');
    const name = editor.project.name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pelagic-project';
    anchor.href = url;
    anchor.download = `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    anchor.hidden = true;
    doc.body.append(anchor);
    try {
      anchor.click();
      // A browser download request cannot prove the file reached device storage.
      status = 'JSON download requested';
      updateStatus();
      toast('JSON download requested. Verify it in Downloads; unsaved-change protection stays active.');
    } finally {
      anchor.remove();
      later(() => { win.URL.revokeObjectURL(url); downloadUrls.delete(url); }, 10000);
    }
    return data;
  }

  function download(data, filename, type = 'text/plain') {
    const url = win.URL.createObjectURL(new win.Blob([data], { type }));
    downloadUrls.add(url);
    const anchor = doc.createElement('a'); anchor.href = url; anchor.download = filename; anchor.hidden = true;
    doc.body.append(anchor);
    try { anchor.click(); } finally { anchor.remove(); later(() => { win.URL.revokeObjectURL(url); downloadUrls.delete(url); }, 10000); }
  }

  async function loadFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const request = ++loadRequest;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Project JSON must be 5 MiB or smaller.');
      const next = validateProject(JSON.parse(await file.text()));
      if (disposed || request !== loadRequest || !safeToReplace()) return;
      pause();
      audioSession.clear();
      editor.replaceProject(next);
      status = 'Project loaded';
      render();
      toast('Project loaded. The source JSON file was not changed.');
    } finally { event.target.value = ''; }
  }

  function removeSelectedLayer() {
    if (editor.owner.type === 'camera') return;
    editor.editableOwner();
    if (!win.confirm(`Remove “${editor.owner.name}” from this editor session? Save JSON first to keep a copy.`)) return;
    pause(); editor.removeLayer(); render();
  }

  on(ui['play-pause'], 'click', play);
  for (const id of ['go-start', 'stop']) on(ui[id], 'click', () => { pause(); sequenceTime = 0; editor.seek(0); renderFrame(); });
  on(ui['sequence-mode'], 'click', () => {
    pause();
    if (sequenceMode) { leaveSequence(); renderer.mount(editor.scene); renderFrame(); return; }
    sequenceTime = sequenceSchedule(editor.project).find((item) => item.scene.id === editor.scene.id).start + editor.time;
    sequenceMode = true;
    sequenceRenderer = null;
    ui['sequence-canvas'].innerHTML = '';
    ui['stage-canvas'].hidden = true; ui['sequence-canvas'].hidden = false;
    ui['sequence-mode'].setAttribute('aria-pressed', 'true');
    fitStage(); renderFrame();
  });
  on(ui['loop-playback'], 'click', () => { pause(); loop = !loop; ui['loop-playback'].setAttribute('aria-pressed', String(loop)); });
  on(ui['playback-speed'], 'change', pause);
  on(ui['timeline-scope'], 'change', renderTimeline);
  for (const [id, direction] of [['previous-key', -1], ['next-key', 1]]) on(ui[id], 'click', () => { pause(); leaveSequence(); renderer.mount(editor.scene); editor.adjacentKey(direction, ui['timeline-scope'].value === 'all'); renderLayers(); renderInspector(); renderTimeline(); renderFrame(); });
  on(ui['save-project'], 'click', saveProject);
  on(doc.getElementById('open-production'), 'click', () => {
    pause(); const panel = doc.getElementById('production-panel'); panel.open = true; panel.scrollIntoView?.({ block: 'start' });
  });
  on(ui['export-video'], 'click', () => {
    pause(); doc.getElementById('production-panel').open = true; doc.getElementById('production-export').scrollIntoView?.({ block: 'start' });
  });
  on(ui['load-project'], 'change', loadFile);
  on(ui['new-project'], 'click', () => {
    if (!safeToReplace()) return;
    loadRequest += 1;
    pause(); audioSession.clear(); editor.newProject(); status = 'New project'; render();
  });
  on(ui['scene-tabs'], 'click', (event) => {
    const tab = event.target.closest('[data-scene]');
    if (tab) { pause(); editor.selectScene(tab.dataset.scene); render(); }
  });
  on(ui['add-scene'], 'click', () => { pause(); editor.addScene(); render(); });
  on(ui['duplicate-scene'], 'click', () => { pause(); editor.addScene(true); render(); });
  on(ui['continue-scene'], 'click', () => { pause(); editor.continueScene(); render(); });
  on(ui['save-environment'], 'click', () => { editor.saveAsset(true); renderScenes(); updateStatus(); toast('Environment saved in the project library. Save JSON to keep it.'); });
  on(ui['insert-asset'], 'click', () => { pause(); editor.insertAsset(ui['asset-select'].value); render(); });
  on(ui['add-layer'], 'click', () => { pause(); editor.addLayer(ui['add-layer-type'].value); render(); });
  on(ui['layer-list'], 'click', (event) => {
    const toggle = event.target.closest('[data-toggle]');
    const selected = event.target.closest('[data-select]');
    if (toggle) { pause(); editor.toggleLayer(toggle.dataset.id, toggle.dataset.toggle); render(); }
    else if (selected) { pause(); if (sequenceMode) { leaveSequence(); renderer.mount(editor.scene); } editor.select(selected.dataset.select); renderLayers(); renderInspector(); renderTimeline(); renderFrame(); }
  });
  on(ui['inspector-content'], 'change', (event) => {
    const target = event.target;
    pause(target);
    if (target.dataset.shot) return;
    if (target.dataset.keyEdit) {
      if (!target.value.trim()) throw new Error('Enter a keyframe value.');
      const key = editor.key;
      if (!key) throw new Error('Select a keyframe first.');
      editor.editKey(target.dataset.keyEdit === 'time' ? Number(target.value) : key.time, target.dataset.keyEdit === 'value' ? Number(target.value) : key.value, target.dataset.keyEdit === 'easing' ? target.value : key.easing);
    } else if (target.dataset.property) {
      if (!target.value.trim()) throw new Error('Enter a valid number.');
      editor.setProperty(target.dataset.property, Number(target.value));
    } else {
      const value = target.value;
      switch (target.dataset.field) {
        case 'project-name': editor.setProjectName(value); break;
        case 'scene-name': editor.setSceneName(value); break;
        case 'scene-duration': editor.setDuration(Number(value)); break;
        case 'layer-name': editor.setLayerDetails('name', value); break;
        case 'layer-color': editor.setLayerDetails('color', value); break;
        case 'caption': editor.setLayerDetails('text', value); break;
        case 'easing': editor.setEasing(value); break;
        case 'transition-type': editor.setTransition(value, editor.scene.transition.duration); break;
        case 'transition-duration': editor.setTransition(editor.scene.transition.type, Number(value)); break;
        default: return;
      }
    }
    render();
  });
  on(ui['inspector-content'], 'click', (event) => {
    const key = event.target.closest('[data-key-property]');
    if (key) { pause(); if (sequenceMode) { leaveSequence(); renderer.mount(editor.scene); } editor.toggleKey(key.dataset.keyProperty); renderInspector(); renderTimeline(); renderFrame(); updateStatus(); return; }
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    if (action === 'remove-layer') { removeSelectedLayer(); return; }
    pause();
    if (action === 'duplicate-layer') editor.duplicateLayer();
    else if (action === 'forward') editor.moveLayer(1);
    else if (action === 'backward') editor.moveLayer(-1);
    else if (action === 'apply-rig') { if (!win.confirm('Replace the selected character’s joint tracks with its reusable swim cycle? Position and scale are preserved.')) return; editor.applyCharacterRig(); }
    else if (action === 'save-asset') { editor.saveAsset(); toast('Layer saved in the project library. Save JSON to keep it.'); }
    else if (action === 'apply-shot') editor.cameraShot(ui['inspector-content'].querySelector('[data-shot="preset"]').value, Number(ui['inspector-content'].querySelector('[data-shot="seconds"]').value), ui['inspector-content'].querySelector('[data-shot="subject"]').value || null);
    else if (action === 'match-camera') editor.matchPreviousShot();
    else if (action === 'scene-earlier') editor.moveScene(-1);
    else if (action === 'scene-later') editor.moveScene(1);
    else if (action === 'delete-key') editor.deleteSelectedKey();
    render();
  });
  on(ui['auto-key'], 'click', () => {
    editor.autoKey = !editor.autoKey;
    ui['auto-key'].classList.toggle('is-on', editor.autoKey);
    ui['auto-key'].setAttribute('aria-pressed', String(editor.autoKey));
  });
  on(ui['guides-toggle'], 'click', () => {
    guides = !guides;
    ui['guides-toggle'].classList.toggle('is-active', guides);
    ui['guides-toggle'].setAttribute('aria-pressed', String(guides));
    renderFrame();
  });
  on(ui['select-tool'], 'click', () => toast('Select a layer in the scene or Layers, then drag it or edit its properties.'));
  on(ui['preview-zoom'], 'input', fitStage);
  on(ui['fit-stage'], 'click', () => { ui['preview-zoom'].value = '100'; fitStage(); });
  on(ui['timeline-zoom'], 'input', renderTimeline);
  on(ui['toggle-layer-panel'], 'click', () => {
    const panel = ui['toggle-layer-panel'].closest('.layers-panel');
    const collapsed = panel.classList.toggle('is-collapsed');
    ui['toggle-layer-panel'].textContent = collapsed ? '›' : '‹';
    ui['toggle-layer-panel'].setAttribute('aria-expanded', String(!collapsed));
    ui['toggle-layer-panel'].title = collapsed ? 'Expand layers panel' : 'Collapse layers panel';
    fitStage();
  });

  function scrub(event, element) {
    const rect = element.getBoundingClientRect();
    if (!rect.width) return;
    pause();
    if (sequenceMode) { leaveSequence(); renderer.mount(editor.scene); }
    editor.seek((event.clientX - rect.left) / rect.width * editor.scene.duration);
    renderFrame();
  }
  function startScrub(event, element, capture) {
    if (event.button !== 0 || !event.isPrimary) return;
    scrubbing = { pointerId: event.pointerId, element, capture };
    capture.setPointerCapture(event.pointerId);
    scrub(event, element);
    event.preventDefault();
  }
  on(ui['timeline-ruler'], 'pointerdown', (event) => startScrub(event, ui['timeline-ruler'], ui['timeline-ruler']));
  on(ui['timeline-rows'], 'pointerdown', (event) => {
    const key = event.target.closest('[data-key-time]');
    if (key) { pause(); leaveSequence(); renderer.mount(editor.scene); editor.selectKey(key.dataset.keyOwner, key.dataset.keyTrack, Number(key.dataset.keyTime)); renderLayers(); renderInspector(); renderTimeline(); renderFrame(); return; }
    const lane = event.target.closest('[data-lane]');
    if (lane) startScrub(event, lane, ui['timeline-rows']);
  });
  on(ui['timeline-rows'], 'click', (event) => {
    const key = event.target.closest('[data-key-time]');
    if (key) { pause(); leaveSequence(); renderer.mount(editor.scene); editor.selectKey(key.dataset.keyOwner, key.dataset.keyTrack, Number(key.dataset.keyTime)); renderLayers(); renderInspector(); renderTimeline(); renderFrame(); }
  });
  for (const element of [ui['timeline-ruler'], ui['timeline-rows']]) {
    on(element, 'pointermove', (event) => {
      if (scrubbing && event.pointerId === scrubbing.pointerId) scrub(event, scrubbing.element);
    });
    const finishScrub = (event) => {
      if (!scrubbing || event.pointerId !== scrubbing.pointerId) return;
      const capture = scrubbing.capture;
      scrubbing = null;
      if (capture.hasPointerCapture(event.pointerId)) capture.releasePointerCapture(event.pointerId);
    };
    on(element, 'pointerup', finishScrub);
    on(element, 'pointercancel', finishScrub);
    on(element, 'lostpointercapture', finishScrub);
  }

  function worldPoint(event) {
    const rect = renderer.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) throw new Error('The stage is not visible.');
    return screenToWorld({ x: (event.clientX - rect.left) / rect.width * WIDTH, y: (event.clientY - rect.top) / rect.height * HEIGHT }, cameraAtDepth(evaluateCamera(editor.scene, editor.time), editor.pose.depth));
  }
  on(ui['stage-canvas'], 'pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    pause();
    const group = event.target.closest('[data-layer-id]');
    if (sequenceMode) { leaveSequence(); renderer.mount(editor.scene); }
    editor.select(group?.dataset.layerId || 'camera');
    renderLayers(); renderInspector(); renderTimeline(); renderFrame();
    if (!group || editor.owner.locked) return;
    const owner = editor.owner;
    drag = { pointerId: event.pointerId, point: worldPoint(event), pose: editor.pose, owner, base: clone(owner.base), tracks: clone(owner.tracks), dirty: editor.dirty, moved: false };
    ui['stage-canvas'].setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  on(ui['stage-canvas'], 'pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const point = worldPoint(event);
    if (!drag.moved && Math.hypot(point.x - drag.point.x, point.y - drag.point.y) < 2) return;
    drag.moved = true;
    editor.setProperty('x', drag.pose.x + point.x - drag.point.x);
    editor.setProperty('y', drag.pose.y + point.y - drag.point.y);
    renderFrame(); updateStatus();
  });
  function finishDrag(event, cancelled = false) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (cancelled) {
      drag.owner.base = drag.base;
      drag.owner.tracks = drag.tracks;
      editor.dirty = drag.dirty;
    }
    const pointerId = drag.pointerId;
    drag = null;
    if (ui['stage-canvas'].hasPointerCapture(pointerId)) ui['stage-canvas'].releasePointerCapture(pointerId);
    renderInspector(); renderTimeline(); renderFrame(); updateStatus();
  }
  on(ui['stage-canvas'], 'pointerup', (event) => finishDrag(event));
  on(ui['stage-canvas'], 'pointercancel', (event) => finishDrag(event, true));
  on(ui['stage-canvas'], 'lostpointercapture', (event) => finishDrag(event, true));
  on(doc, 'visibilitychange', () => { if (doc.hidden) pause(); });
  on(win, 'resize', fitStage);
  on(win, 'beforeunload', (event) => {
    if (editor.dirty) { event.preventDefault(); event.returnValue = ''; }
  });
  on(doc, 'keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveProject(); return; }
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space' && !event.target.closest?.('button, a, label')) { event.preventDefault(); play(); }
    else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) && [ui['timeline-ruler'], ui['stage-canvas']].includes(event.target)) {
      event.preventDefault(); pause();
      if (sequenceMode) { leaveSequence(); renderer.mount(editor.scene); }
      editor.seek(event.key === 'Home' ? 0 : event.key === 'End' ? editor.scene.duration : editor.time + (event.key === 'ArrowRight' ? 1 : -1) / editor.project.fps);
      renderFrame();
    } else if (event.key === 'Delete' && event.target === ui['stage-canvas']) removeSelectedLayer();
  });

  productionPanel = createProductionPanel({ doc, win, editor, pause, changed: render, notify: toast, selectScene: (id) => editor.selectScene(id), download, audioSession });
  automaticPanel = createAutomaticDocumentaryPanel({ doc, win, download, pauseEditor: pause, Renderer });
  render();
  return {
    editor, render, play, pause, saveProject, production: productionPanel.model, automatic: automaticPanel, audioSession,
    dispose() {
      disposed = true; loadRequest += 1; pause();
      productionPanel.dispose();
      automaticPanel.dispose();
      audioSession.dispose();
      for (const remove of listeners) remove();
      for (const timer of timers) win.clearTimeout(timer);
      timers.clear();
      for (const url of downloadUrls) win.URL.revokeObjectURL(url);
      downloadUrls.clear();
    },
  };
}

if (typeof document !== 'undefined') createStudio(document, globalThis);
