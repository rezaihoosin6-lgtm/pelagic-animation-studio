import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScene, makeObject } from '../js/engine.js';
import { renderSVG, escapeHTML, bubblePosition, cameraTransform } from '../js/renderer.js';

test('the same scene and time produce identical SVG preview markup', () => {
  const scene = makeScene('Ocean', 12, 'underwater');
  assert.equal(renderSVG(scene, 2), renderSVG(scene, 2));
  assert.match(renderSVG(scene, 2), /width="1280" height="720"/);
  assert.doesNotMatch(renderSVG(scene, 2), /NaN|undefined/);
});

test('time changes character anatomy, plants, bubbles, and camera transforms', () => {
  const scene = makeScene('Ocean', 12, 'underwater');
  const start = renderSVG(scene, 0);
  const later = renderSVG(scene, 0.4);
  for (const part of ['tail', 'fin', 'dorsal']) {
    const pattern = new RegExp(`data-part="${part}" transform="([^"]+)"`);
    assert.notEqual(start.match(pattern)[1], later.match(pattern)[1]);
  }
  assert.notEqual(start, later);
  assert.notDeepEqual(bubblePosition(0, 0), bubblePosition(0, 1));
});

test('caption content is escaped and multiline text remains structured', () => {
  const scene = makeScene();
  scene.objects.push(makeObject('text', { text: '<script>alert("x")</script>\nSecond & third' }));
  const svg = renderSVG(scene);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /Second &amp; third/);
  assert.equal((svg.match(/<tspan /g) || []).length, 2);
  assert.equal(escapeHTML('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
});

test('hidden layers and editor overlays are explicit and separable', () => {
  const scene = makeScene();
  scene.objects.push(makeObject('rock', { visible: false }));
  assert.match(renderSVG(scene), /display="none"/);
  assert.doesNotMatch(renderSVG(scene), /data-selection|data-guides/);
  assert.match(renderSVG(scene, 0, true), /data-selection/);
  assert.match(renderSVG(scene, 0, true), /data-guides/);
});

test('camera transforms preserve the established 720p scene coordinate system', () => {
  assert.equal(cameraTransform({ x: 640, y: 360, zoom: 1, rotation: 0 }), 'translate(640 360) scale(1) rotate(0) translate(-640 -360)');
});
