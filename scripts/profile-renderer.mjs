// CPU/DOM-write diagnostics only. The SVG double cannot measure browser FPS,
// layout, paint or GPU presentation; use npm run test:android for that.
import { performance } from 'node:perf_hooks';
import { makeScene, makeObject, applyRig, evaluate, sequenceFrame } from '../js/engine.js';
import { SceneRenderer, DocumentaryRenderer } from '../js/renderer.js';
import { svgHost } from '../tests/helpers/svg-dom.js';

const scene = makeScene('Android profiling sample', 12, 'underwater');
scene.objects.push(applyRig(makeObject('diver'), 12), applyRig(makeObject('diver'), 12));
scene.camera.tracking = { targetId: scene.objects.find((object) => object.type === 'fish').id };
const next = makeScene('Incoming shot', 10, 'underwater');
next.objects.push(applyRig(makeObject('diver'), 10));
scene.transition = { type: 'dissolve', duration: 2 };
const project = { scenes: [scene, next] };
const host = svgHost(), renderer = new SceneRenderer(host);
renderer.mount(scene); renderer.frame(1);
const prototype = Object.getPrototypeOf(host), original = prototype.setAttribute;
let writes = {}, unchanged = 0;
prototype.setAttribute = function (name, value) {
  writes[name] = (writes[name] || 0) + 1;
  if (this.getAttribute(name) === String(value)) unchanged++;
  return original.call(this, name, value);
};
function count(action) {
  writes = {}; unchanged = 0;
  action();
  return { attributes: { ...writes }, total: Object.values(writes).reduce((sum, value) => sum + value, 0), unchanged };
}
const movingFrame = count(() => renderer.frame(1 + 1 / 30));
const repeatedFrame = count(() => renderer.frame(1 + 1 / 30));
for (const object of scene.objects) object.visible = false;
renderer.frame(2);
const hiddenFrame = count(() => renderer.frame(2 + 1 / 30));
for (const object of scene.objects) object.visible = true;
const sequence = new DocumentaryRenderer(svgHost());
sequence.frame(sequenceFrame(project, 11));
const dissolveFrame = count(() => sequence.frame(sequenceFrame(project, 11 + 1 / 30)));
prototype.setAttribute = original;

function sample(action, iterations) {
  for (let i = 0; i < 100; i++) action(i);
  const times = [];
  for (let pass = 0; pass < 5; pass++) {
    const started = performance.now();
    for (let i = 0; i < iterations; i++) action(i);
    times.push((performance.now() - started) / iterations);
  }
  times.sort((a, b) => a - b);
  return Number(times[2].toFixed(4));
}
console.log(JSON.stringify({
  createdAt: new Date().toISOString(), runtime: process.version,
  scope: 'Node on Android; actual engine and renderer with an SVG DOM double. Not browser timing or FPS.',
  sample: 'Underwater scene, fish, two independent diver rigs, tracking camera and an incoming dissolve shot',
  writes: { movingFrame, repeatedFrame, hiddenFrame, dissolveFrame },
  medianCpuMs: {
    evaluateAllOwners: sample((i) => { for (const owner of [scene.camera, ...scene.objects]) evaluate(owner, i / 60 % 12); }, 1000),
    retainedFrameWithDomDouble: sample((i) => renderer.frame(i / 60 % 12), 300),
  },
}, null, 2));
