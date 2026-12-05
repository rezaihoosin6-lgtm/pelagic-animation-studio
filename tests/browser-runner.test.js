import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

test('opt-in browser runner serves the real modules, protects result writes and records a returned report', async (t) => {
  const output = `reports/.browser-runner-test-${process.pid}.json`;
  const child = spawn('python3', ['-B', 'scripts/browser-check.py', '--no-open', '--timeout', '10', '--output', output], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { const end = once(child, 'exit'); child.kill(); await end; }
    await unlink(new URL(`../${output}`, import.meta.url)).catch(() => {});
  });
  const exited = once(child, 'exit');
  let stderr = ''; child.stderr.on('data', (chunk) => { stderr += chunk; });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Browser check server did not start')), 5000);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
      const match = text.match(/http:\/\/127\.0\.0\.1:\d+\/tests\/browser\.html\?token=[\w-]+/);
      if (match) { clearTimeout(timer); resolve(new URL(match[0])); }
    });
  });
  for (const path of ['/tests/browser.html', '/tests/browser.css', '/tests/browser-check.js', '/js/rigs.js', '/']) {
    const response = await fetch(url.origin + path); assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  }
  assert.equal((await fetch(url.origin + '/.backups/')).status, 404);
  assert.equal((await fetch(url.origin + '/__browser-result/wrong-token', { method: 'POST' })).status, 404);
  // Transport check only: this deliberately does not claim to execute a browser.
  const report = { phase: 2, passed: 1, failed: 0, tests: [{ name: 'Runner transport self-test only', passed: true }] };
  const response = await fetch(`${url.origin}/__browser-result/${url.searchParams.get('token')}`, { method: 'POST', body: JSON.stringify(report) });
  assert.equal(response.status, 204);
  const [code] = await exited; assert.equal(code, 0, stderr);
  const saved = JSON.parse(await readFile(new URL(`../${output}`, import.meta.url), 'utf8'));
  assert.equal(saved.status, 'passed'); assert.deepEqual(saved.tests, report.tests);
});
