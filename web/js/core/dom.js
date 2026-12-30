/* Small DOM helpers so modules never need a template engine. */

const SVG_NS = 'http://www.w3.org/2000/svg';

function applyAttrs(node, attrs) {
  if (!attrs) return;
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class' || key === 'className') {
      node.setAttribute('class', String(value));
    } else if (key === 'text') {
      node.textContent = String(value);
    } else if (key === 'style' && typeof value === 'object') {
      for (const [prop, val] of Object.entries(value)) {
        if (prop.startsWith('--')) node.style.setProperty(prop, String(val));
        else node.style[prop] = val;
      }
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [prop, val] of Object.entries(value)) node.dataset[prop] = String(val);
    } else if (key === 'on' && typeof value === 'object') {
      for (const [evt, fn] of Object.entries(value)) {
        if (typeof fn === 'function') node.addEventListener(evt, fn);
      }
    } else if (key === 'value' && 'value' in node) {
      node.value = value;
    } else if (typeof value === 'boolean') {
      if (value) node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }
}

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  applyAttrs(node, attrs);
  appendChildren(node, children);
  return node;
}

export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  applyAttrs(node, attrs);
  appendChildren(node, children);
  return node;
}

export function frag(...children) {
  const node = document.createDocumentFragment();
  appendChildren(node, children);
  return node;
}

export function qs(sel, root = document) {
  return root.querySelector(sel);
}

export function qsa(sel, root = document) {
  return Array.from(root.querySelectorAll(sel));
}

export function clear(node) {
  if (node) node.replaceChildren();
  return node;
}

export function on(node, type, fn, opts) {
  node.addEventListener(type, fn, opts);
  return () => node.removeEventListener(type, fn, opts);
}
