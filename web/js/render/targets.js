/* Delivery target picker: one card per opinionated export destination. Selection is
   single, lives in the store under render.target, and is announced on the bus so the
   settings panel and stage can react without knowing about this module. */

import { api } from '../core/api.js';
import { bus } from '../core/bus.js';
import { clear, el, frag } from '../core/dom.js';
import { fmtNum } from '../core/format.js';
import { select, setPath, subscribe } from '../core/store.js';
import { mount as mountEmpty } from '../ui/empty.js';
import { currentMode, looksOffline } from './mode.js';

function asText(value) {
  return value == null ? '' : String(value);
}

function asNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normaliseTarget(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    id: asText(source.id),
    label: asText(source.label) || asText(source.id),
    description: asText(source.description),
    format: asText(source.format),
    quality: asText(source.quality),
    maxWidth: asNumber(source.max_width),
    maxFps: asNumber(source.max_fps),
    notes: Array.isArray(source.notes) ? source.notes.map(asText).filter(Boolean) : [],
  };
}

function targetsFrom(payload) {
  const list = Array.isArray(payload)
    ? payload
    : payload && Array.isArray(payload.targets)
      ? payload.targets
      : [];
  return list.map(normaliseTarget).filter((target) => target.id !== '');
}

/* Delivery presets live on the API. A static host answers /delivery with 404
   HTML, so that text is replaced with the reason a target list is missing. */
function errorText(err) {
  if (looksOffline(err) && currentMode() !== 'server') {
    return 'Delivery targets come from the AnimForge API, which is not running here. '
      + 'Renders and downloads still work in this browser; start the API with animforge web '
      + 'to pick a delivery target.';
  }
  return err && err.message ? String(err.message) : 'Request failed.';
}

function capsText(target) {
  const parts = [];
  if (target.quality) parts.push(target.quality + ' quality');
  if (target.maxWidth != null) parts.push('up to ' + fmtNum(target.maxWidth) + ' px wide');
  if (target.maxFps != null) parts.push('up to ' + fmtNum(target.maxFps) + ' fps');
  return parts.join(' · ');
}

function card(target, onSelect) {
  const header = el(
    'div',
    { class: 'af-target-card__header' },
    el('span', { text: target.label }),
    target.format
      ? el('span', { class: 'af-badge', text: target.format.toUpperCase() })
      : null,
  );

  const body = el('div', { class: 'af-target-card__body' });
  if (target.description) body.appendChild(el('p', { text: target.description }));
  const caps = capsText(target);
  if (caps) body.appendChild(el('p', { class: 'af-hint', text: caps }));

  const button = el(
    'button',
    {
      class: 'af-target-card',
      type: 'button',
      'aria-pressed': 'false',
      dataset: { targetId: target.id },
      on: { click: () => onSelect(target.id) },
    },
    header,
    body,
  );

  if (target.notes.length) {
    const notes = el('ul', { class: 'af-target-card__notes' });
    for (const note of target.notes) notes.appendChild(el('li', { text: note }));
    button.appendChild(notes);
  }

  return button;
}

function skeletonBar(width) {
  return el('span', {
    'aria-hidden': 'true',
    style: {
      width,
      height: '0.7rem',
      borderRadius: 'var(--af-radius-sm)',
      background: 'var(--af-surface-2)',
    },
  });
}

function skeleton() {
  const parts = [
    el('p', {
      class: 'af-hint',
      role: 'status',
      text: 'Loading delivery targets…',
      style: { gridColumn: '1 / -1', margin: '0' },
    }),
  ];
  for (let i = 0; i < 3; i += 1) {
    parts.push(el(
      'div',
      { class: 'af-target-card', 'aria-hidden': 'true' },
      el('div', { class: 'af-target-card__header' }, skeletonBar('45%'), skeletonBar('18%')),
      el('div', { class: 'af-target-card__body' }, skeletonBar('90%'), skeletonBar('70%')),
    ));
  }
  return frag(...parts);
}

export function mount(root) {
  if (!root) throw new Error('targets.mount needs an element');

  // Cards are laid out by this grid; the stylesheet only styles the card itself.
  const panel = el('div', {
    class: 'af-targets',
    style: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(15rem, 1fr))',
      gap: 'var(--af-space-2)',
      alignItems: 'stretch',
    },
  });
  root.appendChild(panel);

  let emptyView = null;
  let disposed = false;
  let token = 0;
  let targets = [];
  let selectedId = asText(select('render.target')) || null;

  const cards = new Map();

  function disposeViews() {
    if (emptyView) {
      emptyView.unmount();
      emptyView = null;
    }
    cards.clear();
    clear(panel);
  }

  function paintSelection() {
    for (const [id, button] of cards) {
      const active = id === selectedId;
      button.classList.toggle('af-target-card--active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function showSkeleton() {
    disposeViews();
    panel.appendChild(skeleton());
  }

  function showError(message) {
    disposeViews();
    const retry = el('button', {
      class: 'af-btn af-btn--sm',
      type: 'button',
      text: 'Retry',
      on: { click: () => load() },
    });
    emptyView = mountEmpty(panel, {
      title: 'Could not load delivery targets',
      message: message || 'The delivery target list is unavailable.',
      action: retry,
    });
  }

  function showEmpty() {
    disposeViews();
    emptyView = mountEmpty(panel, {
      title: 'No delivery targets',
      message: 'The server did not report any delivery presets.',
    });
  }

  function choose(id) {
    if (disposed || !targets.some((target) => target.id === id)) return;
    if (selectedId === id) return;
    selectedId = id;
    paintSelection();
    setPath('render.target', id);
    bus.emit('render:target', { id });
  }

  function showTargets(list) {
    disposeViews();
    // Keep the choice only when the refreshed list still offers it.
    if (!list.some((target) => target.id === selectedId)) selectedId = null;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Delivery targets');
    for (const target of list) {
      const button = card(target, choose);
      cards.set(target.id, button);
      panel.appendChild(button);
    }
    paintSelection();
  }

  async function load() {
    token += 1;
    const current = token;
    showSkeleton();
    try {
      const payload = await api.deliveryTargets();
      if (disposed || current !== token) return;
      targets = targetsFrom(payload);
      if (targets.length) showTargets(targets);
      else showEmpty();
    } catch (err) {
      if (disposed || current !== token) return;
      targets = [];
      showError(errorText(err));
    }
  }

  // Another panel may write render.target; follow it instead of fighting it.
  const unsubscribe = subscribe(() => {
    const next = asText(select('render.target')) || null;
    if (next === selectedId) return;
    if (next && !targets.some((target) => target.id === next)) return;
    selectedId = next;
    paintSelection();
  });

  load();

  return {
    unmount() {
      disposed = true;
      token += 1;
      unsubscribe();
      disposeViews();
      panel.remove();
    },
    refresh() {
      return load();
    },
    getSelected() {
      if (!selectedId) return null;
      return targets.some((target) => target.id === selectedId) ? selectedId : null;
    },
  };
}
