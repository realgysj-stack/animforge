/* Recent renders: an in-memory log of finished jobs for the render stage. Jobs are
   added by the stage as they finish, so this panel never runs its own request and
   only has to keep a short, newest-first list alive across stage mounts. */

import { bus } from '../core/bus.js';
import { clear, el } from '../core/dom.js';
import { fmtBytes, fmtDuration } from '../core/format.js';
import { icon } from '../core/icons.js';
import { mount as mountEmpty } from '../ui/empty.js';
import { mount as mountTable } from '../ui/table.js';
import { downloadBlob } from './report.js';

const MAX_ENTRIES = 20;
const DASH = '\u2014';
const SEP = ' \u00b7 ';
const SKIPPED = new Set(['queued', 'running']);
// Every finished status the queue can report, plus the wording the progress panel uses.
const STATUS_META = {
  done: { label: 'Done', tone: 'ok' },
  error: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'warn' },
  failed: { label: 'Failed', tone: 'danger' },
  success: { label: 'Done', tone: 'ok' },
  complete: { label: 'Done', tone: 'ok' },
  completed: { label: 'Done', tone: 'ok' },
};
// Queue jobs, API results and stage jobs nest the same values differently, so every
// lookup checks the job first and then the containers we have seen in payloads.
const NESTED = ['result', 'settings', 'request', 'params'];

function lookup(job, keys) {
  if (!job || typeof job !== 'object') return undefined;
  for (const key of keys) {
    const value = job[key];
    if (value != null && value !== '') return value;
  }
  for (const name of NESTED) {
    const container = job[name];
    if (!container || typeof container !== 'object') continue;
    for (const key of keys) {
      const value = container[key];
      if (value != null && value !== '') return value;
    }
  }
  return undefined;
}

function asText(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'object') return '';
  return String(value);
}

