import { readFile } from 'node:fs/promises';
import { produceDocumentary } from '../js/auto-documentary.js';
import { writeDocumentaryFiles } from './documentary-files.mjs';

const controller = new AbortController();
process.once('SIGINT', () => controller.abort(new Error('Production cancelled; existing output is retained.')));
try {
  const args = process.argv.slice(2), input = args.shift();
  if (!input || input.startsWith('--')) throw new Error('Usage: node scripts/produce-documentary.mjs script.txt --out NEW_DIRECTORY [--pace 80..240]');
  const options = {};
  while (args.length) {
    const flag = args.shift(), value = args.shift();
    if (!['--out', '--pace'].includes(flag) || !value || value.startsWith('--') || options[flag]) throw new Error('Use --out NEW_DIRECTORY and optional --pace 80..240, once each.');
    options[flag] = value;
  }
  if (!options['--out']) throw new Error('Choose a new output directory with --out. Existing directories are never overwritten.');
  const source = await readFile(input);
  if (source.byteLength > 256 * 1024) throw new Error('Script file exceeds 256 KiB.');
  const result = await produceDocumentary(source.toString('utf8'), {
    wordsPerMinute: options['--pace'] === undefined ? 140 : Number(options['--pace']), signal: controller.signal,
    onProgress: ({ stage, state }) => { if (state === 'complete') console.error(`${stage}: complete`); },
  });
  const output = await writeDocumentaryFiles(result, options['--out'], { signal: controller.signal,
    onProgress: (completed, total) => console.error(`SVG frames: ${completed}/${total}`) });
  console.log(JSON.stringify({ ...output, nextStep: 'SVG sequence complete. Rasterization, FFmpeg encoding and MP4 verification remain blocked; no MP4 or audio was created.' }, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
