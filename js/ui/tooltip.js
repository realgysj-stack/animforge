/* One shared tooltip node keeps overlay cost flat and prevents node leaks. */

import { el, on } from '../core/dom.js';

const SHOW_DELAY = 150;
const GAP = 8;
const EDGE = 4;

const targets = new Map();
let tip = null;
let active = null;
let timer = 0;
let globalOff = null;

function ensureTip() {
  if (tip) return tip;
  tip = el('div', { class: 'af-tooltip', role: 'tooltip' });
  // Contract fixes the behaviour, so positioning and hit-through are inline.
  tip.style.position = 'fixed';
  tip.style.pointerEvents = 'none';
  tip.style.display = 'none';
  document.body.appendChild(tip);
  return tip;
}

function place(target, node) {
  const rect = target.getBoundingClientRect();
  node.style.left = '0px';
  node.style.top = '0px';
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let top = rect.top - height - GAP;
  if (top < EDGE) top = rect.bottom + GAP;
  top = Math.min(Math.max(top, EDGE), Math.max(EDGE, vh - height - EDGE));

  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.min(Math.max(left, EDGE), Math.max(EDGE, vw - width - EDGE));

  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(top)}px`;
}

function show(target) {
  timer = 0;
  const entry = targets.get(target);
  if (!entry) return;
  const node = ensureTip();
  node.textContent = entry.text;
  node.style.display = 'block';
  active = target;
  place(target, node);
  setGlobals(true);
}

function hide() {
  if (timer) {
    clearTimeout(timer);
    timer = 0;
  }
  active = null;
  if (tip) {
    tip.style.display = 'none';
    tip.textContent = '';
  }
  setGlobals(false);
}

function queueShow(target) {
  if (active === target) return;
  if (timer) clearTimeout(timer);
  // The delay is short enough to feel immediate but skips fly-by hovers.
  timer = setTimeout(() => show(target), SHOW_DELAY);
}

function onKeyDown(event) {
  if (event.key === 'Escape') hide();
}

function setGlobals(want) {
  if (want && !globalOff) {
    globalOff = [
      on(document, 'keydown', onKeyDown, true),
      on(window, 'scroll', () => hide(), true),
      on(window, 'resize', () => hide(), true),
    ];
  } else if (!want && globalOff) {
    for (const off of globalOff) off();
    globalOff = null;
  }
}

export function attach(target, text) {
  if (!target) return;
  detach(target);
  if (text == null || text === '') return;
  const entry = { text: String(text), off: [] };
  entry.off.push(on(target, 'mouseenter', () => queueShow(target)));
  entry.off.push(on(target, 'mouseleave', () => hide()));
  entry.off.push(on(target, 'focus', () => queueShow(target)));
  entry.off.push(on(target, 'blur', () => hide()));
  targets.set(target, entry);
}

export function detach(target) {
  const entry = targets.get(target);
  if (!entry) return;
  for (const off of entry.off) off();
  targets.delete(target);
  if (active === target) hide();
  if (targets.size === 0) {
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    if (tip) {
      tip.remove();
      tip = null;
    }
    setGlobals(false);
  }
}
