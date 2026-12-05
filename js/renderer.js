import { WIDTH, HEIGHT, evaluate, evaluateCamera, cameraAtDepth, clamp, RIGS } from './engine.js';
import { jointTransform } from './rigs.js';

export const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const n = (value) => Number(value.toFixed(4));
const transform = (pose) => `translate(${n(pose.x)} ${n(pose.y)}) rotate(${n(pose.rotation)}) scale(${n(pose.scale)})`;
export const cameraTransform = (camera) => `translate(${WIDTH / 2} ${HEIGHT / 2}) scale(${n(camera.zoom)}) rotate(${n(-camera.rotation)}) translate(${n(-camera.x)} ${n(-camera.y)})`;
// Ordinary-depth layers already inherit the world camera; its inverse followed
// by the same camera is an identity and need not change on every playback tick.
const depthTransform = (camera, depth) => depth === 1 ? 'translate(0 0)' : `translate(${n(camera.x)} ${n(camera.y)}) rotate(${n(camera.rotation)}) scale(${n(1 / camera.zoom)}) translate(-640 -360) ${cameraTransform(cameraAtDepth(camera, depth))}`;
const atmosphere = (pose) => pose.opacity * (1 - clamp(1 - pose.depth, 0, 1) * 0.3);

const attributeValues = new WeakMap();
function attribute(node, name, value) {
  let values = attributeValues.get(node);
  if (!values) { values = {}; attributeValues.set(node, values); }
  value = String(value);
  if (!Object.hasOwn(values, name)) values[name] = node.getAttribute(name);
  if (values[name] === value) return;
  node.setAttribute(name, value);
  values[name] = value;
}

function definitions(scene) {
  return `<defs>
    <linearGradient id="ocean-depth-${scene.id}" x1="0" y1="0" x2="0.35" y2="1"><stop stop-color="#12576a"/><stop offset="0.5" stop-color="#0a3549"/><stop offset="1" stop-color="#051d2e"/></linearGradient>
    <radialGradient id="surface-light-${scene.id}" cx="0.45" cy="0" r="0.95"><stop stop-color="#9cd9c7" stop-opacity=".2"/><stop offset="1" stop-color="#9cd9c7" stop-opacity="0"/></radialGradient>
    <linearGradient id="sun-ray-${scene.id}" x1="0" y1="0" x2="0.25" y2="1"><stop stop-color="#caeada" stop-opacity=".13"/><stop offset="1" stop-color="#caeada" stop-opacity="0"/></linearGradient>
    ${scene.objects.filter((object) => object.type === 'fish').map((object) => `<linearGradient id="fish-${scene.id}-${object.id}" x1="0" y1="0" x2="0.2" y2="1"><stop stop-color="${object.color}"/><stop offset=".48" stop-color="${object.color}"/><stop offset="1" stop-color="#395d62"/></linearGradient>`).join('')}
  </defs>`;
}

