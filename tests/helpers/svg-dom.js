// A deliberately small SVG DOM boundary double for retained-renderer tests.
// It checks node/attribute updates, never browser painting, CSS or performance.
class Node {
  constructor(tag = 'div', attributes = {}) {
    this.tag = tag; this.attributes = { ...attributes }; this.children = []; this.style = {};
    this.dataset = Object.fromEntries(Object.entries(attributes).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase()), value]));
    this.ownerDocument = { createElement: (name) => new Node(name) };
  }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  append(child) {
    if (child.parent) child.parent.children = child.parent.children.filter((item) => item !== child);
    this.children.push(child); child.parent = this;
  }
  querySelectorAll(selector) {
    const match = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    const matches = (node) => match ? Object.hasOwn(node.attributes, match[1]) && (match[2] === undefined || node.attributes[match[1]] === match[2]) : node.tag === selector;
    return this.children.flatMap((child) => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  set innerHTML(markup) {
    this.children = [];
    const stack = [this];
    for (const [, close, tag, raw, selfClosing] of markup.matchAll(/<(\/)?([\w:-]+)([^>]*?)(\/?)>/g)) {
      if (close) { stack.pop(); continue; }
      const attributes = Object.fromEntries([...raw.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key, value ?? '']));
      const node = new Node(tag, attributes); stack.at(-1).append(node);
      if (!selfClosing) stack.push(node);
    }
  }
}
export const svgHost = () => new Node();
