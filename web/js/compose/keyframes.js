/* Keyframe editor for a single track. The caller keeps ownership of the track it
   hands over: every edit is applied to a private clone and returned through
   `opts.onChange`, so undo history and the store never see a mutated object. */

import { el, clear, on } from '../core/dom.js';
import { fmtDuration, fmtNum } from '../core/format.js';
import { mount as mountTable } from '../ui/table.js';

const EASINGS = Object.freeze([
  'linear', 'ease_in', 'ease_out', 'ease_in_out', 'cubic_in', 'cubic_out',
  'cubic_in_out', 'expo_out', 'back_out', 'elastic_out', 'bounce_out',
  'smoothstep', 'step',
]);

const EMPTY_KEYS = 'No keyframes on this track';
const EMPTY_NO_TRACK = 'No track selected';
const TIME_EPSILON = 1e-6;

function easingLabel(name) {
  return name
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function deepClone(value) {
  if (value == null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch (err) {
      // Fall through to JSON for objects holding functions or other non-cloneables.
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function toNumber(value) {
  if (value == null || value === '' || typeof value === 'boolean') return NaN;
  return Number(value);
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function trackTitle(track) {
  const layer = track == null ? null : track.layer;
  let name = '';
  if (typeof layer === 'string') name = layer;
  else if (layer && typeof layer === 'object') name = layer.name || layer.id || layer.type || '';
  const property = track && typeof track.property === 'string' ? track.property : '';
  if (name && property) return name + ' · ' + property;
  return name || property || 'Track';
}

function normalizeKey(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const t = toNumber(source.t);
  return {
    t: Number.isFinite(t) ? t : 0,
    value: 'value' in source ? deepClone(source.value) : 0,
    easing: EASINGS.includes(source.easing) ? source.easing : 'linear',
  };
}

function sortByTime(keys) {
  keys.sort((a, b) => a.t - b.t);
  return keys;
}

function isNumericValue(value) {
  return value == null || typeof value === 'number';
}

export function mount(target, opts = {}) {
  if (!target) throw new Error('keyframes.mount needs an element');

  const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
  const getTime = typeof opts.getTime === 'function' ? opts.getTime : () => 0;

  const state = { source: null, field: 'keys', keys: [] };
  let tableApi = null;
  let tableEmpty = null;

  const titleEl = el('span', { class: 'af-keyframes__title', text: 'Keyframes' });
  const metaEl = el('span', { class: 'af-keyframes__meta' });

  const addButton = el('button', {
    class: 'af-keyframes__add',
    type: 'button',
    'aria-label': 'Add keyframe at the playhead time',
    text: 'Add keyframe',
    on: { click: () => addKeyframe() },
  });

  const errorEl = el('p', {
    class: 'af-hint af-hint--error',
    role: 'status',
    'aria-live': 'polite',
    hidden: true,
  });

  const tableHost = el('div', { class: 'af-keyframes__table' });

  const rootEl = el(
    'div',
    { class: 'af-keyframes' },
    el(
      'div',
      { class: 'af-keyframes__header' },
      el('div', { class: 'af-keyframes__heading' }, titleEl, metaEl),
      addButton,
    ),
    el('p', {
      class: 'af-hint',
      text: 'Easings attach to the arriving keyframe, so each curve shapes the move into it.',
    }),
    errorEl,
    tableHost,
  );

  target.appendChild(rootEl);

  const columns = [
    { key: 't', label: 'Time', width: '5.5rem', render: (value, row) => timeInput(row) },
    { key: 'value', label: 'Value', render: (value, row) => valueInput(row) },
    { key: 'easing', label: 'Easing', width: '9rem', render: (value, row) => easingSelect(row) },
    { key: 'actions', label: '', width: '4.5rem', render: (value, row) => deleteButton(row) },
  ];

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function clearError() {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }

  function emitChange() {
    if (!onChange || !state.source) return;
    const next = deepClone(state.source);
    next[state.field] = deepClone(state.keys);
    onChange(next);
  }

  function ensureTable(emptyText) {
    if (tableApi && tableEmpty === emptyText) return tableApi;
    if (tableApi) tableApi.unmount();
    tableApi = mountTable(tableHost, { columns, rows: [], empty: emptyText });
    tableEmpty = emptyText;
    return tableApi;
  }

  function timeInput(row) {
    const input = el('input', {
      class: 'af-input af-keyframes__time',
      type: 'number',
      step: 'any',
      min: '0',
      value: String(row.t),
      'aria-label': 'Keyframe ' + (row.index + 1) + ' time in seconds',
      on: { change: () => commitTime(row.index, input) },
    });
    on(input, 'keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        input.blur();
      }
    });
    return input;
  }

  function valueInput(row) {
    const numeric = isNumericValue(row.value);
    const input = el('input', {
      class: 'af-input af-keyframes__value',
      type: numeric ? 'number' : 'text',
      step: numeric ? 'any' : null,
      value: row.value == null ? (numeric ? '0' : '') : String(row.value),
      'aria-label': 'Keyframe ' + (row.index + 1) + ' value',
      on: { change: () => commitValue(row.index, input, numeric) },
    });
    on(input, 'keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        input.blur();
      }
    });
    return input;
  }

  function easingSelect(row) {
    const select = el('select', {
      class: 'af-select af-keyframes__easing',
      'aria-label': 'Keyframe ' + (row.index + 1) + ' easing',
      on: { change: () => commitEasing(row.index, select) },
    });
    select.replaceChildren(
      ...EASINGS.map((name) => el('option', { value: name, text: easingLabel(name) })),
    );
    select.value = EASINGS.includes(row.easing) ? row.easing : 'linear';
    return select;
  }

  function deleteButton(row) {
    return el('button', {
      class: 'af-keyframes__delete',
      type: 'button',
      text: 'Remove',
      'aria-label': 'Delete keyframe at ' + fmtDuration(row.t),
      on: { click: () => removeKeyframe(row.index) },
    });
  }

  function restore(input, previous, message) {
    input.value = String(previous);
    showError(message);
  }

  function commitTime(index, input) {
    const key = state.keys[index];
    if (!key) return;
    const t = toNumber(input.value.trim());
    if (!Number.isFinite(t)) {
      restore(input, key.t, 'Time must be a number.');
      return;
    }
    if (t < 0) {
      restore(input, key.t, 'Time cannot be negative.');
      return;
    }
    const clash = state.keys.some(
      (other, i) => i !== index && Math.abs(other.t - t) < TIME_EPSILON,
    );
    if (clash) {
      restore(input, key.t, 'A keyframe already exists at ' + fmtDuration(t) + '.');
      return;
    }
    clearError();
    input.value = String(t);
    if (key.t === t) return;
    key.t = t;
    sortByTime(state.keys);
    emitChange();
    render();
  }

  function commitValue(index, input, numeric) {
    const key = state.keys[index];
    if (!key) return;
    if (numeric) {
      const value = toNumber(input.value.trim());
      if (!Number.isFinite(value)) {
        restore(input, key.value == null ? 0 : key.value, 'Value must be a number.');
        return;
      }
      clearError();
      if (key.value === value) return;
      key.value = value;
    } else {
      const text = input.value.trim();
      if (!text) {
        restore(input, key.value == null ? '' : key.value, 'Value cannot be empty.');
        return;
      }
      clearError();
      if (key.value === text) return;
      key.value = text;
    }
    emitChange();
  }

  function commitEasing(index, select) {
    const key = state.keys[index];
    if (!key) return;
    if (!EASINGS.includes(select.value)) {
      select.value = key.easing;
      showError('That easing is not supported.');
      return;
    }
    clearError();
    if (key.easing === select.value) return;
    key.easing = select.value;
    emitChange();
  }

  function removeKeyframe(index) {
    const key = state.keys[index];
    if (!key) return;
    state.keys.splice(index, 1);
    clearError();
    emitChange();
    render();
  }

  function sampleValue(t) {
    const ordered = state.keys.slice().sort((a, b) => a.t - b.t);
    let value = ordered.length ? ordered[0].value : 0;
    let easing = 'linear';
    for (const key of ordered) {
      if (key.t > t) break;
      value = key.value;
      easing = key.easing;
    }
    return { value: deepClone(value), easing };
  }

  function addKeyframe() {
    if (!state.source) return;
    const raw = toNumber(getTime());
    const t = Number.isFinite(raw) && raw > 0 ? round3(raw) : 0;
    if (state.keys.some((key) => Math.abs(key.t - t) < TIME_EPSILON)) {
      showError('A keyframe already exists at ' + fmtDuration(t) + '.');
      return;
    }
    const sample = sampleValue(t);
    state.keys.push({ t, value: sample.value, easing: sample.easing });
    sortByTime(state.keys);
    clearError();
    emitChange();
    render();
  }

  function render() {
    const hasTrack = Boolean(state.source);
    const keys = state.keys;
    titleEl.textContent = hasTrack ? trackTitle(state.source) : 'Keyframes';
    if (hasTrack && keys.length) {
      const span = keys.reduce((max, key) => Math.max(max, key.t), 0);
      const count = keys.length === 1 ? '1 key' : fmtNum(keys.length) + ' keys';
      metaEl.textContent = count + ' · ' + fmtDuration(span);
    } else {
      metaEl.textContent = '';
    }
    addButton.disabled = !hasTrack;

    const api = ensureTable(hasTrack ? EMPTY_KEYS : EMPTY_NO_TRACK);
    api.setRows(
      hasTrack
        ? keys.map((key, index) => ({
            index,
            t: key.t,
            value: key.value,
            easing: key.easing,
          }))
        : [],
    );
  }

  function setTrack(track) {
    const source = track && typeof track === 'object' ? deepClone(track) : null;
    let field = 'keys';
    if (source) {
      if (Array.isArray(source.keys)) field = 'keys';
      else if (Array.isArray(source.keyframes)) field = 'keyframes';
    }
    const list = source && Array.isArray(source[field]) ? source[field] : [];
    state.source = source;
    state.field = field;
    state.keys = sortByTime(list.map(normalizeKey));
    clearError();
    render();
  }

  function unmount() {
    if (tableApi) {
      tableApi.unmount();
      tableApi = null;
    }
    clear(rootEl);
    if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
  }

  render();

  return { unmount, setTrack };
}
