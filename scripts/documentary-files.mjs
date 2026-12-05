import { mkdir, writeFile, readFile, open, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExportPlan, exportFrames, renderExportSVG } from '../js/export.js';
import { exportSubtitles } from '../js/audio.js';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const json = (value) => JSON.stringify(value, null, 2) + '\n';
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

// Every frame is real SVG, written sequentially with a hash ledger. Only a
// successful final manifest certifies that the requested sequence was written.
// Existing output directories are always refused; partial runs are retained.
export async function writeDocumentaryFiles(result, directory, { signal, onProgress = () => {} } = {}) {
  signal?.throwIfAborted();
  const plan = createExportPlan(result.project);
  const projectText = json(plan.project), output = resolve(repositoryRoot, directory);
  const rendererFiles = ['engine.js', 'rigs.js', 'renderer.js', 'export.js', 'audio.js', 'production-schema.js', 'production.js', 'auto-documentary.js'];
  const renderer = createHash('sha256');
  for (const file of rendererFiles) { renderer.update(file); renderer.update(await readFile(new URL(`../js/${file}`, import.meta.url))); }
  const manifest = { format: 'pelagic-svg-production', version: 1, state: 'writing',
    output: plan.output, framesWritten: 0, mp4Created: false, audioRecorded: false,
    projectSha256: sha256(projectText), rendererSha256: renderer.digest('hex'), nodeVersion: process.version,
    frameLedger: 'frames.jsonl' };
  signal?.throwIfAborted();
  // Create missing parents recursively, but reserve the run directory exclusively.
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output);
  let ledger;
  const saveManifest = async () => {
    await writeFile(join(output, 'manifest.pending.json'), json(manifest), { flag: 'wx' });
    await rename(join(output, 'manifest.pending.json'), join(output, 'manifest.json'));
  };
  try {
    await saveManifest();
    for (const [name, text] of [
      ['project.json', projectText], ['analysis.json', json(result.analysis)], ['export-plan.json', json(plan)],
      ['subtitles.srt', exportSubtitles(plan.project)], ['subtitles.vtt', exportSubtitles(plan.project, 'vtt')],
    ]) { signal?.throwIfAborted(); await writeFile(join(output, name), text, { flag: 'wx' }); }
    ledger = await open(join(output, 'frames.jsonl'), 'wx');
    for (const frame of exportFrames(plan)) {
      signal?.throwIfAborted();
      const file = `frame-${String(frame.index).padStart(6, '0')}.svg`;
      const svg = renderExportSVG(plan, frame.index);
      await writeFile(join(output, file), svg, { flag: 'wx' });
      await ledger.writeFile(JSON.stringify({ ...frame, file, bytes: Buffer.byteLength(svg), sha256: sha256(svg) }) + '\n');
      manifest.framesWritten++;
      if (manifest.framesWritten % 30 === 0 || manifest.framesWritten === plan.output.frameCount) onProgress(manifest.framesWritten, plan.output.frameCount);
    }
    await ledger.sync(); await ledger.close(); ledger = null;
    signal?.throwIfAborted();
    manifest.state = 'complete';
    manifest.ledgerSha256 = sha256(await readFile(join(output, 'frames.jsonl')));
    await saveManifest();
    return { directory: output, ...manifest };
  } catch (error) {
    if (ledger) await ledger.close();
    manifest.state = signal?.aborted ? 'cancelled' : 'failed';
    // No raw exception text or user content is written to diagnostic messages.
    try { await saveManifest(); } catch { /* retain the earlier incomplete manifest */ }
    throw error;
  }
}
