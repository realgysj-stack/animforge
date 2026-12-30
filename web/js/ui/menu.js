/* Context menu: fixed overlay clamped to the viewport, keyboard driven. */

import { el, on } from '../core/dom.js';
import { icon } from '../core/icons.js';

const EDGE = 4;

function enabledItems(node) {
  return Array.from(node.querySelectorAll('.af-menu__item')).filter(
    (btn) => btn.getAttribute('aria-disabled') !== 'true'
  );
}

export function mount(host, opts = {}) {
  const { items = [], onSelect } = opts;
  const menu = el('div', { class: 'af-menu', role: 'menu', tabindex: '-1' });
  // No CSS position for the menu, and it must escape panel overflow.
  menu.style.position = 'fixed';
  menu.style.zIndex = '70';
  menu.style.display = 'none';

  const itemOf = new WeakMap();
  let isOpen = false;
  let globalOff = null;
  let returnFocus = null;

  for (const item of items) {
    if (item && item.separator) {
      menu.appendChild(el('div', { class: 'af-menu__sep', role: 'separator' }));
      continue;
    }
    if (!item) continue;
    const disabled = item.disabled === true;
    const btn = el('button', {
      class: disabled ? 'af-menu__item af-menu__item--disabled' : 'af-menu__item',
      type: 'button',
      role: 'menuitem',
      tabindex: '-1',
      'aria-disabled': disabled ? 'true' : null,
    });
    if (item.icon) {
      const glyph = icon(item.icon, 16);
      if (glyph) btn.appendChild(el('span', { class: 'af-menu__icon' }, glyph));
    }
    btn.appendChild(
      el('span', { class: 'af-menu__label', text: item.label == null ? '' : String(item.label) })
    );
    if (item.shortcut) {
      btn.appendChild(
        el('span', {
          class: 'af-menu__shortcut',
          style: { marginLeft: 'auto' },
          text: String(item.shortcut),
        })
      );
    }
    itemOf.set(btn, item);
    menu.appendChild(btn);
  }

  function moveFocus(step) {
    const focusable = enabledItems(menu);
    if (focusable.length === 0) {
      menu.focus();
      return;
    }
    const index = focusable.indexOf(document.activeElement);
    const next = index === -1 ? 0 : (index + step + focusable.length) % focusable.length;
    focusable[next].focus();
  }

  function close() {
    if (!isOpen) return;
    // Read focus first: hiding the menu drops focus to <body>.
    const hadFocus = menu.contains(document.activeElement);
    isOpen = false;
    menu.style.display = 'none';
    menu.style.maxHeight = '';
    menu.style.overflowY = '';
    if (globalOff) {
      for (const off of globalOff) off();
      globalOff = null;
    }
    const restore = returnFocus;
    returnFocus = null;
    // Only pull focus back when the menu owned it; a click elsewhere wins.
    if (restore && hadFocus && document.contains(restore)) restore.focus();
  }

  function open(x, y) {
    if (!menu.isConnected) host.appendChild(menu);
    // Keep the original opener; re-opening while visible must not save a menu item.
    if (!isOpen) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    isOpen = true;
    menu.style.display = 'block';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.style.maxHeight = '';
    menu.style.overflowY = '';

    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(Math.max(x, EDGE), Math.max(EDGE, vw - width - EDGE));

    let top = y;
    if (height > vh - EDGE * 2) {
      // Taller than the screen: pin to the top and let the list scroll.
      menu.style.maxHeight = `${vh - EDGE * 2}px`;
      menu.style.overflowY = 'auto';
      top = EDGE;
    } else {
      top = Math.min(Math.max(top, EDGE), Math.max(EDGE, vh - height - EDGE));
    }

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    if (!globalOff) {
      globalOff = [
        on(
          document,
          'keydown',
          (event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close();
            }
          },
          true
        ),
        on(
          document,
          'pointerdown',
          (event) => {
            if (event.target instanceof Node && !menu.contains(event.target)) close();
          },
          true
        ),
      ];
    }

    const first = enabledItems(menu)[0];
    (first || menu).focus();
  }

  const offClick = on(menu, 'click', (event) => {
    const btn = event.target instanceof Element ? event.target.closest('.af-menu__item') : null;
    if (!btn || !menu.contains(btn)) return;
    if (btn.getAttribute('aria-disabled') === 'true') return;
    const item = itemOf.get(btn);
    if (!item) return;
    if (typeof onSelect === 'function') onSelect(item);
    close();
  });

  const offKey = on(menu, 'keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const focusable = enabledItems(menu);
      const target = event.key === 'Home' ? focusable[0] : focusable[focusable.length - 1];
      if (target) target.focus();
    }
  });

  host.appendChild(menu);

  function unmount() {
    close();
    offClick();
    offKey();
    menu.remove();
  }

  return { unmount, open, close };
}
