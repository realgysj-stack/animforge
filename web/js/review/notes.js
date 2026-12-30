/* Review annotations: the data layer for frame comments (no DOM).
 *
 * A note is a rectangle over one moment of the preview timeline. Coordinates are
 * normalised to the frame (0..1) so a note survives canvas resize, and `time` is
 * seconds into the scene. A zero-area rectangle means "the whole frame" — the
 * comment is about the moment, not a region, and briefs omit the region then.
 *
 * Persistence is best effort. localStorage can be missing (file:// in some
 * browsers), refused (private mode) or full (quota). Every storage call is
 * guarded and failure degrades to an in-memory store, so annotating a review
 * never throws and never loses the current session's notes.
 */

const SEVERITIES = ['blocker', 'major', 'minor'];
const DEFAULT_SEVERITY = 'major';
const MAX_COMMENT = 4000;
const MAX_TAG = 40;
const STORAGE_PREFIX = 'animforge:review:v1:';

let idCounter = 0;

function nextId(taken) {
  let id;
  do {
    idCounter += 1;
    id = 'n' + Date.now().toString(36) + '-' + idCounter.toString(36);
  } while (taken && taken.has(id));
  return id;
}

function clamp01(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

function roundCoord(value) {
  // Float arithmetic on clamped values leaves 0.09999999999999998 style noise.
  return Math.round(value * 10000) / 10000;
}

function toSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  // Millisecond precision is enough for a frame note and keeps briefs readable.
  return Math.round(n * 1000) / 1000;
}

function text(value, limit) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, limit);
}

export function isSeverity(value) {
  return SEVERITIES.includes(value);
}

export function formatTime(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total - hours * 3600 - minutes * 60;
  const secs = rest < 10 ? '0' + rest.toFixed(3) : rest.toFixed(3);
  if (hours > 0) return hours + ':' + String(minutes).padStart(2, '0') + ':' + secs;
  return minutes + ':' + secs;
}

function slugify(name) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'scene';
}

// Two scene names can slugify to the same string, so the key carries a short
// stable hash of the raw name to keep their note sets apart.
function hashName(name) {
  let hash = 5381;
  const source = String(name || '');
  for (let i = 0; i < source.length; i += 1) {
    hash = ((hash << 5) + hash + source.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36).slice(0, 6);
}

export function storageKey(sceneName) {
  return STORAGE_PREFIX + slugify(sceneName) + '-' + hashName(sceneName);
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
    return storage;
  }
  // An explicit null/false means "memory only", which is what tests and callers
  // that know storage is unavailable want.
  if (storage === null || storage === false) return null;
  try {
    const local = globalThis.localStorage;
    if (local && typeof local.getItem === 'function' && typeof local.setItem === 'function') {
      return local;
    }
  } catch (err) {
    // Reading window.localStorage itself throws when the document is opaque.
  }
  return null;
}

function sanitizeNote(input, fallbackId) {
  const src = input && typeof input === 'object' ? input : {};
  const x = roundCoord(clamp01(src.x, 0));
  const y = roundCoord(clamp01(src.y, 0));
  // Keep the rectangle inside the frame; clipping a drag that starts near the
  // right or bottom edge is what stops a note from pointing off-canvas.
  const width = roundCoord(Math.min(clamp01(src.w, 0), 1 - x));
  const height = roundCoord(Math.min(clamp01(src.h, 0), 1 - y));
  const comment = text(src.comment, MAX_COMMENT);
  if (!comment && !fallbackId) return null;
  return {
    id: text(src.id, 64) || fallbackId || nextId(null),
    time: toSeconds(src.time),
    x,
    y,
    w: width,
    h: height,
    comment,
    severity: isSeverity(src.severity) ? src.severity : DEFAULT_SEVERITY,
    tag: text(src.tag, MAX_TAG),
    createdAt: typeof src.createdAt === 'string' && src.createdAt
      ? src.createdAt
      : new Date().toISOString(),
  };
}

function sortNotes(notes) {
  return notes.slice().sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  });
}

function regionOf(note) {
  if (!note || !(note.w > 0) || !(note.h > 0)) return null;
  return { x: note.x, y: note.y, w: note.w, h: note.h };
}

function percent(value) {
  return (Math.round(value * 1000) / 10).toFixed(1) + '%';
}

