/* Human-readable render report: rows for the UI, aligned plain text for issue threads. */

import { el } from '../core/dom.js';
import { fmtBytes, fmtDuration, fmtNum } from '../core/format.js';
import * as modal from '../ui/modal.js';

const DASH = '—';

// Reports are built from queue jobs, API results and history entries, which nest the same
// values in different containers, so every lookup is tolerant of all the shapes we see.
const NESTED = ['result', 'settings', 'request', 'params'];

// Modal controllers are per root element: mounting a second one would double the keydown trap.
const modals = new WeakMap();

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
  if (value == null || value === '') return DASH;
  return String(value);
}

function asNumber(value, digits = 0) {
  if (value == null || value === '') return DASH;
  const formatted = fmtNum(value, digits);
  return formatted === DASH ? DASH : formatted;
}

function sceneName(job) {
  const raw = lookup(job, ['scene', 'scene_name', 'sceneName']);
  if (raw && typeof raw === 'object') {
    return raw.name == null || raw.name === '' ? DASH : String(raw.name);
  }
  return asText(raw);
}

function formatName(job) {
  const raw = lookup(job, ['format', 'fmt', 'encoder']);
  if (raw != null && raw !== '') return String(raw).toUpperCase();
  // Older payloads only carry the written path, whose extension is the format.
  const out = lookup(job, ['path', 'output', 'out', 'output_path']);
  if (typeof out !== 'string') return DASH;
  const match = /\.([A-Za-z0-9]+)$/.exec(out.trim());
  return match ? match[1].toUpperCase() : DASH;
}

function scaleValue(job) {
  const raw = lookup(job, ['scale']);
  const value = Number(raw);
  if (raw == null || raw === '' || !Number.isFinite(value)) return DASH;
  return fmtNum(value, 2) + '\u00d7';
}

function blurValue(job) {
  const raw = lookup(job, ['motion_blur', 'mb', 'motionBlur']);
  const value = Number(raw);
  if (raw == null || raw === '' || !Number.isFinite(value)) return DASH;
  // One sample is the renderer's "no blur" floor, so name it rather than count it.
  if (value <= 1) return 'off';
  return fmtNum(value) + ' samples';
}

function fpsValue(job) {
  const frames = asNumber(lookup(job, ['fps']));
  return frames === DASH ? DASH : frames + ' fps';
}

function resolutionValue(job) {
  const width = Number(lookup(job, ['width']));
  const height = Number(lookup(job, ['height']));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return DASH;
  return fmtNum(width) + ' \u00d7 ' + fmtNum(height) + ' px';
}

function bytesValue(job) {
  const raw = lookup(job, ['bytes', 'size', 'bytes_written']);
  if (raw == null || raw === '') return DASH;
  return fmtBytes(raw);
}

function errorValue(job) {
  const raw = lookup(job, ['error', 'error_message', 'message', 'reason']);
  if (raw == null || raw === '') return DASH;
  if (raw instanceof Error) return raw.message || DASH;
  if (typeof raw === 'object') {
    const detail = raw.message != null ? raw.message : raw.error;
    return detail == null || detail === '' ? DASH : String(detail);
  }
  return String(raw);
}

function renderText(title, rows) {
  const width = rows.reduce((max, row) => Math.max(max, row.label.length), 0);
  const lines = rows.map((row) => row.label.padEnd(width) + '  ' + row.value);
  const rule = '='.repeat(Math.max(title.length, 20));
  return [title, rule, ''].concat(lines).join('\n');
}

export function buildReport(job) {
  const safe = job && typeof job === 'object' ? job : {};
  const scene = sceneName(safe);

  const rows = [
    { label: 'Scene', value: scene },
    { label: 'Quality preset', value: asText(lookup(safe, ['quality', 'preset'])) },
    { label: 'Scale', value: scaleValue(safe) },
    { label: 'Motion blur', value: blurValue(safe) },
    { label: 'FPS', value: fpsValue(safe) },
    { label: 'Resolution', value: resolutionValue(safe) },
    { label: 'Format', value: formatName(safe) },
    { label: 'Backend', value: asText(lookup(safe, ['backend'])) },
    { label: 'Frames', value: asNumber(lookup(safe, ['frames', 'frame_count'])) },
    { label: 'Elapsed', value: fmtDuration(lookup(safe, ['elapsed_seconds', 'elapsed', 'seconds'])) },
    {
      label: 'Output',
      value: asText(lookup(safe, ['path', 'output', 'out', 'output_path'])),
    },
    { label: 'Size', value: bytesValue(safe) },
  ];

  // A failed render reports the failure inline; successful reports stay free of empty rows.
  const error = errorValue(safe);
  if (error !== DASH) rows.push({ label: 'Error', value: error });

  const title = scene === DASH ? 'AnimForge render report' : 'AnimForge render report \u2014 ' + scene;
  return { title, rows, text: renderText(title, rows) };
}

function fileStamp(date) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function sceneSlug(job) {
  const name = sceneName(job);
  if (name === DASH) return 'scene';
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'scene';
}

/* Save a Blob the browser produced. Returns the file name it used, or null when
   this environment cannot save files. The object URL lives only for the click
   that consumes it, so nothing keeps render output in memory afterwards. */
export function downloadBlob(blob, filename) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return null;
  if (typeof Blob === 'undefined' || !(blob instanceof Blob)) return null;

  const name = filename == null || String(filename) === ''
    ? 'animforge-render' : String(filename);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';

  const host = document.body;
  if (host) host.appendChild(link);
  link.click();
  if (host) host.removeChild(link);
  // Some browsers need the object URL to outlive the click that started the save.
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return name;
}

export function downloadReport(job) {
  // Rendering the report is safe anywhere; only the save step needs a browser.
  const report = buildReport(job);
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return null;
  }

  const filename = 'animforge-render-' + sceneSlug(job) + '-' + fileStamp(new Date()) + '.txt';
  const blob = new Blob([report.text + '\n'], { type: 'text/plain;charset=utf-8' });
  return downloadBlob(blob, filename) ? filename : null;
}

export function showReport(job, rootEl) {
  if (!rootEl) return null;

  let instance = modals.get(rootEl);
  if (!instance) {
    instance = modal.mount(rootEl);
    modals.set(rootEl, instance);
  }

  const report = buildReport(job);
  const body = el('pre', {
    class: 'af-mono',
    style: { margin: '0', maxHeight: '60vh', overflow: 'auto' },
    text: report.text,
  });

  instance.open({
    title: report.title,
    body,
    actions: [
      { label: 'Download .txt', kind: 'primary', onClick: () => downloadReport(job) },
    ],
  });

  return instance;
}
