import { validateProject, sequenceSchedule, sequenceFrame, WIDTH, HEIGHT } from './engine.js';
import { renderSVG, escapeHTML } from './renderer.js';
import { subtitleCues, timedAudio } from './audio.js';

export function createExportPlan(input, { subtitles = input.production?.audio?.subtitlesEnabled ?? true } = {}) {
  if (typeof subtitles !== 'boolean') throw new Error('Choose whether subtitles are included.');
  const project = validateProject(input), schedule = sequenceSchedule(project), seconds = schedule.at(-1).end;
  const frameCount = Math.ceil(seconds * project.fps - 0.0000001);
  const audio = timedAudio(project, schedule);
  return {
    format: 'pelagic-export-plan', version: 1, project,
    output: { width: 1920, height: 1080, fps: project.fps, frameCount, duration: frameCount / project.fps, authoredDuration: seconds,
      desiredContainer: 'mp4', desiredVideoCodec: 'h264', desiredPixelFormat: 'yuv420p', desiredAudioCodec: 'aac', sampleRate: 48000 },
    subtitles, audio,
    readiness: { svgFrames: 'implemented', rasterization: 'external rasterizer required', mp4: 'not implemented or verified',
      audio: audio.some((clip) => !clip.sourceId) ? 'unrecorded cues present; supply real recordings or choose an explicit silent output' : audio.length ? 'relink and decode real audio files in export worker' : 'no audio authored' },
    requirements: [
      'Rasterize every SVG frame at 1920 × 1080 with a fixed SVG engine and matching fonts.',
      'Relink source files and validate narration, music and effects timing against decoded audio.',
      'Mix recorded tracks at 48 kHz with source trims, sequence offsets, volume and mute settings.',
      'Encode H.264 video and AAC audio and mux an MP4 using FFmpeg or a verified external service.',
      'Verify dimensions, frame count, timestamps, duration, A/V sync and transitions with ffprobe and a playback review.',
    ],
  };
}

export function* exportFrames(plan, { from = 0, count = plan.output.frameCount - from } = {}) {
  if (!Number.isInteger(from) || !Number.isInteger(count) || from < 0 || count < 0 || from + count > plan.output.frameCount) throw new Error('Export frame range is outside the sequence.');
  for (let index = from; index < from + count; index++) yield { index, time: index / plan.output.fps, timestampUs: Math.round(index * 1000000 / plan.output.fps), durationUs: Math.round((index + 1) * 1000000 / plan.output.fps) - Math.round(index * 1000000 / plan.output.fps) };
}

function wrapSubtitle(text) {
  const lines = [];
  for (const line of text.split('\n')) {
    let current = '';
    for (const word of line.split(/\s+/u)) {
      if (current && current.length + word.length > 76) { lines.push(current); current = ''; }
      current += `${current ? ' ' : ''}${word}`;
    }
    if (current) lines.push(current);
  }
  return lines;
}
function standaloneSVG(markup) {
  // Preview markup is parsed as HTML, where bare data-* attributes are legal.
  // Standalone SVG is XML and requires quoted values even for marker attributes.
  return markup.replace(/<[^>]+>/g, (tag) => tag.replace(/\s(data-[a-z-]+)(?=[\s/>])/g, ' $1=""'));
}
export function renderExportSVG(plan, index) {
  if (plan.format !== 'pelagic-export-plan' || plan.version !== 1) throw new Error('Invalid export plan.');
  const [sample] = exportFrames(plan, { from: index, count: 1 });
  const frame = sequenceFrame(plan.project, sample.time);
  const shots = [frame.scene, frame.next].filter(Boolean).map((scene, layer) => {
    const opacity = frame.transition === 'fade' ? layer ? Math.max(0, frame.mix * 2 - 1) : Math.max(0, 1 - frame.mix * 2) : layer ? frame.mix : 1;
    return `<g data-export-shot="${layer}" opacity="${opacity}">${standaloneSVG(renderSVG(scene, layer ? frame.nextTime : frame.time))}</g>`;
  }).join('');
  // Ignore floating-point noise at adjacent frame-aligned cue boundaries.
  const active = plan.subtitles ? subtitleCues(plan.project).filter((cue) => sample.time >= cue.start - 1e-9 && sample.time < cue.end - 1e-9) : [];
  const lines = active.flatMap((cue) => wrapSubtitle(cue.text));
  const top = HEIGHT - 42 - lines.length * 26;
  const subtitle = !lines.length ? '' : `<g data-export-subtitle=""><rect x="64" y="${top - 25}" width="1152" height="${lines.length * 26 + 18}" rx="5" fill="#071b28" fill-opacity=".85"/><text x="640" y="${top}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="22">${lines.map((line, i) => `<tspan x="640" dy="${i ? 26 : 0}" direction="${/^[^\p{L}]*[\u0600-\u06ff]/u.test(line) ? 'rtl' : 'ltr'}" unicode-bidi="plaintext">${escapeHTML(line)}</tspan>`).join('')}</text></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Documentary export frame ${index}"><rect width="1280" height="720" fill="#071b28"/>${shots}${subtitle}</svg>`;
}
