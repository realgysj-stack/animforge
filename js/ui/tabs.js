/* Tab strip: roving tabindex, automatic activation on arrow keys. */

import { el as h, clear, on } from '../core/dom.js';

const SPACE_KEYS = new Set([' ', 'Spacebar']);

function normalizeTabs(tabs) {
  if (!Array.isArray(tabs)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of tabs) {
    if (!raw || raw.id == null) continue;
    const id = String(raw.id);
    // Duplicate ids would make the roving tabindex ambiguous, so first wins.
    if (seen.has(id)) continue;
    seen.add(id);
    const badge = raw.badge == null || raw.badge === '' || raw.badge === false ? null : raw.badge;
    out.push({ id, label: raw.label == null ? id : String(raw.label), badge });
  }
  return out;
}

export function mount(el, opts = {}) {
  if (!el) throw new Error('tabs.mount requires a container element');

  let tabs = normalizeTabs(opts.tabs);
  let onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
  let value = opts.value == null ? null : String(opts.value);
  if (!tabs.some((tab) => tab.id === value)) value = tabs.length ? tabs[0].id : null;

  const root = h('div', { class: 'af-tabs', role: 'tablist' });
  el.appendChild(root);

  let buttons = [];
  let offs = [];
  let destroyed = false;

  function focusActive() {
    const active = root.querySelector('.af-tab--active');
    if (active) active.focus();
  }

  function render() {
    clear(root);
    buttons = tabs.map((tab) => {
      const active = tab.id === value;
      const button = h('button', {
        class: active ? 'af-tab af-tab--active' : 'af-tab',
        type: 'button',
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        tabindex: active ? '0' : '-1',
        dataset: { tabId: tab.id },
      });
      button.appendChild(document.createTextNode(tab.label));
      if (tab.badge != null) {
        button.appendChild(h('span', { class: 'af-badge' }, String(tab.badge)));
      }
      return button;
    });
    for (const button of buttons) root.appendChild(button);
    if (!buttons.length) root.appendChild(h('span', { class: 'af-hint' }, 'No tabs'));
  }

  // Selecting rebuilds the strip, so focus has to be restored by hand; without it
  // the browser drops focus to <body> when the old buttons are replaced.
  function select(id, user, shouldFocus) {
    if (destroyed) return;
    if (!tabs.some((tab) => tab.id === id)) return;
    const hadFocus = root.contains(document.activeElement);
    const changed = id !== value;
    value = id;
    render();
    if (shouldFocus || hadFocus) focusActive();
    // onChange is user intent only: programmatic setValue stays silent, and a
    // click on the already-active tab is not a change.
    if (user && changed && onChange) onChange(id);
  }

  function tabFromEvent(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return null;
    const button = target.closest('.af-tab');
    if (!button || !root.contains(button)) return null;
    return button;
  }

  function handleClick(event) {
    const button = tabFromEvent(event);
    if (!button) return;
    select(button.dataset.tabId, true, true);
  }

  function handleKeydown(event) {
    const button = tabFromEvent(event);
    if (!button || !tabs.length) return;
    const index = tabs.findIndex((tab) => tab.id === button.dataset.tabId);
    if (index < 0) return;
    const key = event.key;

    if (key === 'Enter' || SPACE_KEYS.has(key)) {
      // Suppress the native click a button would synthesise, so activation fires once.
      event.preventDefault();
      select(tabs[index].id, true, true);
      return;
    }

    let next;
    if (key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (key === 'Home') next = 0;
    else if (key === 'End') next = tabs.length - 1;
    else return;

    event.preventDefault();
    select(tabs[next].id, true, true);
  }

  offs = [on(root, 'click', handleClick), on(root, 'keydown', handleKeydown)];
  render();

  return {
    unmount() {
      if (destroyed) return;
      destroyed = true;
      for (const off of offs) off();
      offs = [];
      buttons = [];
      clear(root);
      if (root.parentNode) root.parentNode.removeChild(root);
      onChange = null;
    },
    setValue(id) {
      select(id == null ? null : String(id), false, false);
    },
  };
}
