/* Accessible modal dialog: one instance mounted into #modal-root, opened on demand. */

import { el } from '../core/dom.js';

// Matches every natively tabbable control so the trap follows real browser order.
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

let uid = 0;

export function mount(root) {
  if (!root) throw new TypeError('modal.mount needs a root element');

  let backdrop = null;
  let dialog = null;
  let returnFocus = null;
  // null means "not locked"; the saved value may legitimately be an empty string.
  let savedOverflow = null;
  let mounted = true;

  function focusables() {
    if (!dialog) return [];
    // Length checks against the live list keep this correct as action handlers add nodes.
    return Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (node) => !node.hasAttribute('hidden')
    );
  }

  function handleKeydown(event) {
    if (!backdrop) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;

    const items = focusables();
    if (items.length === 0) {
      // Keep focus on the dialog rather than letting Tab escape to the page behind.
      event.preventDefault();
      if (dialog) dialog.focus();
      return;
    }

    const first = items[0];
    const last = items[items.length - 1];
    const index = items.indexOf(document.activeElement);
    event.preventDefault();
    if (index === -1) {
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && index === 0) {
      last.focus();
    } else if (!event.shiftKey && index === items.length - 1) {
      first.focus();
    }
  }

  function buildAction(action) {
    if (!action || action.label == null) return null;
    const kind = typeof action.kind === 'string' && action.kind ? ' af-modal__btn--' + action.kind : '';
    const button = el('button', {
      type: 'button',
      class: 'af-modal__btn' + kind,
      text: String(action.label),
    });
    button.addEventListener('click', (event) => {
      if (typeof action.onClick === 'function') action.onClick(event);
    });
    return button;
  }

  function open(options = {}) {
    if (!mounted) return;
    if (backdrop) close();

    const title = options.title == null ? '' : String(options.title);
    const actions = Array.isArray(options.actions) ? options.actions : [];
    const body = options.body;
    const previouslyFocused = document.activeElement;

    const titleId = 'af-modal-title-' + (++uid);
    const titleEl = el('h2', { class: 'af-modal__title', id: titleId, text: title });
    const bodyEl = el('div', { class: 'af-modal__body' });
    if (body instanceof Node) {
      bodyEl.appendChild(body);
    } else if (body != null) {
      bodyEl.appendChild(el('p', { text: String(body) }));
    }

    const actionsEl = el('div', { class: 'af-modal__actions' });
    for (const action of actions) {
      const button = buildAction(action);
      if (button) actionsEl.appendChild(button);
    }
    const closeButton = el('button', {
      type: 'button',
      class: 'af-modal__btn af-modal__btn--ghost',
      text: 'Close',
    });
    closeButton.addEventListener('click', () => close());
    actionsEl.appendChild(closeButton);

    const dialogEl = el('div', {
      class: 'af-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      tabindex: '-1',
    }, titleEl, bodyEl, actionsEl);

    const overlay = el('div', { class: 'af-modal-backdrop' }, dialogEl);
    // Only a press on the backdrop itself closes; presses inside the dialog bubble here too.
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });

    backdrop = overlay;
    dialog = dialogEl;
    returnFocus = previouslyFocused && typeof previouslyFocused.focus === 'function'
      ? previouslyFocused
      : null;

    if (savedOverflow === null) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }

    root.appendChild(overlay);
    // Capture phase so page shortcuts (including Escape handlers) stay inert behind the modal.
    document.addEventListener('keydown', handleKeydown, true);

    const first = focusables()[0];
    if (first) first.focus();
    else dialogEl.focus();
  }

  function close() {
    if (!backdrop) return;
    document.removeEventListener('keydown', handleKeydown, true);
    backdrop.remove();
    backdrop = null;
    dialog = null;

    if (savedOverflow !== null) {
      document.body.style.overflow = savedOverflow;
      savedOverflow = null;
    }

    const target = returnFocus;
    returnFocus = null;
    if (target && document.contains(target) && typeof target.focus === 'function') target.focus();
  }

  function unmount() {
    if (!mounted) return;
    close();
    mounted = false;
    returnFocus = null;
  }

  return { unmount, open, close };
}
