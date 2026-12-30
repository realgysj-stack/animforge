/* Transient notifications. One live region, stacked entries, oldest evicted. */

import { bus } from '../core/bus.js';
import { el } from '../core/dom.js';

const KINDS = new Set(['ok', 'warn', 'danger', 'info']);
const DEFAULT_TIMEOUT = 4500;
const MAX_VISIBLE = 5;

function normaliseTimeout(value) {
  if (value === undefined || value === null) return DEFAULT_TIMEOUT;
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms < 0) return DEFAULT_TIMEOUT;
  return ms;
}

export function mount(root) {
  if (!root) throw new Error('toast.mount needs a root element');

  // The shell ships these on #toast-root; only fill them in for bare hosts so a
  // second mount never rewrites the region's semantics.
  if (!root.hasAttribute('role')) root.setAttribute('role', 'status');
  if (!root.hasAttribute('aria-live')) root.setAttribute('aria-live', 'polite');

  const live = [];
  let mounted = true;

  function dismiss(entry) {
    const index = live.indexOf(entry);
    if (index === -1) return;
    live.splice(index, 1);
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.node.remove();
  }

  function show(options = {}) {
    if (!mounted) return;
    const kind = KINDS.has(options.kind) ? options.kind : 'info';
    const timeout = normaliseTimeout(options.timeout);

    const message = el('div', { class: 'af-toast__msg' });
    // Untrusted text never goes through innerHTML.
    message.textContent = options.message == null ? '' : String(options.message);

    const entry = { node: null, timer: null };
    const close = el(
      'button',
      {
        class: 'af-toast__close',
        type: 'button',
        'aria-label': 'Dismiss notification',
        on: { click: () => dismiss(entry) },
      },
      '\u00d7'
    );
    entry.node = el('div', { class: 'af-toast af-toast--' + kind }, message, close);

    live.push(entry);
    root.appendChild(entry.node);

    // Keep the stack bounded; the oldest entry loses its slot and its timer.
    while (live.length > MAX_VISIBLE) dismiss(live[0]);

    // timeout 0 (or anything non-positive) is sticky until dismissed.
    if (timeout > 0 && live.includes(entry)) {
      entry.timer = setTimeout(() => dismiss(entry), timeout);
    }
  }

  const offToast = bus.on('toast', (detail) => {
    if (!detail) return;
    show({ kind: detail.kind, message: detail.message, timeout: detail.timeout });
  });

  function unmount() {
    if (!mounted) return;
    mounted = false;
    offToast();
    while (live.length) dismiss(live[0]);
  }

  return { unmount, show };
}
