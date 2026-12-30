/* Export format table: every encoder the backend reports, its availability and the
   reason anything is missing. The probe can be slow, so a successful response is
   cached briefly and shared by every mount of this panel. */

import { api } from '../core/api.js';
import { bus } from '../core/bus.js';
import { clear, el } from '../core/dom.js';
import { mount as mountEmpty } from '../ui/empty.js';
import { mount as mountTable } from '../ui/table.js';
import { currentMode, isLocal, looksOffline } from './mode.js';

const CACHE_TTL_MS = 60000;

let cache = null; // { at: number, rows: [] }

function asText(value) {
  return value == null ? '' : String(value);
}

/* A static host answers /encoders with 404 HTML, which says nothing about
   encoders; name the real reason instead of passing that text through. */
function errorText(err) {
  if (looksOffline(err) && currentMode() !== 'server') {
    return 'The encoder list comes from the AnimForge API, which is not running here. '
      + 'Renders use the formats this browser can export; start the API with animforge web '
      + 'to see per-encoder availability.';
  }
  return err && err.message ? String(err.message) : 'Request failed.';
}

function normaliseRow(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    id: asText(source.format),
    format: asText(source.format),
    kind: asText(source.kind),
    // A payload that omits the flag is treated as usable; only an explicit
    // false disables a format.
    available: source.available === undefined ? true : Boolean(source.available),
    // The API names the why of an unavailable encoder 'detail'; 'reason' is the
    // same field under the older name, so both are read.
    detail: asText(source.detail) || asText(source.reason),
    description: asText(source.description),
  };
}

function rowsFrom(payload) {
  const list = Array.isArray(payload)
    ? payload
    : payload && Array.isArray(payload.encoders)
      ? payload.encoders
      : [];
  return list.map(normaliseRow).filter((row) => row.format !== '');
}

function availabilityBadge(row) {
  if (row.available) return el('span', { class: 'af-badge af-badge--ok', text: 'available' });
  const badge = el('span', { class: 'af-badge', text: '—' });
  if (row.detail) badge.title = row.detail;
  return badge;
}

const COLUMNS = [
  {
    key: 'format',
    label: 'Format',
    render: (value) => el('span', { class: 'af-mono', text: asText(value) }),
  },
  {
    key: 'kind',
    label: 'Kind',
    render: (value) => el('span', { class: 'af-hint', text: asText(value) }),
  },
  {
    key: 'available',
    label: 'Available',
    render: (_value, row) => availabilityBadge(row),
  },
  {
    key: 'detail',
    label: 'Detail',
    render: (value) => el('span', { class: 'af-hint', text: asText(value) }),
  },
  {
    key: 'description',
    label: 'Description',
    render: (value) => el('span', { text: asText(value) }),
  },
];

function skeletonBar(width) {
  return el('span', {
    class: 'af-formats__skeleton-bar',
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
  const wrap = el('div', {
    class: 'af-formats__skeleton',
    role: 'status',
    'aria-label': 'Loading export formats',
  });
  for (let i = 0; i < 4; i += 1) {
    wrap.appendChild(el(
      'div',
      { class: 'af-format-row', 'aria-hidden': 'true' },
      skeletonBar('22%'),
      skeletonBar('14%'),
      skeletonBar('38%'),
    ));
  }
  return wrap;
}

export function mount(root) {
  if (!root) throw new Error('formats.mount needs an element');

  const panel = el('div', { class: 'af-formats' });
  root.appendChild(panel);

  let tableView = null;
  let emptyView = null;
  let disposed = false;
  let token = 0;

  function disposeViews() {
    if (tableView) {
      tableView.unmount();
      tableView = null;
    }
    if (emptyView) {
      emptyView.unmount();
      emptyView = null;
    }
    clear(panel);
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
      on: { click: () => load(true) },
    });
    emptyView = mountEmpty(panel, {
      title: 'Could not load formats',
      message: message || 'The encoder list is unavailable.',
      action: retry,
    });
  }

  function showEmpty() {
    disposeViews();
    emptyView = mountEmpty(panel, {
      title: 'No export formats',
      message: 'The server reported no encoders on this machine.',
    });
  }

  // Rows carry their own unavailable styling and refuse activation; the table
  // component only knows about columns, so decoration happens after render.
  function decorateRows(list) {
    const body = panel.querySelector('tbody');
    if (!body) return;
    const rows = Array.from(body.children);
    list.forEach((row, index) => {
      const tr = rows[index];
      if (!tr || row.available) return;
      tr.classList.add('af-format-row--unavailable');
      tr.setAttribute('aria-disabled', 'true');
      if (row.detail) tr.title = row.detail;
    });
  }

  function showRows(list, local) {
    disposeViews();
    if (local) {
      panel.appendChild(el('p', {
        class: 'af-hint',
        text: 'These formats are exported by this browser; no server encoder probe was run.',
      }));
    }
    const holder = el('div', { class: 'af-formats__table' });
    panel.appendChild(holder);
    tableView = mountTable(holder, {
      columns: COLUMNS,
      rows: list,
      empty: 'No export formats',
      onRowClick: (row) => {
        if (!row || row.available === false) return;
        bus.emit('render:format', { format: row.format });
      },
    });
    decorateRows(list);
  }

  let inflight = null;

  function load(force) {
    // A refresh that lands while the first probe is still running joins it instead
    // of starting a second request.
    if (!force && inflight) return inflight;

    token += 1;
    const current = token;

    if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
      if (cache.rows.length) showRows(cache.rows.slice(), cache.local);
      else showEmpty();
      return Promise.resolve();
    }

    showSkeleton();
    const run = (async () => {
      try {
        const payload = await api.encoders();
        if (disposed || current !== token) return;
        const rows = rowsFrom(payload);
        /* The static capability catalogue carries no mode field, so the live mode is
           the reliable signal that these rows came from this browser. */
        const local = Boolean(payload && payload.mode === 'local') || isLocal();
        cache = { at: Date.now(), rows: rows.slice(), local };
        if (rows.length) showRows(rows, local);
        else showEmpty();
      } catch (err) {
        if (disposed || current !== token) return;
        showError(errorText(err));
      }
    })();
    inflight = run;
    const clearInflight = () => {
      if (inflight === run) inflight = null;
    };
    run.then(clearInflight, clearInflight);
    return run;
  }

  load(false);

  return {
    unmount() {
      disposed = true;
      token += 1;
      disposeViews();
      panel.remove();
    },
    refresh() {
      // The stage refreshes right after mount, so a fresh cache is reused rather
      // than probing the encoders twice; only the retry button forces a request.
      return load(false);
    },
  };
}
