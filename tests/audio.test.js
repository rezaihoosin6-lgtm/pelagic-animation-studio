import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../js/editor.js';
import { ProductionEditor } from '../js/production.js';
import { AudioSession, exportSubtitles, subtitleCues, timedAudio } from '../js/audio.js';
import { sequenceSchedule, validateProject } from '../js/engine.js';

function prepared() {
  const editor = new Editor(), production = new ProductionEditor(editor);
  production.importScript('SCENE 1: A\nFish gather.\nSCENE 2: B\nFish swim.');
  for (const card of production.data.cards) production.editCard(card.id, 'approved', true);
  production.createScenes(); production.prepareNarration(); return { editor, production };
}

test('prepared narration is text with no pretend recording, on separate persistent audio tracks', () => {
  const { editor, production } = prepared(), audio = production.data.audio;
  assert.deepEqual(audio.tracks.map((track) => track.kind), ['narration', 'music', 'effects']);
  assert.equal(audio.tracks[0].clips.length, 2); assert.ok(audio.tracks[0].clips.every((clip) => clip.sourceId === null));
  production.prepareNarration(); assert.equal(production.data.audio.tracks[0].clips.length, 2);
  assert.deepEqual(new Editor(JSON.parse(editor.serialize())).project, editor.project);
});

test('subtitle timing follows real scene overlaps and reordering, escaping markup literally', () => {
  const { editor, production } = prepared();
  const [a, b] = production.data.cards;
  editor.selectScene(a.sceneId); editor.setTransition('dissolve', 1);
  const schedule = sequenceSchedule(editor.project), start = schedule.find((item) => item.scene.id === b.sceneId).start;
  assert.equal(subtitleCues(editor.project)[1].start, start);
  const id = production.data.audio.tracks[0].clips[0].id;
  production.editAudioClip(id, 'text', 'Fish <script> & facts');
  assert.match(exportSubtitles(editor.project, 'srt'), /&lt;script&gt; &amp; facts/);
  assert.match(exportSubtitles(editor.project, 'srt'), /\d\d:\d\d:\d\d,\d{3} -->/);
  assert.match(exportSubtitles(editor.project, 'vtt'), /^WEBVTT\n\n/);
  editor.moveScene(-1); assert.doesNotThrow(() => validateProject(editor.project));
  assert.throws(() => exportSubtitles(editor.project, 'mp4'));
});

test('source trims, out-of-scene cues and scene shortening are validated atomically', () => {
  const { editor, production } = prepared();
  const media = { id: 'recording-1', name: 'real.wav', mimeType: 'audio/wav', size: 100, duration: 5 };
  production.addAudioSource(media);
  const clip = production.data.audio.tracks[0].clips[0];
  production.editAudioClip(clip.id, 'sourceId', media.id);
  let before = editor.serialize();
  assert.throws(() => production.editAudioClip(clip.id, 'sourceIn', 5), /beyond/); assert.equal(editor.serialize(), before);
  assert.throws(() => production.editAudioClip(clip.id, 'duration', 99), /beyond|duration/); assert.equal(editor.serialize(), before);
  production.editAudioClip(clip.id, 'duration', 2);
  editor.selectScene(clip.sceneId); before = editor.serialize();
  assert.throws(() => editor.setDuration(1), /audio cues/); assert.equal(editor.serialize(), before);
  const music = editor.project.production.audio.tracks.find((track) => track.kind === 'music');
  production.addAudioClip('music', media.id, 0, 2);
  production.muteTrack(music.id, true);
  assert.equal(timedAudio(editor.project).find((item) => item.kind === 'music').muted, true);
});

function audioBoundary() {
  const created = [], revoked = [], alerts = [];
  class Media {
    constructor(src) { this.duration = 5; this.currentTime = 0; this.paused = true; created.push(this); if (src) this.src = src; }
    set src(value) { this.url = value; queueMicrotask(() => this.onloadedmetadata?.()); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    removeAttribute() {} load() {}
  }
  const win = { Audio: Media, URL: { createObjectURL: () => `blob:test-${created.length}`, revokeObjectURL: (url) => revoked.push(url) }, setTimeout, clearTimeout };
  return { win, created, revoked, alerts, session: new AudioSession(win, (message) => alerts.push(message)) };
}

test('local audio boundary verifies metadata and relink identity, then releases session URLs', async () => {
  const { session, revoked } = audioBoundary();
  const file = { name: 'real.wav', type: 'audio/wav', size: 100 };
  const media = await session.importFile(file); assert.equal(media.duration, 5); assert.ok(session.sources.has(media.id));
  await assert.rejects(session.importFile({ ...file, size: 101 }, media), /same filename/);
  await assert.rejects(session.importFile(file, { ...media, duration: 6 }), /duration does not match/);
  const relinked = await session.importFile(file, media); assert.equal(relinked.id, media.id);
  assert.equal(session.sources.size, 1); session.dispose(); assert.equal(session.sources.size, 0); assert.ok(revoked.length >= 3);
});

test('audio sync schedules only linked real sources, follows seeks/speed, stops on pause and mute', async () => {
  const { session, created } = audioBoundary(); const media = await session.importFile({ name: 'real.wav', type: 'audio/wav', size: 100 });
  const clip = { id: 'clip-1', sourceId: media.id, sceneId: 'scene-1', start: 1, sequenceStart: 11, duration: 2, sourceIn: 0.2, gain: 0.5, muted: false };
  session.sync([{ ...clip, sourceId: null }], { sequence: true, time: 11.5 }, true); assert.equal(session.active.size, 0);
  session.sync([clip], { sequence: true, time: 11.5 }, true, 1.5);
  const audio = created.at(-1); assert.ok(Math.abs(audio.currentTime - 0.7) < 0.00001); assert.equal(audio.playbackRate, 1.5); assert.equal(audio.volume, 0.5);
  session.sync([clip], { sequence: true, time: 12.8 }, true); assert.ok(Math.abs(audio.currentTime - 2) < 0.00001);
  session.sync([{ ...clip, muted: true }], { sequence: true, time: 12.8 }, true); assert.equal(audio.paused, true);
  session.sync([clip], { sequence: false, sceneId: 'scene-1', time: 1.5 }, true);
  session.pause(); assert.equal(session.active.size, 0); session.dispose();
});
