/* Resizable pane splitter. Sizes are percentages of the split container, so they
   survive container resizes without any resize listener. */

import { el, on } from '../core/dom.js';

const MIN_PERCENT = 10;
const MAX_PERCENT = 90;
const KEY_STEP = 2;
const EPSILON = 1e-6;

function clampValue(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

/* Push a clamped set of sizes onto a fixed total without breaking the min/max
   bounds. Spreads the residual over every pane that still has headroom. */
function fitSum(values, total) {
  const out = values.slice();
  for (let pass = 0; pass < 24; pass += 1) {
    const sum = out.reduce((acc, value) => acc + value, 0);
    const diff = total - sum;
    if (Math.abs(diff) < EPSILON) break;
    const movable = [];
    out.forEach((value, index) => {
      if (diff > 0 ? value < MAX_PERCENT : value > MIN_PERCENT) movable.push(index);
    });
    if (!movable.length) break;
    const share = diff / movable.length;
    for (const index of movable) {
      out[index] = clampValue(out[index] + share, MIN_PERCENT, MAX_PERCENT);
    }
  }
  return out;
}

function normalizeSizes(sizes, count) {
  const even = 100 / count;
  const values = [];
  for (let index = 0; index < count; index += 1) {
    const raw = sizes && typeof sizes.length === 'number' ? Number(sizes[index]) : NaN;
    values.push(Number.isFinite(raw) && raw > 0 ? raw : NaN);
  }
  if (values.some((value) => Number.isNaN(value))) return new Array(count).fill(even);
  let next = values.map((value) => clampValue(value, MIN_PERCENT, MAX_PERCENT));
  /* Scale towards 100 a few times; clamping in between keeps every pane legal. */
  for (let pass = 0; pass < 8; pass += 1) {
    const sum = next.reduce((acc, value) => acc + value, 0);
    if (!sum || Math.abs(sum - 100) < EPSILON) break;
    const factor = 100 / sum;
    next = next.map((value) => clampValue(value * factor, MIN_PERCENT, MAX_PERCENT));
  }
  return fitSum(next, 100);
}

function percentText(value) {
  return `${Math.round(value * 100) / 100}%`;
}

function resolvePane(source) {
  const node = typeof source === 'function' ? source() : source;
  return node instanceof Node ? node : null;
}

export function mount(container, opts = {}) {
  if (!container) throw new Error('split.mount requires a container element');
  const sources = Array.isArray(opts.panes) ? opts.panes.slice(0, 3) : [];
  if (sources.length < 2) throw new Error('split.mount requires 2 or 3 panes');

  const direction = opts.direction === 'vertical' ? 'vertical' : 'horizontal';
  const horizontal = direction === 'horizontal';
  const count = sources.length;

  const rootEl = el('div', { class: `af-split af-split--${direction}` });
  const panes = [];
  const handles = [];
  const disposers = [];
  const captures = new Set();
  let sizes = normalizeSizes(null, count);

  function writePane(index) {
    const pane = panes[index];
    if (pane) pane.style.flexBasis = percentText(sizes[index]);
  }

  function writeHandle(index) {
    const handle = handles[index];
    if (handle) handle.setAttribute('aria-valuenow', String(Math.round(sizes[index])));
  }

  function writeAll() {
    for (let index = 0; index < count; index += 1) {
      writePane(index);
      writeHandle(index);
    }
  }

  /* Move the boundary after pane `index`, keeping both neighbours inside 10..90. */
  function resizePair(index, wanted) {
    const pairSum = sizes[index] + sizes[index + 1];
    const upper = Math.min(MAX_PERCENT, pairSum - MIN_PERCENT);
    const next = clampValue(wanted, MIN_PERCENT, upper);
    if (Math.abs(next - sizes[index]) < EPSILON) return;
    sizes[index] = next;
    sizes[index + 1] = pairSum - next;
    writePane(index);
    writePane(index + 1);
    writeHandle(index);
  }

  function endDrag(handle, pointerId) {
    captures.delete(pointerId);
    if (handle.hasPointerCapture && handle.hasPointerCapture(pointerId)) {
      handle.releasePointerCapture(pointerId);
    }
  }

  function createHandle(index) {
    const handle = el('div', {
      class: 'af-split__handle',
      role: 'separator',
      'aria-orientation': horizontal ? 'vertical' : 'horizontal',
      'aria-label': `Resize pane ${index + 1}`,
      'aria-valuemin': String(MIN_PERCENT),
      'aria-valuemax': String(MAX_PERCENT),
      tabindex: '0',
      style: {
        flex: '0 0 auto',
        cursor: horizontal ? 'col-resize' : 'row-resize',
        touchAction: 'none',
      },
    });
    let drag = null;

    disposers.push(on(handle, 'pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      handle.focus();
      const first = panes[index].getBoundingClientRect();
      const second = panes[index + 1].getBoundingClientRect();
      const pairPx = horizontal ? first.width + second.width : first.height + second.height;
      if (!pairPx) return;
      drag = {
        pointerId: event.pointerId,
        start: horizontal ? event.clientX : event.clientY,
        pairPx,
        from: sizes[index],
        pairSum: sizes[index] + sizes[index + 1],
      };
      captures.add(event.pointerId);
      if (handle.setPointerCapture) handle.setPointerCapture(event.pointerId);
    }));

    disposers.push(on(handle, 'pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.preventDefault();
      const point = horizontal ? event.clientX : event.clientY;
      const deltaPercent = ((point - drag.start) / drag.pairPx) * 100;
      resizePair(index, clampValue(drag.from + deltaPercent, MIN_PERCENT, drag.pairSum - MIN_PERCENT));
    }));

    const stop = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag = null;
      endDrag(handle, event.pointerId);
    };
    disposers.push(on(handle, 'pointerup', stop));
    disposers.push(on(handle, 'pointercancel', stop));
    disposers.push(on(handle, 'lostpointercapture', (event) => {
      if (drag && event.pointerId === drag.pointerId) drag = null;
      captures.delete(event.pointerId);
    }));

    disposers.push(on(handle, 'keydown', (event) => {
      const key = event.key;
      const decrease = horizontal ? 'ArrowLeft' : 'ArrowUp';
      const increase = horizontal ? 'ArrowRight' : 'ArrowDown';
      const pairSum = sizes[index] + sizes[index + 1];
      if (key === decrease) {
        resizePair(index, sizes[index] - KEY_STEP);
      } else if (key === increase) {
        resizePair(index, sizes[index] + KEY_STEP);
      } else if (key === 'Home') {
        resizePair(index, clampValue(MIN_PERCENT, MIN_PERCENT, pairSum - MIN_PERCENT));
      } else if (key === 'End') {
        resizePair(index, clampValue(pairSum - MIN_PERCENT, MIN_PERCENT, MAX_PERCENT));
      } else {
        return;
      }
      event.preventDefault();
    }));

    return handle;
  }

  for (let index = 0; index < count; index += 1) {
    const pane = el('div', {
      class: 'af-split__pane',
      style: { flexGrow: '0', flexShrink: '1', minWidth: '0', minHeight: '0' },
    });
    const content = resolvePane(sources[index]);
    if (content) pane.appendChild(content);
    panes.push(pane);
    rootEl.appendChild(pane);
    if (index < count - 1) {
      const handle = createHandle(index);
      handles.push(handle);
      rootEl.appendChild(handle);
    }
  }

  writeAll();
  container.appendChild(rootEl);

  function setSizes(next) {
    sizes = normalizeSizes(next, count);
    writeAll();
  }

  function unmount() {
    for (const dispose of disposers) dispose();
    disposers.length = 0;
    for (const pointerId of captures) {
      for (const handle of handles) {
        if (handle.hasPointerCapture && handle.hasPointerCapture(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
      }
    }
    captures.clear();
    rootEl.remove();
    panes.length = 0;
    handles.length = 0;
  }

  return { unmount, setSizes };
}
