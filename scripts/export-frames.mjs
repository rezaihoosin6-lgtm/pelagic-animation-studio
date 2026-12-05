// Writes actual SVG frames and a self-contained planning manifest. This is not
// a rasterizer, encoder or MP4 export command. No external processes are run.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createExportPlan, exportFrames, renderExportSVG } from '../js/export.js';

const args = process.argv.slice(2);
try {
  const input = args.shift();
  if (!input || input.startsWith('--')) throw new Error('Usage: node scripts/export-frames.mjs project.json --out NEW_DIRECTORY [--from N] [--count N | --all] [--no-subtitles]');
  const options = {}; let all = false, subtitles;
  while (args.length) {
    const flag = args.shift();
    if (flag === '--all') all = true;
    else if (flag === '--no-subtitles') subtitles = false;
    else if (['--out', '--from', '--count'].includes(flag)) { const value = args.shift(); if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`); options[flag.slice(2)] = value; }
    else throw new Error(`Unknown option: ${flag}`);
  }
  if (!options.out || (all && options.count)) throw new Error('Use --out NEW_DIRECTORY and choose --count or --all.');
  const file = await readFile(resolve(input));
  if (file.byteLength > 5 * 1024 * 1024) throw new Error('Project JSON exceeds the existing 5 MiB import limit.');
  const plan = createExportPlan(JSON.parse(file.toString('utf8')), subtitles === undefined ? {} : { subtitles });
  const from = Number(options.from || 0), count = all ? plan.output.frameCount - from : Number(options.count || 1);
  const frames = exportFrames(plan, { from, count });
  // Validate before making the directory. Refuse existing output directories.
  const first = frames.next();
  const output = resolve(options.out);
  await mkdir(output);
  await writeFile(join(output, 'export-plan.json'), JSON.stringify({ ...plan, writtenRange: { from, count }, mp4Created: false }, null, 2) + '\n', { flag: 'wx' });
  let next = first;
  while (!next.done) {
    const frame = next.value;
    await writeFile(join(output, `frame-${String(frame.index).padStart(6, '0')}.svg`), renderExportSVG(plan, frame.index), { flag: 'wx' });
    next = frames.next();
  }
  console.log(JSON.stringify({ directory: output, framesWritten: count, width: 1920, height: 1080, fps: plan.output.fps, mp4Created: false, nextStep: 'Rasterize frames, provide recorded audio, encode and verify MP4 with a real encoder.' }, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
