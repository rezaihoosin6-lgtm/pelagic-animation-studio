import test from 'node:test';
import assert from 'node:assert/strict';
import { SceneRenderer, DocumentaryRenderer, renderSVG, particlePosition } from '../js/renderer.js';
import { makeScene, makeObject, applyRig, sampleProject, sequenceFrame } from '../js/engine.js';
import { svgHost } from './helpers/svg-dom.js';

test('actual retained renderer matches deterministic SVG for every animated node at many times', () => {
  const scene = makeScene('Retained regression', 12, 'underwater');
  scene.objects.push(applyRig(makeObject('diver'), scene.duration));
  scene.camera.tracking = { targetId: scene.objects.find((object) => object.type === 'fish').id };
  scene.environmentOffset = 5;
  const host = svgHost(), renderer = new SceneRenderer(host); renderer.mount(scene);
  const originalSVG = renderer.svg;
  for (const time of [0, 0.01666, 0.2, 2.14, 6, 11.99, 12, 3, 0]) {
    renderer.frame(time);
    assert.equal(renderer.svg, originalSVG, 'a playback frame rebuilt the SVG tree');
    const fresh = svgHost(); fresh.innerHTML = renderSVG(scene, time, true);
    assert.equal(renderer.world.getAttribute('transform'), fresh.querySelector('[data-world]').getAttribute('transform'));
    for (const object of scene.objects) {
      const group = host.querySelector(`[data-layer-id="${object.id}"]`), expected = fresh.querySelector(`[data-layer-id="${object.id}"]`);
      for (const attribute of ['transform', 'opacity', 'display']) assert.equal(group.getAttribute(attribute), expected.getAttribute(attribute), `${object.type} ${attribute} at ${time}`);
      assert.equal(host.querySelector(`[data-depth-id="${object.id}"]`).getAttribute('transform'), fresh.querySelector(`[data-depth-id="${object.id}"]`).getAttribute('transform'));
      for (const selector of ['[data-part]', '[data-frond]', '[data-bubble]', '[data-mote]', '[data-drift]', '[data-water]', '[data-rays]', '[data-caption]']) {
        const actual = group.querySelectorAll(selector), target = expected.querySelectorAll(selector);
        assert.equal(actual.length, target.length);
        actual.forEach((node, index) => {
          for (const attribute of ['transform', 'cx', 'cy', 'font-size', 'letter-spacing']) assert.equal(node.getAttribute(attribute), target[index].getAttribute(attribute), `${object.type} ${selector} ${attribute} at ${time}`);
        });
      }
    }
  }
});

test('selection, guides, visibility and screen-pinned selection update without remounting', () => {
  const scene = makeScene('Overlays', 10, 'underwater'), fish = scene.objects.find((object) => object.type === 'fish');
  fish.base.depth = 0;
  const host = svgHost(), renderer = new SceneRenderer(host); renderer.mount(scene);
  renderer.frame(1, fish.id, true);
  assert.equal(renderer.selection.getAttribute('display'), 'inline');
  assert.equal(renderer.guides.getAttribute('display'), 'inline');
  assert.match(renderer.selection.getAttribute('transform'), /scale\(1\)/);
  fish.visible = false; renderer.frame(2, fish.id);
  assert.equal(renderer.selection.getAttribute('display'), 'none');
  assert.equal(renderer.nodes.get(fish.id).group.getAttribute('display'), 'none');
});

test('actual documentary compositor holds two trees and fades through dark at the midpoint', () => {
  const project = sampleProject(), host = svgHost(), renderer = new DocumentaryRenderer(host);
  project.scenes[0].transition = { type: 'dissolve', duration: 2 };
  renderer.frame(sequenceFrame(project, 10)); const incoming = renderer.layers[1].renderer.svg;
  renderer.frame(sequenceFrame(project, 11));
  assert.equal(renderer.layers[1].renderer.svg, incoming);
  assert.equal(host.children[1].style.opacity, '0.5');
  project.scenes[0].transition.type = 'fade'; renderer.frame(sequenceFrame(project, 11));
  assert.equal(host.children[0].style.opacity, '0'); assert.equal(host.children[1].style.opacity, '0');
  renderer.frame(sequenceFrame(project, 12));
  assert.equal(host.children[1].style.display, 'none');
  assert.equal(renderer.layers[0].scene.id, project.scenes[1].id);
});

function recordWrites(node, writes = []) {
  const set = node.setAttribute;
  node.setAttribute = function (name, value) { writes.push({ node: this, name, value }); return set.call(this, name, value); };
  node.children.forEach((child) => recordWrites(child, writes));
  return writes;
}