function asNumber(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function sceneLabel(job) {
  const direct = asText(job.label);
  if (direct) return direct;
  const scene = lookup(job, ['scene', 'scene_name', 'sceneName']);
  if (scene && typeof scene === 'object') return asText(scene.name) || 'Untitled scene';
  return asText(scene) || 'Untitled scene';
}

function formatSummary(job) {
  const format = asText(lookup(job, ['format', 'fmt', 'encoder'])).toUpperCase();
  const quality = asText(lookup(job, ['quality', 'preset']));
  const parts = [format, quality].filter(Boolean);
  return parts.length ? parts.join(SEP) : DASH;
}

function bytesOf(job) {
  return asNumber(lookup(job, ['bytes', 'size', 'bytes_written']));
}

function elapsedOf(job) {
  const stored = asNumber(lookup(job, ['elapsed_seconds', 'elapsed', 'seconds', 'duration']));
  if (stored != null) return stored;
  // The queue records wall-clock stamps; use them when the API gave no timing.
  const start = asNumber(job.startedAt) ?? asNumber(job.createdAt);
  const end = asNumber(job.endedAt) ?? asNumber(job.finishedAt);
  if (start != null && end != null && end >= start) return (end - start) / 1000;
  return null;
}

function statusOf(job) {
  const raw = asText(job.status).toLowerCase();
  if (raw) return raw;
  // A job reaching history without a status is finished; its error field says which way.
  return lookup(job, ['error', 'error_message', 'message']) ? 'error' : 'done';
}

function statusMeta(status) {
  const known = STATUS_META[status];
  if (known) return known;
  const label = status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Done';
  return { label, tone: 'info' };
}

function outputPath(job) {
  return asText(lookup(job, ['path', 'output_path', 'out', 'output']));
}

function outputUrl(job) {
  const explicit = asText(lookup(job, ['url', 'href', 'download_url', 'downloadUrl']));
  if (explicit) return explicit;
  // A path that is already a URL is fetchable; a disk path the server wrote is not.
  const path = outputPath(job);
  return /^https?:\/\//i.test(path) || path.startsWith('//') ? path : '';
}

function jobKey(job, fallback) {
  const raw = asText(lookup(job, ['id', 'job_id', 'jobId', 'uuid']));
  return raw || fallback;
}

function rowFrom(job, key) {
  const status = statusOf(job);
  const meta = statusMeta(status);
  const bytes = bytesOf(job);
  const elapsed = elapsedOf(job);
  return {
    id: key,
    label: sceneLabel(job),
    format: formatSummary(job),
    size: bytes == null ? DASH : fmtBytes(bytes),
    elapsed: elapsed == null ? DASH : fmtDuration(elapsed),
    statusLabel: meta.label,
    statusTone: meta.tone,
    error: asText(lookup(job, ['error', 'error_message', 'message'])),
    path: outputPath(job),
    url: outputUrl(job),
    blob: outputBlob(job),
  };
}

/* A browser-rendered job carries its file as a Blob; server jobs carry a path. */
function outputBlob(job) {
  if (typeof Blob === 'undefined') return null;
  const candidate = lookup(job, ['blob']);
  return candidate instanceof Blob ? candidate : null;
}

function notify(kind, message) {
  bus.emit('toast', { kind, message });
}

function copyFallback(text) {
  let area = null;
  let copied = false;
  try {
    area = el('textarea', {
      value: text,
      readonly: true,
      style: { position: 'fixed', top: '0', left: '-9999px', opacity: '0' },
    });
    document.body.appendChild(area);
    area.select();
    copied = typeof document.execCommand === 'function' && Boolean(document.execCommand('copy'));
  } catch (err) {
    console.warn('history: copy failed', err);
  } finally {
    // The helper element must never outlive the attempt, even if copying throws.
    if (area) area.remove();
  }
  if (copied) notify('ok', 'Output path copied');
  else notify('warn', 'Could not copy the output path');
}

function copyText(text) {
  const clipboard = typeof navigator === 'undefined' ? null : navigator.clipboard;
  if (clipboard && typeof clipboard.writeText === 'function') {
    clipboard.writeText(text).then(
      () => notify('ok', 'Output path copied'),
      () => copyFallback(text),
    );
    return;
  }
  copyFallback(text);
}

function statusBadge(row) {
  const badge = el('span', {
    class: 'af-badge af-badge--' + row.statusTone,
    text: row.statusLabel,
  });
  if (row.error) badge.title = row.error;
  return badge;
}

function outputCell(row) {
  /* An in-browser render has no server path to link to; the file itself is here,
     so offer the save only when that file exists. */
  if (row.blob) {
    const download = el('button', {
      type: 'button',
      class: 'af-btn af-btn--sm af-btn--ghost',
      'aria-label': 'Download ' + (row.label || 'render'),
      on: { click: () => downloadBlob(row.blob, row.path) },
    },
    el('span', { class: 'af-btn__icon' }, icon('download', 12)),
    'Download');
    if (!row.path) return download;
    return el('div', {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--af-space-2)',
        minWidth: '0',
      },
    },
    el('span', {
      class: 'af-mono',
      text: row.path,
      title: row.path,
      style: { overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: '0' },
    }), download);
  }

  if (row.url) {
    return el('a', {
      class: 'af-btn af-btn--sm af-btn--ghost',
      href: row.url,
      download: true,
      title: row.url,
      style: { textDecoration: 'none' },
    },
    el('span', { class: 'af-btn__icon' }, icon('download', 12)),
    'Download');
  }

  if (!row.path) return el('span', { class: 'af-table__muted', text: DASH });

  const path = el('span', {
    class: 'af-mono',
    text: row.path,
    title: row.path,
    style: { overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: '0' },
  });
  const copy = el('button', {
    type: 'button',
    class: 'af-btn af-btn--sm af-btn--icon af-btn--ghost',
    'aria-label': 'Copy output path',
    title: 'Copy output path',
    on: { click: () => copyText(row.path) },
  },
  el('span', { class: 'af-btn__icon' }, icon('copy', 12)));

  return el('div', {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 'var(--af-space-2)',
      minWidth: '0',
    },
  }, path, copy);
}

