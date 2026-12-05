import { ProductionEditor, categoryFor } from './production.js';
import { ASSET_CATEGORIES } from './production-schema.js';
import { generationRequest } from './providers.js';
import { exportSubtitles } from './audio.js';
import { createExportPlan, renderExportSVG } from './export.js';
import { SHOTS } from './engine.js';
import { escapeHTML as esc, renderSVG } from './renderer.js';

export function createProductionPanel({ doc, win, editor, pause, changed, notify, selectScene, download, audioSession }) {
  const model = new ProductionEditor(editor);
  const root = doc.getElementById('production-panel');
  const source = doc.getElementById('script-input');
  const pace = doc.getElementById('script-pace');
  const cards = doc.getElementById('storyboard-cards');
  const style = doc.getElementById('production-style');
  const listeners = [];
  let request = 0, disposed = false, displayedScript = null;
  const on = (element, type, action) => {
    const handler = async (event) => { try { await action(event); } catch (error) { notify(error.message, true); } };
    element.addEventListener(type, handler); listeners.push(() => element.removeEventListener(type, handler));
  };
  const field = (card, name, label, content) => `<label class="field"><span>${label}</span>${content || `<textarea rows="2" data-card="${card.id}" data-pfield="${name}" maxlength="${['characters', 'environment', 'props'].includes(name) ? 1000 : 2000}">${esc(card[name])}</textarea>`}</label>`;
  function render() {
    const data = model.data;
    if (displayedScript !== data.script) { source.value = data.script; displayedScript = data.script; }
    pace.value = String(data.wordsPerMinute);
    style.value = data.styleGuide;
    renderLibrary();
    renderAudio();
    doc.getElementById('production-summary').textContent = `${data.cards.length} storyboard scene(s) · Local suggestions · No AI provider connected`;
    cards.innerHTML = data.cards.map((card, index) => `<article class="storyboard-card"><h3>Scene ${index + 1}${card.approved ? ' · Reviewed' : ' · Review needed'}</h3>
      <div class="storyboard-preview">${root.open && card.sceneId ? renderSVG(editor.project.scenes.find((scene) => scene.id === card.sceneId), 0) : `<span>${esc(SHOTS[card.shot])}<br>${esc(card.title)}<br>${card.sceneId ? 'Linked animation scene' : 'Planned visual · no generated image'}</span>`}</div>
      ${field(card, 'title', 'Title', `<input data-card="${card.id}" data-pfield="title" maxlength="100" value="${esc(card.title)}">`)}
      ${field(card, 'visual', 'Suggested visual — editable')}
      ${field(card, 'characters', 'Characters')}${field(card, 'environment', 'Environment')}${field(card, 'props', 'Props')}
      ${field(card, 'shot', 'Camera shot', `<select data-card="${card.id}" data-pfield="shot">${Object.entries(SHOTS).map(([id, label]) => `<option value="${id}"${card.shot === id ? ' selected' : ''}>${label}</option>`).join('')}</select>`)}
      ${field(card, 'transition', 'Outgoing transition', `<select data-card="${card.id}" data-pfield="transition">${['cut', 'dissolve', 'fade'].map((id) => `<option${card.transition === id ? ' selected' : ''}>${id}</option>`).join('')}</select>`)}
      ${field(card, 'template', 'Editable scene scaffold', `<select data-card="${card.id}" data-pfield="template"><option value="blank"${card.template === 'blank' ? ' selected' : ''}>Blank scene + title</option><option value="underwater"${card.template === 'underwater' ? ' selected' : ''}>Existing underwater SVG scene</option></select>`)}
      <label class="field"><span>Reuse a library asset</span><select data-card-asset="${card.id}"><option value="">Choose asset…</option>${editor.project.assets.map((asset) => `<option value="${asset.id}">${esc(asset.name)} · ${categoryFor(asset)}</option>`).join('')}</select></label><button type="button" data-production-action="use-asset" data-card="${card.id}">Add asset to plan</button>
      <ul>${card.assetIds.map((id) => `<li>${esc(editor.project.assets.find((asset) => asset.id === id).name)} <button type="button" data-production-action="unuse-asset" data-card="${card.id}" data-asset="${id}">Remove from plan</button></li>`).join('')}</ul>
      ${field(card, 'duration', 'Estimated duration · seconds', `<input type="number" min="1" max="120" step="0.1" value="${card.duration}" data-card="${card.id}" data-pfield="duration">`)}
      <p class="field-note">Timing is estimated from reading pace. No narration recording has been created.</p>
      ${card.narration.map((segment, i) => `<fieldset class="narration-segment"><legend>Narration ${i + 1}</legend><label class="field"><span>Text</span><textarea rows="2" maxlength="2000" data-card="${card.id}" data-segment="${segment.id}" data-pfield="text">${esc(segment.text)}</textarea></label><div class="production-inline">${['start', 'end'].map((name) => `<label class="field"><span>${name} · seconds</span><input type="number" min="0" max="${card.duration}" step="0.01" value="${segment[name]}" data-card="${card.id}" data-segment="${segment.id}" data-pfield="${name}"></label>`).join('')}</div></fieldset>`).join('')}
      <label class="production-check"><input type="checkbox" data-card="${card.id}" data-pfield="approved"${card.approved ? ' checked' : ''}> I reviewed this scene's suggestions and estimated timing</label>
      <div class="inspector-actions"><button type="button" data-production-action="earlier" data-card="${card.id}">Earlier</button><button type="button" data-production-action="later" data-card="${card.id}">Later</button>${card.sceneId ? `<button type="button" data-production-action="open-scene" data-card="${card.id}">Open linked scene</button>` : `<button type="button" data-production-action="create-scene" data-card="${card.id}"${card.approved ? '' : ' disabled'}>Create reviewed scene</button>`}</div>
      ${card.sceneId ? '<p class="field-note">Plan edits are notes for review; they do not overwrite the linked animation. Edit its layers and timing in the studio.</p>' : ''}
      <div class="inspector-actions">${['image', 'video', 'narration'].map((kind) => `<button type="button" data-production-action="request-${kind}" data-card="${card.id}"${card.approved ? '' : ' disabled'}>Download ${kind} request</button>`).join('')}</div>
    </article>`).join('') || '<p>Paste a script and choose Split script for review. Existing animation scenes stay in the editor.</p>';
  }
  function renderLibrary() {
    const filter = doc.getElementById('production-asset-filter').value || 'all';
    doc.getElementById('production-assets').innerHTML = editor.project.assets.filter((asset) => filter === 'all' || categoryFor(asset) === filter).map((asset) => `<article class="storyboard-card"><label class="field"><span>Asset name</span><input data-library-asset="${asset.id}" data-library-field="name" maxlength="100" value="${esc(asset.name)}"></label><label class="field"><span>Category</span><select data-library-asset="${asset.id}" data-library-field="category">${ASSET_CATEGORIES.map((category) => `<option${categoryFor(asset) === category ? ' selected' : ''}>${category}</option>`).join('')}</select></label><label class="field"><span>Appearance and consistency notes</span><textarea data-library-asset="${asset.id}" data-library-field="description" maxlength="2000">${esc(asset.description || '')}</textarea></label><p class="field-note">${asset.objects.length} SVG layer(s). Reuse retains identity, colors and geometry; instances are independently editable.</p><button type="button" data-production-action="insert-library" data-asset="${asset.id}">Insert into active scene</button></article>`).join('') || '<p>No assets in this category. Create one below, or save a layer / environment in the studio.</p>';
  }
  function renderAudio() {
    const audio = model.data.audio;
    const sources = audio?.media || [];
    doc.getElementById('audio-source-select').innerHTML = '<option value="">Choose imported source…</option>' + sources.map((media) => `<option value="${media.id}">${esc(media.name)} · ${audioSession.sources.has(media.id) ? 'Linked this session' : 'Relink needed'}</option>`).join('');
    doc.getElementById('audio-relink-select').innerHTML = '<option value="">Import as new source</option>' + sources.map((media) => `<option value="${media.id}">Relink ${esc(media.name)}</option>`).join('');
    doc.getElementById('subtitle-enabled').checked = audio?.subtitlesEnabled ?? true;
    doc.getElementById('production-audio-tracks').innerHTML = audio?.tracks.map((track) => `<article class="audio-track"><h3>${esc(track.name)}</h3><label class="production-check"><input type="checkbox" data-audio-track="${track.id}"${track.muted ? ' checked' : ''}>Mute audio track (subtitles remain available)</label>${track.clips.map((clip) => `<fieldset class="narration-segment"><legend>${clip.sceneId ? esc(editor.project.scenes.find((scene) => scene.id === clip.sceneId).name) : 'Whole sequence'} · ${!clip.sourceId ? 'Unrecorded cue' : audioSession.sources.has(clip.sourceId) ? 'Local audio linked' : 'Audio relink needed'}</legend><label class="field"><span>Cue / subtitle text</span><textarea rows="2" maxlength="2000" data-audio-clip="${clip.id}" data-audio-field="text">${esc(clip.text)}</textarea></label><div class="production-inline">${['start', 'duration', 'sourceIn', 'gain'].map((name) => `<label class="field"><span>${({ start: 'Start in scene · s', duration: 'Clip length · s', sourceIn: 'Source in · s', gain: 'Volume · 0–1' })[name]}</span><input type="number" min="0" step="0.01" data-audio-clip="${clip.id}" data-audio-field="${name}" value="${clip[name]}"></label>`).join('')}</div><label class="field"><span>Recorded audio source</span><select data-audio-clip="${clip.id}" data-audio-field="sourceId"><option value="">Unrecorded / no source</option>${sources.map((media) => `<option value="${media.id}"${clip.sourceId === media.id ? ' selected' : ''}>${esc(media.name)}</option>`).join('')}</select></label><button type="button" data-production-action="remove-audio" data-clip="${clip.id}">Remove cue</button></fieldset>`).join('') || '<p class="field-note">No clips on this track.</p>'}</article>`).join('') || '<p>No audio is recorded or generated. Prepare narration cues or import real audio to start separate tracks.</p>';
  }
  on(doc.getElementById('split-script'), 'click', () => {
    if (model.data.cards.length && !model.data.cards.some((card) => card.sceneId) && !win.confirm('Replace this storyboard draft and its reviewed suggestions? Save JSON first to keep the current draft. Existing animation scenes and assets are preserved.')) return;
    pause(); model.importScript(source.value, Number(pace.value)); changed();
  });
  on(doc.getElementById('script-file'), 'change', async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    const current = ++request, project = editor.project;
    try {
      if (file.size > 256 * 1024) throw new Error('Script file must be 256 KiB or smaller. Use plain text or Markdown.');
      const text = await file.text();
      if (disposed || current !== request || editor.project !== project) return;
      if (text.length > 100000) throw new Error('Script must be at most 100,000 characters.');
      source.value = text;
      notify('Script loaded into the text box. Split script to review suggestions.');
    } finally { event.target.value = ''; }
  });
  on(style, 'change', () => { pause(); model.setStyle(style.value); changed(); });
  on(doc.getElementById('production-asset-filter'), 'change', renderLibrary);
  on(doc.getElementById('create-production-asset'), 'click', () => {
    pause(); model.createAsset(doc.getElementById('production-asset-type').value, doc.getElementById('production-asset-name').value, doc.getElementById('production-asset-notes').value); changed();
  });
  on(doc.getElementById('prepare-narration'), 'click', () => { pause(); model.prepareNarration(); changed(); });
  on(doc.getElementById('subtitle-enabled'), 'change', (event) => { pause(); model.setSubtitles(event.target.checked); changed(); });
  on(doc.getElementById('audio-file'), 'change', async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    const project = editor.project;
    const previous = model.data.audio?.media.find((media) => media.id === doc.getElementById('audio-relink-select').value);
    let media;
    try {
      pause(); media = await audioSession.importFile(file, previous);
      if (disposed || editor.project !== project) { audioSession.removeSource(media.id); return; }
      if (!previous) model.addAudioSource(media);
      changed(); notify('Real audio source linked for this session. Save JSON and keep the original file for relinking.');
    } catch (error) { if (media && !previous) audioSession.removeSource(media.id); throw error; }
    finally { event.target.value = ''; }
  });
  on(doc.getElementById('add-audio-clip'), 'click', () => { pause(); model.addAudioClip(doc.getElementById('audio-track-kind').value, doc.getElementById('audio-source-select').value); changed(); });
  on(root, 'toggle', () => { if (root.open) render(); });
  on(root, 'click', (event) => {
    const button = event.target.closest?.('[data-production-action]');
    if (!button) return;
    const { productionAction: action, card } = button.dataset;
    pause();
    if (action === 'earlier' || action === 'later') model.moveCard(card, action === 'earlier' ? -1 : 1);
    else if (action === 'create-scene') model.createScenes([card]);
    else if (action === 'create-reviewed') model.createScenes();
    else if (action === 'open-scene') selectScene(model.data.cards.find((item) => item.id === card).sceneId);
    else if (action === 'insert-library') editor.insertAsset(button.dataset.asset);
    else if (action === 'use-asset') model.useAsset(card, root.querySelector(`[data-card-asset="${card}"]`).value);
    else if (action === 'unuse-asset') model.useAsset(card, button.dataset.asset, true);
    else if (action === 'remove-audio') model.removeAudioClip(button.dataset.clip);
    else if (action === 'srt' || action === 'vtt') { download(exportSubtitles(editor.project, action), `documentary-subtitles.${action}`, action === 'vtt' ? 'text/vtt' : 'application/x-subrip'); return; }
    else if (action === 'export-plan') { download(JSON.stringify(createExportPlan(editor.project), null, 2), 'documentary-export-plan.json', 'application/json'); return; }
    else if (action === 'export-frame') { download(renderExportSVG(createExportPlan(editor.project), 0), 'documentary-frame-000000.svg', 'image/svg+xml'); return; }
    else if (action.startsWith('request-')) { download(JSON.stringify(generationRequest(editor.project, card, action.slice(8)), null, 2), 'generation-request.json', 'application/json'); return; }
    else return;
    changed();
  });
  on(root, 'change', (event) => {
    const item = event.target, { card, segment, pfield } = item.dataset;
    if (item.dataset.audioTrack) { pause(); model.muteTrack(item.dataset.audioTrack, item.checked); changed(); return; }
    if (item.dataset.audioField) {
      const field = item.dataset.audioField;
      if (!['sourceId', 'text'].includes(field) && !item.value.trim()) throw new Error('Enter an audio timing or volume value.');
      pause(); model.editAudioClip(item.dataset.audioClip, field, field === 'sourceId' ? item.value || null : field === 'text' ? item.value : Number(item.value)); changed(); return;
    }
    if (item.dataset.libraryField) { pause(); model.editAsset(item.dataset.libraryAsset, item.dataset.libraryField, item.value); changed(); return; }
    if (!card || !pfield) return;
    const numeric = ['duration', 'start', 'end'].includes(pfield);
    if (numeric && !item.value.trim()) throw new Error('Enter a timing value.');
    const value = pfield === 'approved' ? item.checked : numeric ? Number(item.value) : item.value;
    pause();
    if (segment) model.editSegment(card, segment, pfield, value); else model.editCard(card, pfield, value);
    changed();
  });
  render();
  return { model, render, dispose() { disposed = true; request++; listeners.forEach((remove) => remove()); } };
}
