import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir, rm, access, cp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { produceDocumentary } from '../js/auto-documentary.js';
import { writeDocumentaryFiles } from '../scripts/documentary-files.mjs';
const exec = promisify(execFile);
const hash = (data) => createHash('sha256').update(data).digest('hex');

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'pelagic-auto-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('the real production CLI writes every SVG frame, project, subtitles and an independently verified hash ledger', async (t) => {
  const directory = await workspace(t), script = join(directory, 'script.txt'), output = join(directory, 'production');
  await writeFile(script, 'ماهی در کنار مرجان شنا می‌کند.');
  const args = ['scripts/produce-documentary.mjs', script, '--out', output];
  const { stdout } = await exec(process.execPath, args);
  const result = JSON.parse(stdout);
  assert.equal(result.state, 'complete'); assert.equal(result.framesWritten, 90);
  assert.equal(result.mp4Created, false); assert.equal(result.audioRecorded, false);
  const files = await readdir(output);
  assert.equal(files.filter((file) => file.endsWith('.svg')).length, 90);
  assert.ok(!files.some((file) => /\.(mp4|png|wav)$/u.test(file)));
  const ledger = (await readFile(join(output, 'frames.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  for (const [index, entry] of ledger.entries()) {
    assert.equal(entry.index, index);
    const frame = await readFile(join(output, entry.file));
    assert.equal(hash(frame), entry.sha256);
  }
  const checked = await exec('python3', ['-B', 'scripts/verify-documentary.py', output]);
  const report = JSON.parse(checked.stdout);
  assert.equal(report.svgFramesVerified, 90); assert.equal(report.scheduledFps, 30);
  assert.equal(report.mp4.status, 'blocked'); assert.equal(report.mp4.codec, null);
  assert.ok(report.firstAndLastFramesDiffer);
  const original = await readFile(join(output, 'manifest.json'), 'utf8');
  await assert.rejects(exec(process.execPath, args));
  assert.equal(await readFile(join(output, 'manifest.json'), 'utf8'), original);
  await writeFile(join(output, 'frame-000001.svg'), 'corrupted');
  await assert.rejects(exec('python3', ['-B', 'scripts/verify-documentary.py', output]), /Frame integrity failed/);
});

test('the production CLI resolves relative --out once from the repository root and creates missing parents', async (t) => {
  // GitHub Actions checks out into work/<repository>/<repository>.
  const directory = await workspace(t), repository = join(directory, 'work', 'pelagic-animation-studio', 'pelagic-animation-studio');
  const scripts = join(repository, 'scripts');
  await mkdir(scripts, { recursive: true });
  await cp(new URL('../package.json', import.meta.url), join(repository, 'package.json'));
  await cp(new URL('../js/', import.meta.url), join(repository, 'js'), { recursive: true });
  for (const file of ['produce-documentary.mjs', 'documentary-files.mjs']) {
    await cp(new URL(`../scripts/${file}`, import.meta.url), join(scripts, file));
  }
  const script = join(directory, 'script.txt');
  await writeFile(script, 'A fish swims.');
  for (const [name, cwd] of [['root', repository], ['scripts', scripts], ['outside', directory]]) {
    await t.test(`called from ${name}`, async () => {
      const relativeOutput = name === 'root' ? join('output', 'pelagic-documentary') : join('output', name, 'pelagic-documentary');
      const output = join(repository, relativeOutput);
      const args = [join(scripts, 'produce-documentary.mjs'), script, '--out', relativeOutput];
      const { stdout } = await exec(process.execPath, args, { cwd });
      const result = JSON.parse(stdout);
      assert.equal(result.directory, output);
      assert.equal(result.state, 'complete'); assert.equal(result.framesWritten, 90);
      assert.equal((await readdir(output)).filter((file) => file.endsWith('.svg')).length, 90);
      if (cwd !== repository) await assert.rejects(access(join(cwd, relativeOutput)), { code: 'ENOENT' });
      const manifest = await readFile(join(output, 'manifest.json'), 'utf8');
      await assert.rejects(exec(process.execPath, args, { cwd }), /EEXIST/);
      assert.equal(await readFile(join(output, 'manifest.json'), 'utf8'), manifest);
    });
  }
});

test('cancelling a frame run retains a clearly incomplete directory and refuses a completion certificate', async (t) => {
  const directory = await workspace(t), output = join(directory, 'cancelled');
  const controller = new AbortController(), result = await produceDocumentary('A diver observes a fish.');
  await assert.rejects(writeDocumentaryFiles(result, output, { signal: controller.signal,
    onProgress: (count) => { if (count === 30) controller.abort(); } }), { name: 'AbortError' });
  const manifest = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'));
  assert.equal(manifest.state, 'cancelled'); assert.equal(manifest.framesWritten, 30); assert.equal(manifest.mp4Created, false);
  assert.equal((await readdir(output)).filter((name) => name.endsWith('.svg')).length, 30);
  await assert.rejects(exec('python3', ['-B', 'scripts/verify-documentary.py', output]), /does not certify a completed/);
});

test('invalid scripts, invalid CLI options and pre-cancelled jobs create no output', async (t) => {
  const directory = await workspace(t), script = join(directory, 'unsupported.txt'), output = join(directory, 'absent');
  await writeFile(script, 'A forest of ancient trees.');
  await assert.rejects(exec(process.execPath, ['scripts/produce-documentary.mjs', script, '--out', output]), /supports underwater/);
  await assert.rejects(access(output));
  await assert.rejects(exec(process.execPath, ['scripts/produce-documentary.mjs', script, '--out', output, '--pace', '0']));
  await assert.rejects(access(output));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(writeDocumentaryFiles(await produceDocumentary('A fish swims.'), output, { signal: controller.signal }));
  await assert.rejects(access(output));
});

test('local tool inspection neither contacts a provider nor installs anything when binaries are absent or broken', async () => {
  const code = `import sys, json, subprocess
sys.path.insert(0, 'scripts')
from unittest.mock import patch
from local_capabilities import local_capabilities
with patch('local_capabilities.shutil.which', return_value=None), patch('local_capabilities.subprocess.run') as run:
    result = local_capabilities()
    run.assert_not_called()
    assert all(not item['detected'] for item in result['tools'].values())
    assert result['networkRequests'] is False and result['mp4']['available'] is False
with patch('local_capabilities.shutil.which', return_value='/local/broken-tool'), patch('local_capabilities.subprocess.run', side_effect=subprocess.TimeoutExpired('tool', 3)):
    result = local_capabilities()
    assert all(not item['versionCheckPassed'] for item in result['tools'].values())
    assert result['mp4']['available'] is False
print(json.dumps(result))`;
  const { stdout } = await exec('python3', ['-B', '-c', code]);
  assert.equal(JSON.parse(stdout).networkRequests, false);
});
