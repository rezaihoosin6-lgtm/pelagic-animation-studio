// Small DOM/event boundary doubles, not a rendering engine or a browser substitute.
import { readFileSync } from 'node:fs';

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.listeners = new Map();
    this.dataset = {};
    this.attributes = new Map();
    this.style = {};
    this.children = [];
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.clientWidth = 1000;
    this.clientHeight = 600;
    this.captures = new Set();
    const names = new Set();
    this.classList = {
      contains: (name) => names.has(name),
      toggle: (name, force = !names.has(name)) => { if (force) names.add(name); else names.delete(name); return force; },
    };
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  async emit(type, values = {}) {
    const event = { target: this, button: 0, isPrimary: true, pointerId: 1, clientX: 0, clientY: 0, preventDefault() {}, ...values };
    await Promise.all([...(this.listeners.get(type) || [])].map((handler) => handler(event)));
    return event;
  }
  append(child) {
    if (child.parent) child.parent.children = child.parent.children.filter((item) => item !== child);
    this.children.push(child); child.parent = this;
  }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  click() { this.clicked = true; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name); }
  querySelectorAll() { return []; }
  closest(selector) { return this.matches?.has(selector) ? this : null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); }
}

export function target(dataset, selector, value = '') {
  const item = new Element(); item.dataset = dataset; item.value = value;
  item.matches = new Set([selector]);
  return item;
}

export function fakeBrowser() {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => [match[1], new Element()]));
  elements.get('preview-zoom').value = '100';
  elements.get('timeline-zoom').value = '100';
  elements.get('add-layer-type').value = 'fish';
  const panel = new Element(); panel.matches = new Set(['.layers-panel']);
  elements.get('toggle-layer-panel').closest = (selector) => panel.closest(selector);
  const rate = new Element();
  const doc = new Element();
  for (const element of elements.values()) element.ownerDocument = doc;
  const created = [];
  doc.body = new Element('body');
  doc.getElementById = (id) => elements.get(id);
  doc.querySelector = (selector) => selector === '.frame-rate' ? rate : null;
  doc.createElement = (tag) => { const element = new Element(tag); element.ownerDocument = doc; created.push(element); return element; };
  const win = new Element();
  let now = 0; let nextId = 0;
  const frames = new Map(); const timers = new Map(); const blobs = new Map(); const revoked = [];
  win.performance = { now: () => now };
  win.requestAnimationFrame = (callback) => { const id = ++nextId; frames.set(id, callback); return id; };
  win.cancelAnimationFrame = (id) => frames.delete(id);
  win.setTimeout = (callback) => { const id = ++nextId; timers.set(id, callback); return id; };
  win.clearTimeout = (id) => timers.delete(id);
  win.Blob = Blob;
  win.URL = {
    createObjectURL(blob) { const url = `blob:studio-test/${++nextId}`; blobs.set(url, blob); return url; },
    revokeObjectURL(url) { revoked.push(url); },
  };
  win.confirm = () => win.approveReplacement;
  win.approveReplacement = true;
  let rendering;
  class Renderer {
    constructor() { rendering = this; this.svg = new Element('svg'); this.frames = []; }
    mount(scene) { this.scene = scene; }
    frame(time, selectedId, guides) { this.frames.push({ time, selectedId, guides }); }
  }
  return {
    doc, win, Renderer, elements, created, blobs, revoked, frames, timers,
    get rendering() { return rendering; },
    frame(timestamp) {
      now = timestamp;
      const pending = [...frames.values()]; frames.clear();
      for (const callback of pending) callback(timestamp);
    },
  };
}