const COLUMNS = [
  {
    key: 'label',
    label: 'Render',
    render: (value) => el('span', {
      text: value == null ? '' : String(value),
      style: { overflowWrap: 'anywhere' },
    }),
  },
  { key: 'format', label: 'Format' },
  { key: 'size', label: 'Size', className: 'af-table__num', align: 'right' },
  { key: 'elapsed', label: 'Elapsed', className: 'af-table__num', align: 'right' },
  { key: 'statusLabel', label: 'Status', render: (value, row) => statusBadge(row) },
  { key: 'path', label: 'Output', render: (value, row) => outputCell(row) },
];

// The stage unmounts when the user visits another route, but a recent-render list is
// only useful if it survives that trip, so the entries live at module scope.
const store = { entries: [], counter: 0 };

export function mount(el_) {
  const root = el_;
  let mounted = true;
  const entries = store.entries;
  let tableView = null;
  let emptyView = null;

  const clearBtn = el('button', {
    type: 'button',
    class: 'af-btn af-btn--sm af-btn--ghost',
    disabled: true,
    on: { click: () => clear_() },
  },
  el('span', { class: 'af-btn__icon' }, icon('trash', 12)),
  'Clear');

  const body = el('div', { class: 'af-panel__body' });
  const panel = el('section', { class: 'af-panel af-panel--flush', 'aria-label': 'Recent renders' },
    el('div', { class: 'af-panel__header' },
      el('h2', { class: 'af-panel__title', text: 'Recent renders' }),
      el('div', { class: 'af-panel__actions' }, clearBtn)),
    body);

  function rows() {
    return entries.map((entry) => rowFrom(entry.job, entry.key));
  }

  function sync() {
    if (!mounted) return;
    // The scroll container is the stage's history band, so remember where it was before
    // the table body is swapped for new rows.
    const scrollTop = root.scrollTop;

    if (!entries.length) {
      if (tableView) {
        tableView.unmount();
        tableView = null;
      }
      if (!emptyView) {
        clear(body);
        emptyView = mountEmpty(body, {
          icon: icon('film', 20),
          title: 'No renders yet',
          message: 'Finished renders appear here with their format, size, timing and output path.',
        });
      }
    } else {
      if (emptyView) {
        emptyView.unmount();
        emptyView = null;
        clear(body);
      }
      if (!tableView) {
        const host = el('div');
        body.append(host);
        tableView = mountTable(host, {
          columns: COLUMNS,
          rows: rows(),
          empty: 'No finished renders yet.',
        });
      } else {
        tableView.setRows(rows());
      }
    }

    clearBtn.disabled = entries.length === 0;
    root.scrollTop = scrollTop;
  }

  function add(job) {
    if (!mounted || !job || typeof job !== 'object') return;
    const status = statusOf(job);
    // A queued or running job will be handed over again when it settles.
    if (SKIPPED.has(status)) return;

    store.counter += 1;
    const key = jobKey(job, 'history-' + store.counter);
    const existing = entries.findIndex((entry) => entry.key === key);
    if (existing === -1) {
      entries.unshift({ key, job });
      if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
    } else {
      // Duplicate ids update their row in place so the list order stays stable.
      entries[existing] = { key, job };
    }
    sync();
  }

  function list() {
    return entries.map((entry) => entry.job);
  }

  function clear_() {
    if (!mounted) return;
    const count = entries.length;
    entries.length = 0;
    sync();
    bus.emit('render:history-clear', { count });
  }

  function unmount() {
    if (!mounted) return;
    mounted = false;
    if (tableView) {
      tableView.unmount();
      tableView = null;
    }
    if (emptyView) {
      emptyView.unmount();
      emptyView = null;
    }
    clear(root);
  }

  clear(root);
  root.append(panel);
  sync();

  // The public name mirrors the contract; the internal function avoids shadowing it.
  return { unmount, add, list, clear: clear_ };
}