function background(object, time, sceneId) {
  return `<rect x="-1280" y="-720" width="3840" height="2160" fill="${object.color}"/>
    <rect x="-640" y="-360" width="2560" height="1440" fill="url(#ocean-depth-${sceneId})" opacity=".8"/>
    <rect x="-640" y="-360" width="2560" height="1440" fill="url(#surface-light-${sceneId})"/>
    <g data-rays transform="${rayTransform(time)}"><path d="M 235 -160 L 490 -160 L 990 750 L 650 750 Z" fill="url(#sun-ray-${sceneId})"/><path d="M 650 -160 L 750 -160 L 1250 750 L 1030 750 Z" fill="url(#sun-ray-${sceneId})"/><path d="M -50 -160 L 35 -160 L 410 750 L 290 750 Z" fill="url(#sun-ray-${sceneId})"/></g>
    <g fill="#a2ddcf">${moteGroups(42, time, true)}</g>
    <path d="M -800 696 Q -250 590 100 648 T 790 646 T 1800 660 L 1800 1500 L -800 1500 Z" fill="#092b38"/>
    <path d="M -600 744 Q 60 642 490 698 T 1550 692 L 1800 1500 L -600 1500 Z" fill="#102f3a"/>
    <g fill="#4d8c93" opacity=".16"><path d="M 930 209 q 18 -13 40 0 q -22 14 -40 0 l -12 -10 v 20 Z"/><path d="M 1020 232 q 12 -9 28 0 q -15 10 -28 0 l -9 -7 v 14 Z"/><path d="M 976 255 q 12 -9 28 0 q -15 10 -28 0 l -9 -7 v 14 Z"/></g>`;
}
function fish(object, pose, sceneId) {
  const scales = Array.from({ length: 15 }, (_, index) => {
    const row = Math.floor(index / 5);
    const column = index % 5;
    return `<path d="M ${-57 + column * 23 + row * 6} ${-20 + row * 19} q 12 11 0 22" fill="none" stroke="#fff0c4" stroke-width="1" opacity=".12"/>`;
  }).join('');
  return `<g data-part="tail" transform="translate(-102 0) rotate(${n(pose.tail)})"><path d="M 9 0 C -12 -16 -37 -46 -64 -58 Q -52 -12 -53 0 Q -52 14 -64 58 C -34 44 -11 16 9 0 Z" fill="${object.color}" stroke="#82a99c" stroke-opacity=".3" stroke-width="1.5"/><g fill="none" stroke="#183c49" stroke-opacity=".36"><path d="M 0 0 L -55 -43 M 0 0 L -50 -23 M 0 0 L -50 0 M 0 0 L -50 23 M 0 0 L -55 43"/></g></g>
    <g data-part="dorsal" transform="translate(-18 -35) rotate(${n(pose.dorsal)})"><path d="M -64 5 Q -41 -60 -10 -67 Q 33 -46 65 9 Z" fill="${object.color}" opacity=".72"/><path d="M -45 -3 L -23 -45 M -23 0 L -6 -49 M -1 0 L 9 -34 M 20 0 L 28 -20" fill="none" stroke="#255561" stroke-opacity=".5"/></g>
    <path d="M -48 32 Q -21 77 17 70 L 57 29 Z" fill="${object.color}" opacity=".7"/>
    <path d="M -110 0 C -71 -56 -12 -66 43 -46 C 79 -34 114 -16 123 -2 Q 114 8 103 11 C 73 49 23 62 -29 47 C -67 37 -88 18 -110 0 Z" fill="url(#fish-${sceneId}-${object.id})" stroke="#bad2ad" stroke-opacity=".25" stroke-width="1.5"/>
    <path d="M -91 -4 Q 13 -48 102 -10" fill="none" stroke="#fff0d0" stroke-opacity=".23" stroke-width="2"/>
    <path d="M -66 19 Q 13 40 67 15" fill="none" stroke="#304f58" stroke-opacity=".25" stroke-width="6"/>
    ${scales}
    <g data-part="fin" transform="translate(10 17) rotate(${n(pose.fin)})"><path d="M 1 0 Q -15 12 -35 51 Q 13 41 25 7 Z" fill="#d0b779" stroke="#e7d09c" stroke-opacity=".25"/><path d="M 5 5 L -20 36 M 12 8 L -6 33" stroke="#516f68" stroke-opacity=".5" fill="none"/></g>
    <g data-part="head" transform="${jointTransform('fish', 'head', pose.head)}"><path d="M -5 -38 Q 43 -30 68 -2 Q 60 9 48 11 Q 22 39 -5 39 Q -21 0 -5 -38" fill="url(#fish-${sceneId}-${object.id})"/><path d="M 3 -33 Q -17 0 4 32" fill="none" stroke="#33575b" stroke-width="2.3" opacity=".7"/>
    <circle cx="33" cy="-15" r="10.8" fill="#d8c790"/><circle cx="34" cy="-15" r="7.6" fill="#0c2731"/><circle cx="36" cy="-17.5" r="2.5" fill="#f2f6e5"/>
    <path d="M 52 7 Q 61 6 65 2" stroke="#294b52" stroke-width="2" fill="none"/>
    <path d="M 28 21 Q 38 23 45 15" fill="none" stroke="#fff0d0" stroke-opacity=".18"/></g>`;
}
function diver(object, pose) {
  const part = (name, content) => `<g data-part="${name}" transform="${jointTransform('diver', name, pose[name])}">${content}</g>`;
  const limb = (side, far) => `<g opacity="${far ? 0.65 : 1}">${part(`leg${side}`, `<path d="M 0 0 L 0 58" stroke="#244756" stroke-width="22"/>${part(`knee${side}`, '<path d="M 0 0 L 0 53" stroke="#244756" stroke-width="17"/><path d="M -10 48 L 12 48 L 30 83 L -22 83 Z" fill="#d8b463"/>')}`)}${part(`arm${side}`, `<path d="M 0 0 L 0 48" stroke="${object.color}" stroke-width="18"/>${part(`forearm${side}`, '<path d="M 0 0 L 0 44" stroke="#244756" stroke-width="15"/><circle cy="47" r="9" fill="#b5a28c"/>')}`)}</g>`;
  return `<g stroke-linecap="round" stroke-linejoin="round">${limb('Left', true)}<rect x="-41" y="-46" width="29" height="88" rx="12" fill="#a0b7b7"/><path d="M -26 -50 Q 0 -63 26 -50 L 27 50 Q 0 66 -27 50 Z" fill="${object.color}" stroke="#244756" stroke-width="5"/><path d="M -23 15 H 23" stroke="#183d4d" stroke-width="10"/>${limb('Right', false)}${part('head', '<path d="M -12 0 V -12 H 12 V 0" fill="#b5a28c"/><ellipse cy="-25" rx="24" ry="29" fill="#244756"/><rect x="-22" y="-38" width="44" height="24" rx="9" fill="#7dc3ca" stroke="#b4d6cb" stroke-width="4"/><path d="M 12 -6 Q 47 -7 37 48" fill="none" stroke="#172e3a" stroke-width="7"/>')}</g>`;
}
function kelp(object, pose, time) {
  return [-1, 0, 1].map((branch, index) => {
    const angle = pose.bend + Math.sin(time * 0.9 + index * 1.6) * 5 + branch * 13;
    return `<g data-frond="${index}" transform="translate(${branch * 24} 0) rotate(${n(angle)})" opacity="${0.65 + index * 0.12}">
      <path d="M 0 4 Q -18 -88 7 -174 T 6 -298" fill="none" stroke="${object.color}" stroke-width="5"/>
      <path d="M -1 -43 Q -67 -62 -45 -109 Q -8 -95 -1 -43 M 1 -89 Q 68 -109 45 -152 Q 9 -137 1 -89 M 5 -145 Q -55 -167 -29 -213 Q 2 -193 5 -145 M 2 -198 Q 58 -224 32 -260 Q 5 -244 2 -198 M 5 -247 Q -25 -274 7 -315 Q 28 -279 5 -247" fill="${object.color}"/>
      <path d="M 0 -45 L -35 -94 M 1 -90 L 37 -136 M 4 -146 L -23 -195 M 3 -199 L 27 -246" fill="none" stroke="#93b599" stroke-opacity=".15" stroke-width="1.5"/>
    </g>`;
  }).join('');
}
function rock(object) {
  return `<path d="M -165 15 L -155 -35 L -115 -63 L -92 -120 L -45 -148 L 1 -132 L 38 -83 L 86 -93 L 131 -57 L 173 17 Z" fill="${object.color}"/><path d="M -155 -35 L -92 -54 L -45 -148 L -55 -50 L 1 -132 L 38 -83 L 7 -28 L 86 -93 L 79 -27 L 131 -57 L 173 17 L -165 15 Z" fill="#0e2b38" opacity=".36"/><path d="M -146 -33 L -94 -55 M -87 -113 L -48 -139 L -13 -126 M 87 -85 L 124 -55" stroke="#8ab1a0" opacity=".14" fill="none" stroke-width="3"/>
    <g stroke="${object.color}" stroke-width="5" stroke-linecap="round" fill="none"><path d="M 105 -47 Q 98 -108 119 -142 M 107 -84 L 78 -115 M 109 -107 L 140 -131 M -109 -48 Q -123 -96 -145 -105 M -124 -84 L -113 -112"/></g>`;
}
export function bubblePosition(index, time) {
  const speed = 26 + index % 6 * 5;
  return { x: (index * 71 % 490) - 245 + Math.sin(time * 0.8 + index * 2) * 12, y: 410 - ((time * speed + index * 93) % 900) };
}
export function particlePosition(index, time) {
  return { x: ((index * 167 + 37 + time * (3 + index % 4)) % 1480 + 1480) % 1480 - 100, y: ((index * 113 + 70 - time * (2 + index % 3)) % 920 + 920) % 920 - 100 };
}
// All 90 motes keep their original paths, sizes and opacity. The 12 existing
// velocity pairs share translations; individual coordinates change only at a
// wrap boundary, instead of dirtying circle geometry twice per display frame.
const moteOrigins = Array.from({ length: 48 }, (_, index) => particlePosition(index, 0));
const particleDrift = (index, time) => ({ x: time * (3 + index % 4) % 1480, y: -(time * (2 + index % 3) % 920) });
const driftTransform = (point) => `translate(${n(point.x)} ${n(point.y)})`;
function wrappedOrigin(index, drift) {
  const origin = moteOrigins[index];
  return { x: origin.x - Math.floor((origin.x + 100 + drift.x) / 1480) * 1480,
    y: origin.y - Math.floor((origin.y + 100 + drift.y) / 920) * 920 };
}
function moteGroups(count, time, integrated = false) {
  return Array.from({ length: 12 }, (_, velocity) => {
    const drift = particleDrift(velocity, time), circles = [];
    for (let index = velocity; index < count; index += 12) {
      const point = wrappedOrigin(index, drift);
      const radius = integrated ? (index % 3 === 0 ? 1.6 : 0.8) : 1 + index % 3 * 0.6;
      const opacity = integrated ? 0.1 + index % 4 * 0.035 : 0.15 + index % 4 * 0.09;
      circles.push(`<circle data-mote="${index}" cx="${point.x}" cy="${point.y}" r="${radius}" opacity="${opacity}"/>`);
    }
    return `<g data-drift="${velocity}" transform="${driftTransform(drift)}">${circles.join('')}</g>`;
  }).join('');
}
export const rayTransform = (time) => `translate(${n(Math.sin(time * 0.18) * 24)} 0) rotate(${n(Math.sin(time * 0.13) * 3)} 640 -100)`;
function particles(object, time) {
  return `<g fill="${object.color}">${moteGroups(48, time)}</g>`;
}
function rays(object, time) {
  return `<g data-rays transform="${rayTransform(time)}" fill="${object.color}" opacity=".15"><path d="M 180 -180 L 250 -180 L 760 900 L 490 900 Z"/><path d="M 590 -180 L 630 -180 L 1150 900 L 960 900 Z"/></g>`;
}
const waterTransform = (index, time) => `translate(${n(Math.sin(time * 0.4 + index) * 35)} ${n(Math.cos(time * 0.3 + index) * 12)})`;
function water(object, time) {
  return `<g fill="none" stroke="${object.color}" stroke-width="3" opacity=".12">${Array.from({ length: 7 }, (_, index) => `<path data-water="${index}" transform="${waterTransform(index, time)}" d="M -200 ${100 + index * 100} Q 80 ${40 + index * 100} 320 ${100 + index * 100} T 900 ${100 + index * 100} T 1500 ${100 + index * 100}"/>`).join('')}</g>`;
}
function bubbles(object, time) {
  return Array.from({ length: 22 }, (_, index) => {
    const point = bubblePosition(index, time);
    return `<circle data-bubble="${index}" cx="${n(point.x)}" cy="${n(point.y)}" r="${2 + index % 5 * 1.4}" fill="${object.color}" fill-opacity=".045" stroke="${object.color}" stroke-opacity="${0.2 + index % 3 * 0.12}" stroke-width="1"/>`;
  }).join('');
}
function label(object, pose) {
  const lines = object.text.split('\n');
  return `<text data-caption font-family="Georgia, 'Times New Roman', serif" font-size="${n(pose.fontSize)}" fill="${object.color}" letter-spacing="${pose.fontSize <= 18 ? 2 : -0.5}">${lines.map((line, index) => `<tspan x="0" dy="${index ? '1.25em' : '0'}">${escapeHTML(line)}</tspan>`).join('')}</text>`;
}
function layerMarkup(object, time, scene, camera) {
  const pose = evaluate(object, time);
  const effectTime = (time + scene.environmentOffset) * (pose.speed ?? 1);
  const content = { background: () => background(object, effectTime, scene.id), fish: () => fish(object, pose, scene.id), diver: () => diver(object, pose), kelp: () => kelp(object, pose, effectTime), rock: () => rock(object), bubbles: () => bubbles(object, effectTime), particles: () => particles(object, effectTime), rays: () => rays(object, effectTime), water: () => water(object, effectTime), text: () => label(object, pose) }[object.type]();
  return `<g data-depth-id="${object.id}" transform="${depthTransform(camera, pose.depth)}"><g data-layer-id="${object.id}" transform="${transform(pose)}" opacity="${n(atmosphere(pose))}" display="${object.visible ? 'inline' : 'none'}"${object.locked ? ' data-locked="true"' : ''}>${content}</g></g>`;
}
export function renderSVG(scene, time = 0, editor = false) {
  const camera = evaluateCamera(scene, time);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Animated scene preview">
    ${definitions(scene)}<rect width="1280" height="720" fill="#071b28"/>
    <g data-world transform="${cameraTransform(camera)}">${scene.objects.map((object) => layerMarkup(object, time, scene, camera)).join('')}${editor ? '<g data-selection pointer-events="none" display="none"><rect fill="none" stroke="#9be6d5" stroke-width="1.5" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/></g>' : ''}</g>
    ${editor ? '<g data-guides pointer-events="none" display="none" fill="none" stroke="#d5ebe1" stroke-opacity=".3" stroke-width="1"><rect x="64" y="36" width="1152" height="648"/><path d="M 627 360 H 653 M 640 347 V 373"/></g>' : ''}
  </svg>`;
}

function bounds(object, pose) {
  if (RIGS[object.type]) return RIGS[object.type].bounds;
  if (object.type === 'kelp') return [-120, -330, 240, 340];
  if (object.type === 'rock') return [-175, -155, 355, 180];
  if (object.type === 'background') return [0, 0, WIDTH, HEIGHT];
  if (object.type === 'bubbles') return [-260, -480, 520, 900];
  if (['particles', 'rays', 'water'].includes(object.type)) return [0, 0, WIDTH, HEIGHT];
  const lines = object.text.split('\n');
  return [-5, -pose.fontSize, Math.max(40, ...lines.map((line) => line.length * pose.fontSize * 0.6)) + 10, pose.fontSize * 1.25 * lines.length];
}
export class SceneRenderer {
  constructor(host) { this.host = host; this.scene = null; }
  mount(scene) {
    this.scene = scene;
    this.cameraPose = {};
    this.host.innerHTML = renderSVG(scene, 0, true);
    this.svg = this.host.querySelector('svg');
    this.world = this.svg.querySelector('[data-world]');
    this.selection = this.svg.querySelector('[data-selection]');
    this.selectionRect = this.selection.querySelector('rect');
    this.guides = this.svg.querySelector('[data-guides]');
    this.nodes = new Map(scene.objects.map((object) => {
      const group = this.svg.querySelector(`[data-layer-id="${object.id}"]`);
      return [object.id, { group, pose: {}, depth: this.svg.querySelector(`[data-depth-id="${object.id}"]`), joints: [...group.querySelectorAll('[data-part]')].map((node) => ({ node, property: node.dataset.part, value: NaN })), drifts: [...group.querySelectorAll('[data-drift]')].map((node) => ({ node, velocity: Number(node.dataset.drift), motes: [...node.querySelectorAll('[data-mote]')].map((mote) => ({ node: mote, index: Number(mote.dataset.mote) })) })), water: [...group.querySelectorAll('[data-water]')], fronds: [...group.querySelectorAll('[data-frond]')], bubbles: [...group.querySelectorAll('[data-bubble]')], rays: group.querySelector('[data-rays]'), caption: group.querySelector('[data-caption]') }];
    }));
  }
  frame(time, selectedId = null, guides = false) {
    if (!this.scene) return;
    const camera = evaluateCamera(this.scene, time, this.cameraPose);
    const depths = new Map();
    const atDepth = (depth) => {
      if (!depths.has(depth)) depths.set(depth, depthTransform(camera, depth));
      return depths.get(depth);
    };
    attribute(this.world, 'transform', cameraTransform(camera));
    attribute(this.guides, 'display', guides ? 'inline' : 'none');
    for (const object of this.scene.objects) {
      const nodes = this.nodes.get(object.id);
      attribute(nodes.group, 'display', object.visible ? 'inline' : 'none');
      if (!object.visible) continue;
      const pose = evaluate(object, time, nodes.pose);
      const effectTime = (time + this.scene.environmentOffset) * (pose.speed ?? 1);
      attribute(nodes.depth, 'transform', atDepth(pose.depth));
      attribute(nodes.group, 'transform', transform(pose));
      attribute(nodes.group, 'opacity', n(atmosphere(pose)));
      for (const part of nodes.joints) {
        if (part.value === pose[part.property]) continue;
        part.value = pose[part.property];
        attribute(part.node, 'transform', jointTransform(object.type, part.property, part.value));
      }
      if (nodes.effectTime !== effectTime || nodes.bend !== pose.bend) {
        nodes.fronds.forEach((frond, index) => attribute(frond, 'transform', `translate(${(index - 1) * 24} 0) rotate(${n(pose.bend + Math.sin(effectTime * 0.9 + index * 1.6) * 5 + (index - 1) * 13)})`));
        nodes.bubbles.forEach((bubble, index) => {
          const point = bubblePosition(index, effectTime);
          attribute(bubble, 'cx', n(point.x)); attribute(bubble, 'cy', n(point.y));
        });
        for (const group of nodes.drifts) {
          const drift = particleDrift(group.velocity, effectTime);
          attribute(group.node, 'transform', driftTransform(drift));
          for (const mote of group.motes) {
            const origin = wrappedOrigin(mote.index, drift);
            attribute(mote.node, 'cx', origin.x); attribute(mote.node, 'cy', origin.y);
          }
        }
        nodes.water.forEach((node, index) => attribute(node, 'transform', waterTransform(index, effectTime)));
        if (nodes.rays) attribute(nodes.rays, 'transform', rayTransform(effectTime));
        nodes.effectTime = effectTime;
        nodes.bend = pose.bend;
      }
      if (nodes.caption) {
        attribute(nodes.caption, 'font-size', n(pose.fontSize));
        attribute(nodes.caption, 'letter-spacing', pose.fontSize <= 18 ? 2 : -0.5);
      }
    }
    const selected = this.scene.objects.find((object) => object.id === selectedId && object.visible);
    attribute(this.selection, 'display', selected ? 'inline' : 'none');
    if (selected) {
      const pose = this.nodes.get(selected.id).pose;
      attribute(this.selection, 'transform', `${atDepth(pose.depth)} ${transform(pose)}`);
      const box = bounds(selected, pose);
      ['x', 'y', 'width', 'height'].forEach((name, index) => attribute(this.selectionRect, name, box[index]));
    }
  }
}

// Two retained SVG trees are enough for a dissolve; no per-frame innerHTML work.
export class DocumentaryRenderer {
  constructor(host, Renderer = SceneRenderer) {
    this.host = host;
    this.layers = ['outgoing', 'incoming'].map((name) => {
      const element = host.ownerDocument.createElement('div');
      element.className = `sequence-shot ${name}`;
      host.append(element);
      return { element, renderer: new Renderer(element), scene: null };
    });
  }
  frame(frame) {
    if (this.layers[0].scene !== frame.scene && this.layers[1].scene === frame.scene) {
      this.layers.reverse();
      // Promote the retained incoming tree, keeping the next shot above it.
      this.host.append(this.layers[1].element);
      this.layers[0].element.className = 'sequence-shot outgoing';
      this.layers[1].element.className = 'sequence-shot incoming';
    }
    for (const [index, scene] of [frame.scene, frame.next].entries()) {
      const layer = this.layers[index];
      const display = scene ? 'block' : 'none';
      if (layer.element.style.display !== display) layer.element.style.display = display;
      if (!scene) continue;
      if (layer.scene !== scene) { layer.renderer.mount(scene); layer.scene = scene; }
      const opacity = frame.transition === 'fade' ? String(index ? Math.max(0, frame.mix * 2 - 1) : Math.max(0, 1 - frame.mix * 2)) : String(index ? frame.mix : 1);
      if (opacity !== '0') layer.renderer.frame(index ? frame.nextTime : frame.time);
      if (layer.element.style.opacity !== opacity) layer.element.style.opacity = opacity;
    }
  }
}