export function createStore({ sceneName = 'scene', storage } = {}) {
  const scene = String(sceneName || 'scene');
  const key = storageKey(scene);
  const backend = resolveStorage(storage);
  let persistent = Boolean(backend);
  let notes = [];

  function persist() {
    if (!backend) {
      persistent = false;
      return;
    }
    try {
      backend.setItem(key, JSON.stringify({ version: 1, scene, notes }));
      persistent = true;
    } catch (err) {
      // Quota exceeded or storage disabled mid-session; keep the session usable.
      persistent = false;
    }
  }

  function load() {
    if (!backend) {
      persistent = false;
      return [];
    }
    let raw = null;
    try {
      raw = backend.getItem(key);
    } catch (err) {
      persistent = false;
      return [];
    }
    if (!raw) return [];
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      // Corrupt payload: start clean rather than fail the whole panel.
      return [];
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.notes) ? parsed.notes : [];
    const loaded = [];
    for (let i = 0; i < items.length; i += 1) {
      const note = sanitizeNote(items[i], 'n-load-' + i.toString(36));
      if (note) loaded.push(note);
    }
    return loaded;
  }

  notes = load();

  function findIndex(id) {
    return notes.findIndex((note) => note.id === id);
  }

  function add(input) {
    const taken = new Set(notes.map((note) => note.id));
    const note = sanitizeNote(input, nextId(taken));
    // A note with no text is not actionable for an agent, so it is not stored.
    if (!note || !note.comment) return null;
    notes = sortNotes(notes.concat([note]));
    persist();
    return { ...note };
  }

  function update(id, patch) {
    const index = findIndex(id);
    if (index === -1) return null;
    const merged = sanitizeNote({ ...notes[index], ...(patch || {}), id }, notes[index].id);
    if (!merged) return null;
    notes = sortNotes(notes.slice(0, index).concat([merged], notes.slice(index + 1)));
    persist();
    return { ...merged };
  }

  function remove(id) {
    const index = findIndex(id);
    if (index === -1) return false;
    notes = notes.slice(0, index).concat(notes.slice(index + 1));
    persist();
    return true;
  }

  function list() {
    return sortNotes(notes).map((note) => ({ ...note }));
  }

  function clear() {
    notes = [];
    persist();
  }

  function counts() {
    const result = { blocker: 0, major: 0, minor: 0, total: notes.length };
    for (const note of notes) result[note.severity] += 1;
    return result;
  }

  function toMarkdown() {
    const ordered = sortNotes(notes);
    const tally = counts();
    const lines = [];
    lines.push('# Review notes — scene "' + scene + '"');
    lines.push('');
    if (ordered.length === 0) {
      lines.push('No notes recorded for this scene.');
      return lines.join('\n') + '\n';
    }
    lines.push(
      ordered.length + (ordered.length === 1 ? ' note' : ' notes') +
        ': ' + tally.blocker + ' blocker, ' + tally.major + ' major, ' +
        tally.minor + ' minor.'
    );
    lines.push('Generated ' + new Date().toISOString() + '.');
    lines.push('');
    for (const note of ordered) {
      const parts = ['- [ ] **' + note.severity.charAt(0).toUpperCase() + note.severity.slice(1) + '**'];
      parts.push('at ' + formatTime(note.time));
      parts.push('— ' + (note.comment || '(no comment)'));
      const meta = [];
      if (note.tag) meta.push('tag: ' + note.tag);
      const region = regionOf(note);
      if (region) {
        meta.push(
          'region: ' + percent(region.x) + ', ' + percent(region.y) +
            ' size ' + percent(region.w) + ' × ' + percent(region.h)
        );
      }
      if (meta.length) parts.push('(' + meta.join('; ') + ')');
      lines.push(parts.join(' '));
    }
    return lines.join('\n') + '\n';
  }

  function toAgentBrief() {
    const tally = counts();
    const issues = sortNotes(notes).map((note) => {
      const region = regionOf(note);
      const issue = {
        id: note.id,
        severity: note.severity,
        time: note.time,
        timecode: formatTime(note.time),
        comment: note.comment,
        region: region
          ? {
            x: Math.round(region.x * 1000) / 1000,
            y: Math.round(region.y * 1000) / 1000,
            w: Math.round(region.w * 1000) / 1000,
            h: Math.round(region.h * 1000) / 1000,
          }
          : null,
      };
      if (note.tag) issue.tag = note.tag;
      return issue;
    });
    const brief = {
      kind: 'animforge.review.brief',
      version: 1,
      scene,
      regionSpace: 'normalized',
      timeUnit: 'seconds',
      generatedAt: new Date().toISOString(),
      counts: tally,
      issues,
    };
    return JSON.stringify(brief);
  }

  return {
    add,
    update,
    remove,
    list,
    clear,
    toMarkdown,
    toAgentBrief,
    counts,
    isPersistent: () => persistent,
    key,
  };
}
