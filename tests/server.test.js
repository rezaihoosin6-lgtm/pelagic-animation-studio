import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

let child;
let address;
before(async () => {
  child = spawn('python3', ['-B', 'scripts/serve.py', '--port', '0'], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'] });
  address = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local test server did not start')), 10000);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Local test server exited: ${code}`)); });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
  });
});
after(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;
  }
});

test('the local server serves every editor dependency with correct types', async () => {
  for (const [path, type] of [['/', /text\/html/], ['/index.html', /text\/html/], ['/styles.css', /text\/css/], ...['app', 'editor', 'engine', 'renderer', 'rigs', 'production-schema', 'production', 'production-panel', 'auto-documentary', 'auto-documentary-panel', 'providers', 'audio', 'export'].map((name) => [`/js/${name}.js`, /javascript/])]) {
    const response = await fetch(address + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), type, path);
    assert.ok((await response.text()).length > 0, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('backups, Git, credential paths, source tests, and directory listing stay private', async () => {
  for (const path of ['/.git/config', '/.backups/', '/.env', '/package.json', '/tests/engine.test.js', '/tests/browser.html', '/tests/browser-check.js', '/tests/production-browser-check.js', '/reports/android-browser-check.json', '/__browser-result/anything', '/scripts/browser-check.py', '/scripts/export-frames.mjs', '/scripts/local_capabilities.py', '/scripts/produce-documentary.mjs', '/reports/auto-documentary-sample/manifest.json', '/js/', '/%2e%2e/.git/config', '/%2eenv']) {
    const response = await fetch(address + path);
    assert.equal(response.status, 404, path);
    assert.doesNotMatch(await response.text(), /Directory listing/);
  }
});

test('local capability diagnostics return only tool status, never credentials or a claim of working MP4', async () => {
  const response = await fetch(address + '/api/local-capabilities');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const status = await response.json();
  assert.equal(status.mode, 'local-only'); assert.equal(status.networkRequests, false);
  assert.equal(status.mp4.available, false); assert.equal(status.mp4.implemented, false);
  assert.ok(status.mp4.blockers.length);
  assert.doesNotMatch(JSON.stringify(status), /apiKey|Authorization|Bearer|xingchi\.key/);
  const head = await fetch(address + '/api/local-capabilities', { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(await head.text(), '');
});

test('HEAD requests expose only public assets and include browser restrictions', async () => {
  const publicResponse = await fetch(address + '/js/app.js', { method: 'HEAD' });
  assert.equal(publicResponse.status, 200);
  assert.equal(await publicResponse.text(), '');
  assert.equal(publicResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.match(publicResponse.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(publicResponse.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(publicResponse.headers.get('content-security-policy'), /media-src 'self' blob:/);
  assert.equal((await fetch(address + '/.git/HEAD', { method: 'HEAD' })).status, 404);
});
