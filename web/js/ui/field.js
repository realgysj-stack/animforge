/* One labelled form control. Every input shape the studio needs lives here so the
   inspector and settings panels share the same markup and coercion rules. */

import { el, clear, on } from '../core/dom.js';

const KINDS = ['text', 'number', 'int', 'color', 'select', 'checkbox', 'textarea', 'range'];
const COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const DEFAULT_COLOR = '#000000';

// Module-scoped so labels stay unique even when fields are mounted into separate panels.
let fieldSeq = 0;

function toFinite(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function normalizeOptions(options) {
  const list = Array.isArray(options) ? options : [];
  return list.map((opt) => {
    if (opt !== null && typeof opt === 'object') {
      const value = 'value' in opt ? opt.value : opt.label;
      return { value, label: opt.label == null ? String(value) : String(opt.label) };
    }
    return { value: opt, label: String(opt) };
  });
}

function normalizeColor(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!COLOR_RE.test(text)) return null;
  const hex = text.slice(1).toLowerCase();
  // The native colour input only accepts six digits, so shorthand expands here.
  if (hex.length === 3) return '#' + hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  return '#' + hex;
}

function coerceNumber(raw, integer, lo, hi) {
  const text = typeof raw === 'string' ? raw.trim() : raw;
  if (text === '' || text == null || typeof text === 'boolean') return null;
  let value = Number(text);
  if (!Number.isFinite(value)) return null;
  if (integer) value = Math.round(value);
  if (lo !== null && value < lo) value = lo;
  if (hi !== null && value > hi) value = hi;
  return value;
}

export function mount(target, opts = {}) {
  const {
    label = '',
    type = 'text',
    value = null,
    min = null,
    max = null,
    step = null,
    options = [],
    help = '',
    onChange = null,
  } = opts;

  const kind = KINDS.includes(type) ? type : 'text';
  const lo = toFinite(min);
  const hi = toFinite(max);
  const optionList = kind === 'select' ? normalizeOptions(options) : [];
  const notify = typeof onChange === 'function' ? onChange : null;

  fieldSeq += 1;
  const id = 'af-field-' + fieldSeq;
  const helpId = id + '-help';

  const control = buildControl();
  const root = el('div', { class: 'af-field' });
  if (label) root.appendChild(el('label', { class: 'af-field__label', for: id, text: label }));
  if (help) control.setAttribute('aria-describedby', helpId);
  root.appendChild(control);
  if (help) root.appendChild(el('div', { class: 'af-field__help', id: helpId, text: help }));
  target.appendChild(root);

  let current = null;

  const offs = [
    on(control, kind === 'range' ? 'input' : 'change', () => {
      // Range wants live feedback while dragging; the rest commit once the user is done.
      apply(kind === 'checkbox' ? control.checked : control.value, true);
    }),
  ];

  function buildControl() {
    if (kind === 'select') {
      const node = el('select', { class: 'af-select', id });
      node.replaceChildren(
        ...optionList.map((opt) => el('option', { value: String(opt.value), text: opt.label })),
      );
      return node;
    }
    if (kind === 'textarea') return el('textarea', { class: 'af-input', id, rows: 3 });
    if (kind === 'checkbox') return el('input', { class: 'af-checkbox', id, type: 'checkbox' });
    if (kind === 'range') {
      const node = el('input', { class: 'af-range', id, type: 'range' });
      applyLimits(node);
      return node;
    }
    const inputType = kind === 'color' ? 'color' : kind === 'text' ? 'text' : 'number';
    const node = el('input', { class: 'af-input', id, type: inputType });
    if (inputType === 'number') applyLimits(node);
    return node;
  }

  function applyLimits(node) {
    if (lo !== null) node.setAttribute('min', String(lo));
    if (hi !== null) node.setAttribute('max', String(hi));
    if (step === 'any') node.setAttribute('step', 'any');
    else if (toFinite(step) !== null && Number(step) > 0) node.setAttribute('step', String(step));
  }

  function normalize(raw, prev) {
    if (kind === 'checkbox') return { value: Boolean(raw), ok: true };
    if (kind === 'number' || kind === 'int' || kind === 'range') {
      const num = coerceNumber(raw, kind === 'int', lo, hi);
      if (num === null) return { value: prev, ok: false };
      return { value: num, ok: true };
    }
    if (kind === 'color') {
      const base = prev == null ? DEFAULT_COLOR : prev;
      if (raw == null || raw === '') return { value: base, ok: false };
      const color = normalizeColor(raw);
      if (!color) return { value: base, ok: false, invalid: true };
      return { value: color, ok: true };
    }
    if (kind === 'select') {
      const match = optionList.find((opt) => String(opt.value) === String(raw));
      if (match) return { value: match.value, ok: true };
      const previous = optionList.find((opt) => String(opt.value) === String(prev));
      if (previous) return { value: previous.value, ok: false };
      return { value: optionList.length ? optionList[0].value : null, ok: false };
    }
    return { value: raw == null ? '' : String(raw), ok: true };
  }

  function writeControl(next) {
    if (kind === 'checkbox') {
      control.checked = Boolean(next);
      return;
    }
    if (kind === 'select') {
      const match = optionList.find((opt) => String(opt.value) === String(next));
      control.value = match ? String(match.value) : '';
      return;
    }
    control.value = next == null ? '' : String(next);
  }

  function apply(raw, fromUser) {
    const prev = current;
    const result = normalize(raw, prev);
    if (result.invalid) {
      console.warn('field "' + id + '": invalid colour "' + String(raw) + '", keeping ' + String(prev));
    }
    writeControl(result.value);
    if (kind === 'number' || kind === 'int' || kind === 'range') {
      // The browser clamps and steps these controls itself, so trust what it shows.
      const shown = coerceNumber(control.value, kind === 'int', lo, hi);
      current = shown === null ? result.value : shown;
    } else {
      current = result.value;
    }
    if (!fromUser || !result.ok || Object.is(current, prev)) return;
    if (notify) notify(current);
  }

  function setValue(next) {
    apply(next, false);
  }

  function getValue() {
    return current;
  }

  function unmount() {
    for (const off of offs) off();
    offs.length = 0;
    if (root.parentNode) root.parentNode.removeChild(root);
    clear(root);
  }

  apply(value, false);

  return { unmount, setValue, getValue };
}