test('repeated poses write no SVG attributes and same-time edits still update', () => {
  const scene = makeScene('Stable poses', 10, 'underwater');
  const host = svgHost(), renderer = new SceneRenderer(host); renderer.mount(scene);
  const fish = scene.objects.find((object) => object.type === 'fish');
  renderer.frame(2, fish.id, true);
  const writes = recordWrites(renderer.svg);
  renderer.frame(2, fish.id, true);
  assert.equal(writes.length, 0, 'identical poses must not invalidate SVG paint');
  fish.base.scale = 1.7;
  fish.tracks.tail[10].value = 33;
  renderer.frame(2, fish.id, true);
  assert.match(renderer.nodes.get(fish.id).group.getAttribute('transform'), /scale\(1.7\)/);
  assert.match(host.querySelector('[data-part="tail"]').getAttribute('transform'), /rotate\(33\)/);
});

test('hidden effects skip animation work and catch up correctly when shown', () => {
  const scene = makeScene('Hidden effect'), effect = makeObject('particles', { visible: false });
  scene.objects.push(effect);
  const host = svgHost(), renderer = new SceneRenderer(host); renderer.mount(scene);
  renderer.frame(0);
  const writes = recordWrites(renderer.svg);
  renderer.frame(7);
  assert.equal(writes.length, 0, 'a hidden effect must not animate its descendants');
  effect.visible = true; renderer.frame(7);
  const fresh = svgHost(); fresh.innerHTML = renderSVG(scene, 7, true);
  const actual = host.querySelectorAll('[data-mote]'), expected = fresh.querySelectorAll('[data-mote]');
  actual.forEach((node, index) => {
    assert.equal(node.getAttribute('cx'), expected[index].getAttribute('cx'));
    assert.equal(node.getAttribute('cy'), expected[index].getAttribute('cy'));
  });
});

test('zero-current effects and ordinary-depth layers do not rewrite stable attributes', () => {
  const scene = makeScene('Frozen environment', 10);
  for (const type of ['particles', 'bubbles', 'water', 'rays']) scene.objects.push(makeObject(type, { base: { speed: 0, depth: 1 } }));
  const host = svgHost(), renderer = new SceneRenderer(host); renderer.mount(scene); renderer.frame(1);
  const writes = recordWrites(renderer.svg);
  renderer.frame(4);
  assert.equal(writes.length, 0);
  scene.camera.base.x += 20; renderer.frame(4);
  assert.equal(writes.length, 1, 'a normal-depth layer already inherits the world camera');
  assert.equal(writes[0].node, renderer.world);
});

test('the incoming SVG survives promotion after a dissolve without a scene remount', () => {
  const project = sampleProject(), host = svgHost(), renderer = new DocumentaryRenderer(host);
  project.scenes[0].transition = { type: 'dissolve', duration: 2 };
  renderer.frame(sequenceFrame(project, 11));
  const incoming = renderer.layers[1].renderer.svg;
  renderer.frame(sequenceFrame(project, 12));
  assert.equal(renderer.layers[0].renderer.svg, incoming);
  assert.equal(host.children.length, 2);
  assert.equal(host.children[0], renderer.layers[0].element);
});

test('shared particle drift preserves every original position across wrapping, seeks and current changes', () => {
  const scene = makeScene('Particle trajectories', 10, 'underwater');
  const host = svgHost(), renderer = new SceneRenderer(host); renderer.mount(scene);
  for (const offset of [0, 70, 1000000]) for (const speed of [0, 1, 2.7]) {
    scene.environmentOffset = offset;
    scene.objects.find((object) => object.type === 'particles').base.speed = speed;
    for (const time of [0, 0.016, 1, 139.99, 140, 500, -1, 0]) {
      renderer.frame(time);
      for (const object of scene.objects.filter((object) => ['background', 'particles'].includes(object.type))) {
        const motes = renderer.nodes.get(object.id).group.querySelectorAll('[data-mote]');
        assert.equal(motes.length, object.type === 'background' ? 42 : 48);
        const effectTime = (time + offset) * (object.base.speed ?? 1);
        for (const mote of motes) {
          const [, x, y] = mote.parent.getAttribute('transform').match(/translate\(([-\d.]+) ([-\d.]+)\)/);
          const expected = particlePosition(Number(mote.dataset.mote), effectTime);
          assert.ok(Math.abs(Number(mote.getAttribute('cx')) + Number(x) - expected.x) < 0.00011, `particle x at ${effectTime}`);
          assert.ok(Math.abs(Number(mote.getAttribute('cy')) + Number(y) - expected.y) < 0.00011, `particle y at ${effectTime}`);
        }
      }
    }
  }
});
