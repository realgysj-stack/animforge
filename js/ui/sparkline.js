/* Compact trend line. Geometry is authored in a 100x100 viewBox and stretched to the
   box with preserveAspectRatio="none", so the stroke uses non-scaling-stroke to keep
   its weight. Labels live in HTML siblings because text inside a non-uniformly scaled
   SVG would be stretched with it. */

import { clear, el, svg } from '../core/dom.js';
import { clamp, fmtNum } from '../core/format.js';

const VIEW = 100;
const PAD = 6;
/* Half-width, in viewBox units, of the dash drawn for a sample with no neighbours. */
const TICK = 1.5;

/* Presentation attributes are fallbacks so the line is visible before components.css
   lands; a stylesheet rule overrides all of them with token colours. */
const LINE_ATTRS = {
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.5',
  'vector-effect': 'non-scaling-stroke',
  'stroke-linejoin': 'round',
  'stroke-linecap': 'round',
};

/* Only real numbers and numeric strings count as samples: Number(null) and Number('')
   are 0, which would invent a trough that the data never had. */
function toNumbers(values) {
  if (!Array.isArray(values)) return [];
  return values.map((value) => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    return NaN;
  });
}

function fmtValue(value) {
  if (!Number.isFinite(value)) return '—';
  const digits = Number.isInteger(value) ? 0 : 2;
  return fmtNum(value, digits);
}

function finiteStats(numbers) {
  const finite = numbers.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return null;
  let min = finite[0];
  let max = finite[0];
  for (const value of finite) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return {
    min,
    max,
    first: finite[0],
    last: finite[finite.length - 1],
    count: finite.length,
  };
}

function describe(stats, total, prefix) {
  const name = prefix ? String(prefix) : 'Sparkline';
  if (!stats) return `${name}: no data`;
  const noun = total === 1 ? 'point' : 'points';
  return `${name}: ${stats.count} of ${total} ${noun}, first ${fmtValue(stats.first)}, `
    + `last ${fmtValue(stats.last)}, min ${fmtValue(stats.min)}, max ${fmtValue(stats.max)}`;
}

/* Splits points into runs of defined values so missing samples become gaps instead of
   straight lines across the hole. */
function segments(numbers) {
  const runs = [];
  let run = [];
  numbers.forEach((value, index) => {
    if (Number.isFinite(value)) {
      run.push({ index, value });
      return;
    }
    if (run.length) runs.push(run);
    run = [];
  });
  if (run.length) runs.push(run);
  return runs;
}

function xAt(index, total) {
  if (total <= 1) return 0;
  return (index / (total - 1)) * VIEW;
}

function yAt(value, stats) {
  if (!stats || stats.max === stats.min) return VIEW / 2;
  const ratio = (value - stats.min) / (stats.max - stats.min);
  return VIEW - PAD - clamp(ratio, 0, 1) * (VIEW - PAD * 2);
}

function polyPoints(run, stats, total) {
  return run.map(({ index, value }) => `${xAt(index, total).toFixed(2)},${yAt(value, stats).toFixed(2)}`).join(' ');
}

function areaPath(run, stats, total) {
  if (run.length < 2) return '';
  const first = run[0];
  const last = run[run.length - 1];
  const head = `${xAt(first.index, total).toFixed(2)},${VIEW}`;
  const tail = `${xAt(last.index, total).toFixed(2)},${VIEW}`;
  return `M${head} L${polyPoints(run, stats, total).replace(/ /g, ' L')} L${tail} Z`;
}

export function mount(root, opts = {}) {
  if (!root) throw new Error('sparkline.mount needs an element');
  const options = opts || {};
  const fill = options.fill === true;
  const showLabel = options.label === true;
  const labelPrefix = typeof options.label === 'string' ? options.label : '';
  const width = Number.isFinite(Number(options.width)) && Number(options.width) > 0
    ? Number(options.width)
    : 120;
  const height = Number.isFinite(Number(options.height)) && Number(options.height) > 0
    ? Number(options.height)
    : 32;

  const line = svg('svg', {
    class: 'af-spark',
    viewBox: `0 0 ${VIEW} ${VIEW}`,
    preserveAspectRatio: 'none',
    role: 'img',
    width: String(width),
    height: String(height),
    style: { display: 'block', width: '100%', height: '100%' },
  });

  // Inline placement keeps the overlay readable even before components.css loads;
  // pointer-events stays off so the labels never block the chart's container.
  const labelStyle = { position: 'absolute', right: '0', pointerEvents: 'none' };
  const maxLabel = el('span', {
    class: 'af-spark__label af-spark__label--max',
    style: { ...labelStyle, top: '0' },
  });
  const minLabel = el('span', {
    class: 'af-spark__label af-spark__label--min',
    style: { ...labelStyle, bottom: '0' },
  });

  const wrap = el('div', {
    class: 'af-spark-wrap',
    style: { position: 'relative', display: 'block', width: '100%', height: `${height}px` },
  }, line);
  if (showLabel) wrap.append(maxLabel, minLabel);

  function render(values) {
    const numbers = toNumbers(values);
    const total = numbers.length;
    const stats = finiteStats(numbers);
    const runs = stats ? segments(numbers) : [];
    clear(line);

    if (total === 1 && stats) {
      // A lone sample has no slope, so it reads as a level line across the box.
      const level = yAt(numbers[0], stats).toFixed(2);
      line.append(svg('polyline', {
        class: 'af-spark__line',
        ...LINE_ATTRS,
        points: `0,${level} ${VIEW},${level}`,
      }));
    }

    for (const run of runs) {
      if (run.length < 2) {
        // A sample marooned between gaps still needs to be visible.
        if (total > 1) {
          const { index, value } = run[0];
          const x = xAt(index, total);
          const y = yAt(value, stats).toFixed(2);
          const lo = Math.max(0, x - TICK).toFixed(2);
          const hi = Math.min(VIEW, x + TICK).toFixed(2);
          line.append(svg('polyline', { class: 'af-spark__line', ...LINE_ATTRS, points: `${lo},${y} ${hi},${y}` }));
        }
        continue;
      }
      if (fill) {
        line.append(svg('path', {
          class: 'af-spark__area',
          d: areaPath(run, stats, total),
          // Presentation attributes are fallbacks; components.css sets the real tokens.
          fill: 'currentColor',
          opacity: '0.18',
        }));
      }
      line.append(svg('polyline', { class: 'af-spark__line', ...LINE_ATTRS, points: polyPoints(run, stats, total) }));
    }

    line.setAttribute('aria-label', describe(stats, total, labelPrefix));

    if (showLabel) {
      maxLabel.textContent = stats ? `max ${fmtValue(stats.max)}` : '';
      minLabel.textContent = stats ? `min ${fmtValue(stats.min)}` : '';
    }
  }

  clear(root);
  root.append(wrap);
  render(options.values);

  return {
    unmount() {
      wrap.remove();
    },
    setValues(values) {
      render(values);
    },
  };
}
