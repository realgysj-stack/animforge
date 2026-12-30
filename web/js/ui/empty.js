/* Placeholder block for panels with nothing to show yet. Icon and action only accept
   live nodes: markup strings are refused so nothing can be injected as HTML. */

import { clear, el } from '../core/dom.js';

function asNode(value) {
  return value instanceof Node ? value : null;
}

export function mount(root, opts = {}) {
  if (!root) throw new Error('empty.mount needs an element');
  const options = opts || {};

  const message = el('p', { class: 'af-empty__msg' });
  const body = el('div', { class: 'af-empty' }, message);

  const iconNode = asNode(options.icon);
  if (iconNode) body.prepend(el('div', { class: 'af-empty__icon' }, iconNode));

  if (options.title != null && options.title !== '') {
    body.insertBefore(el('h3', { class: 'af-empty__title', text: String(options.title) }), message);
  }

  const actionNode = asNode(options.action);
  if (actionNode) body.append(el('div', { class: 'af-empty__action' }, actionNode));

  message.textContent = options.message == null ? '' : String(options.message);

  clear(root);
  root.append(body);

  return {
    unmount() {
      body.remove();
    },
    setMessage(next) {
      message.textContent = next == null ? '' : String(next);
    },
  };
}
