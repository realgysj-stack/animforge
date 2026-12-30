/* Range slider bound to a numeric value, with a readable value readout. */

import { el, on, clear } from '../core/dom.js';
import { clamp, fmtNum } from '../core/format.js';

let sliderSeq = 0;

function toNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/* Decimal places implied by the step so snapping and display agree (0.35, not 0.34999). */
function stepDigits(step) {
  const text = String(step);
  const dot = text.indexOf('.');
  if (dot < 0) return 0;
  return Math.min(6, text.length - dot - 1);
}

export function mount(host, opts = {}) {
  const label = opts.label == null ? '' : String(opts.label);
  const unit = opts.unit == null ? '' : String(opts.unit);
  const format = typeof opts.format === 'function' ? opts.format : null;

  const lo = toNumber(opts.min, 0);
  const hiRaw = toNumber(opts.max, 100);
  const hi = hiRaw > lo ? hiRaw : lo + 100;
  const stepRaw = toNumber(opts.step, 1);
  const step = stepRaw > 0 ? stepRaw : 1;
  const digits = stepDigits(step);

  const inputId = 'af-slider-' + (sliderSeq += 1);

  function snap(value) {
    const n = toNumber(value, lo);
    const stepped = lo + Math.round((n - lo) / step) * step;
    const bounded = clamp(Number(stepped.toFixed(digits + 3)), lo, hi);
    return Number(bounded.toFixed(digits));
  }

  function display(value) {
    if (format) return String(format(value));
    return fmtNum(value, digits);
  }

  const valueNode = el('span', { class: 'af-slider__value' });
  const labelNode = el(
    'label',
    { class: 'af-slider__label', for: inputId },
    el('span', { class: 'af-slider__text', text: label }),
    valueNode
  );

  const range = el('input', {
    type: 'range',
    class: 'af-range',
    id: inputId,
    min: String(lo),
    max: String(hi),
    step: String(step),
  });
  range.setAttribute('aria-label', label || 'Value');

  const root = el('div', { class: 'af-slider' }, labelNode, range);

  const disposers = [];

  function paint(value) {
    const text = display(value);
    valueNode.textContent = unit ? text + ' ' + unit : text;
    range.value = String(value);
    range.setAttribute('aria-valuetext', unit ? text + ' ' + unit : text);
  }

  let current = snap(opts.value == null ? lo : opts.value);
  paint(current);

  function emit(handler, value) {
    if (typeof handler === 'function') handler(value);
  }

  disposers.push(
    on(range, 'input', () => {
      const next = snap(range.value);
      // Only report a moved thumb, not a snap back to the same value.
      if (next === current) {
        paint(next);
        return;
      }
      current = next;
      paint(current);
      emit(opts.onChange, current);
    })
  );

  // `change` fires on release, which is when expensive work should start.
  disposers.push(
    on(range, 'change', () => {
      emit(opts.onCommit, current);
    })
  );

  clear(host);
  host.appendChild(root);

  return {
    unmount() {
      for (const dispose of disposers) dispose();
      disposers.length = 0;
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    setValue(value) {
      current = snap(value);
      paint(current);
      return current;
    },
    getValue() {
      return current;
    },
  };
}
