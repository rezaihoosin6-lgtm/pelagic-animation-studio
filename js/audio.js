import { uid, sequenceSchedule } from './engine.js';

export function emptyAudio() {
  return { media: [], subtitlesEnabled: true, tracks: ['narration', 'music', 'effects'].map((kind) => ({ id: uid('track'), kind, name: kind === 'effects' ? 'Sound effects' : kind === 'music' ? 'Music' : 'Narration', muted: false, clips: [] })) };
}
export function timedAudio(project, schedule = sequenceSchedule(project)) {
  const starts = new Map(schedule.map((item) => [item.scene.id, item.start]));
  return (project.production?.audio?.tracks || []).flatMap((track) => track.clips.map((clip) => ({
    ...clip, kind: track.kind, muted: track.muted, trackId: track.id,
    sequenceStart: (clip.sceneId ? starts.get(clip.sceneId) : 0) + clip.start,
  })));
}
export function subtitleCues(project) {
  return timedAudio(project).filter((clip) => clip.kind === 'narration' && clip.text.trim()).map((clip) => ({
    id: clip.id, sceneId: clip.sceneId, localStart: clip.start, start: clip.sequenceStart, end: clip.sequenceStart + clip.duration, text: clip.text,
  })).sort((a, b) => a.start - b.start || a.end - b.end);
}
function timestamp(time, separator) {
  let ms = Math.round(time * 1000);
  const hours = Math.floor(ms / 3600000); ms %= 3600000;
  const minutes = Math.floor(ms / 60000); ms %= 60000;
  const seconds = Math.floor(ms / 1000); ms %= 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${separator}${String(ms).padStart(3, '0')}`;
}
export function exportSubtitles(project, format = 'srt') {
  if (!['srt', 'vtt'].includes(format)) throw new Error('Choose SRT or WebVTT subtitles.');
  const cues = subtitleCues(project);
  if (!cues.length) throw new Error('Prepare narration cues before exporting subtitles.');
  const vtt = format === 'vtt';
  return `${vtt ? 'WEBVTT\n\n' : ''}${cues.map((cue, i) => {
    // Subtitle parsers interpret tags; preserve the displayed literal text.
    const text = cue.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '').replace(/\n\s*\n/g, '\n');
    const end = Math.max(cue.end, Math.round(cue.start * 1000) / 1000 + 0.001);
    return `${i + 1}\n${timestamp(cue.start, vtt ? '.' : ',')} --> ${timestamp(end, vtt ? '.' : ',')}\n${text}\n`;
  }).join('\n')}`;
}

// Files and blob URLs stay in this session, never in saved project JSON.
// Restored projects must relink their real audio sources.
export class AudioSession {
  constructor(win, notify = () => {}) { this.win = win; this.notify = notify; this.sources = new Map(); this.active = new Map(); this.pending = new Set(); this.failed = new Set(); this.disposed = false; }
  async importFile(file, previous = null) {
    if (!this.win.Audio) throw new Error('This browser does not provide local audio metadata playback.');
    if (!file || !file.size || file.size > 50 * 1024 * 1024) throw new Error('Import a real audio file up to 50 MiB.');
    const fallback = ({ mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'audio/webm', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac' })[file.name.split('.').at(-1).toLowerCase()];
    const mimeType = file.type || fallback;
    if (!['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg', 'audio/webm', 'audio/mp4', 'audio/aac', 'audio/flac'].includes(mimeType)) throw new Error('Choose a supported audio file.');
    if (previous && (previous.name !== file.name || previous.size !== file.size || previous.mimeType !== mimeType)) throw new Error('Relink needs the same filename, byte size and audio type.');
    const url = this.win.URL.createObjectURL(file), audio = new this.win.Audio();
    try {
      const duration = await new Promise((resolve, reject) => {
        const cancel = () => finish(new Error('Audio import cancelled.'));
        const timeout = this.win.setTimeout(() => finish(new Error('Audio metadata timed out. The file may be unsupported.')), 15000);
        const finish = (error) => { this.win.clearTimeout(timeout); audio.onloadedmetadata = null; audio.onerror = null; this.pending.delete(cancel); error ? reject(error) : resolve(audio.duration); };
        this.pending.add(cancel);
        audio.onloadedmetadata = () => finish(); audio.onerror = () => finish(new Error('The browser could not decode this audio file.'));
        audio.preload = 'metadata'; audio.src = url;
      });
      if (this.disposed || !Number.isFinite(duration) || duration <= 0 || duration > 7200) throw new Error('Audio duration is unavailable or exceeds two hours.');
      if (previous && Math.abs(previous.duration - duration) > 0.05) throw new Error('Relink duration does not match the saved source.');
      const media = previous || { id: uid('audio'), name: file.name, mimeType, size: file.size, duration };
      this.removeSource(media.id); this.sources.set(media.id, { url, media }); return media;
    } catch (error) { this.win.URL.revokeObjectURL(url); throw error; }
    finally { audio.removeAttribute?.('src'); audio.load?.(); }
  }
  removeSource(id) {
    this.pause(); const source = this.sources.get(id);
    if (source) this.win.URL.revokeObjectURL(source.url);
    this.sources.delete(id);
  }
  pause() { for (const audio of this.active.values()) audio.pause(); this.active.clear(); this.failed.clear(); }
  clear() { for (const cancel of [...this.pending]) cancel(); this.pause(); for (const id of [...this.sources.keys()]) this.removeSource(id); }
  sync(clips, position, playing, rate = 1) {
    if (!playing) { if (this.active.size) this.pause(); return; }
    const audible = new Set();
    for (const clip of clips) {
      const source = this.sources.get(clip.sourceId);
      const start = position.sequence ? clip.sequenceStart : clip.start;
      if (!source || this.failed.has(clip.id) || clip.muted || clip.gain === 0 || (!position.sequence && clip.sceneId !== position.sceneId) || position.time < start || position.time >= start + clip.duration) continue;
      audible.add(clip.id);
      const time = clip.sourceIn + position.time - start;
      let audio = this.active.get(clip.id);
      if (!audio) {
        audio = new this.win.Audio(source.url); this.active.set(clip.id, audio);
        audio.currentTime = time; audio.playbackRate = rate; audio.volume = clip.gain;
        audio.play()?.catch(() => { if (this.active.get(clip.id) === audio) { audio.pause(); this.active.delete(clip.id); this.failed.add(clip.id); this.notify('Browser blocked or could not decode audio playback. Reopen the source and try Play.', true); } });
      } else {
        if (Math.abs(audio.currentTime - time) > 0.2) audio.currentTime = time;
        audio.playbackRate = rate; audio.volume = clip.gain;
      }
    }
    for (const [id, audio] of this.active) if (!audible.has(id)) { audio.pause(); this.active.delete(id); }
  }
  dispose() { this.disposed = true; this.clear(); }
}
