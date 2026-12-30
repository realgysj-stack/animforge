/* Inline SVG icon set. Every glyph is authored here so no assets are fetched. */

import { svg } from './dom.js';

const STROKE_WIDTH = 1.6;
const DEFAULT_SIZE = 20;

export const ICON_NAMES = [
  'play',
  'pause',
  'stop',
  'plus',
  'minus',
  'trash',
  'download',
  'upload',
  'settings',
  'film',
  'code',
  'blocks',
  'layers',
  'clock',
  'check',
  'x',
  'alert',
  'info',
  'chevron-right',
  'chevron-down',
  'zoom-in',
  'zoom-out',
  'fit',
  'undo',
  'redo',
  'copy',
  'external',
  'spark',
  'cpu',
  'gpu',
  'file',
];

/*
 * Each glyph is a list of [tag, attrs] pairs drawn on the shared 24x24 grid.
 * Shapes inherit the stroked defaults from the root <svg>; anything meant to be
 * solid opts out explicitly with fill/stroke overrides.
 */
const GLYPHS = {
  play: [['polygon', { points: '8.5 5.5 19 12 8.5 18.5' }]],

  pause: [
    ['path', { d: 'M9.5 5.5v13' }],
    ['path', { d: 'M14.5 5.5v13' }],
  ],

  stop: [['rect', { x: 6, y: 6, width: 12, height: 12, rx: 2 }]],

  plus: [
    ['path', { d: 'M12 5.5v13' }],
    ['path', { d: 'M5.5 12h13' }],
  ],

  minus: [['path', { d: 'M5.5 12h13' }]],

  trash: [
    ['path', { d: 'M4 7h16' }],
    ['path', { d: 'M9.5 7V5.2h5V7' }],
    ['path', { d: 'M6.6 7l.9 12.3h9l.9-12.3' }],
    ['path', { d: 'M10.5 10.8v5.2' }],
    ['path', { d: 'M13.5 10.8v5.2' }],
  ],

  download: [
    ['path', { d: 'M12 4v11.5' }],
    ['path', { d: 'M7.8 11.4L12 15.6l4.2-4.2' }],
    ['path', { d: 'M4.8 19.2h14.4' }],
  ],

  upload: [
    ['path', { d: 'M12 16.5V5' }],
    ['path', { d: 'M7.8 8.7L12 4.5l4.2 4.2' }],
    ['path', { d: 'M4.8 19.2h14.4' }],
  ],

  settings: [
    ['circle', { cx: 12, cy: 12, r: 3.2 }],
    ['path', { d: 'M17.5 12h2.3' }],
    ['path', { d: 'M15.9 8.1l1.6-1.6' }],
    ['path', { d: 'M12 6.5V4.2' }],
    ['path', { d: 'M8.1 8.1L6.5 6.5' }],
    ['path', { d: 'M6.5 12H4.2' }],
    ['path', { d: 'M8.1 15.9l-1.6 1.6' }],
    ['path', { d: 'M12 17.5v2.3' }],
    ['path', { d: 'M15.9 15.9l1.6 1.6' }],
  ],

  film: [
    ['rect', { x: 3.5, y: 5.5, width: 17, height: 13, rx: 2 }],
    ['path', { d: 'M8.2 5.5v13' }],
    ['path', { d: 'M15.8 5.5v13' }],
  ],

  code: [
    ['path', { d: 'M9 8L5 12l4 4' }],
    ['path', { d: 'M15 8l4 4-4 4' }],
  ],

  blocks: [
    ['rect', { x: 3.8, y: 3.8, width: 7, height: 7, rx: 1.6 }],
    ['rect', { x: 13.2, y: 3.8, width: 7, height: 7, rx: 1.6 }],
    ['rect', { x: 3.8, y: 13.2, width: 7, height: 7, rx: 1.6 }],
    ['rect', { x: 13.2, y: 13.2, width: 7, height: 7, rx: 1.6 }],
  ],

  layers: [
    ['path', { d: 'M12 3.5l8.5 4.7-8.5 4.7L3.5 8.2 12 3.5z' }],
    ['path', { d: 'M3.5 12.4L12 17l8.5-4.6' }],
    ['path', { d: 'M3.5 16.3L12 21l8.5-4.7' }],
  ],

  clock: [
    ['circle', { cx: 12, cy: 12, r: 8.2 }],
    ['path', { d: 'M12 7.2v5.2l3.4 2.1' }],
  ],

  check: [['path', { d: 'M5 12.4l4.6 4.6L19 7.2' }]],

  x: [
    ['path', { d: 'M6.2 6.2l11.6 11.6' }],
    ['path', { d: 'M17.8 6.2L6.2 17.8' }],
  ],

  alert: [
    ['path', { d: 'M12 4.2l9.2 15.4H2.8L12 4.2z' }],
    ['path', { d: 'M12 9.6v4.6' }],
    ['circle', { cx: 12, cy: 17.1, r: 0.85, fill: 'currentColor', stroke: 'none' }],
  ],

  info: [
    ['circle', { cx: 12, cy: 12, r: 8.4 }],
    ['path', { d: 'M12 11.2v5.6' }],
    ['circle', { cx: 12, cy: 7.9, r: 0.85, fill: 'currentColor', stroke: 'none' }],
  ],

  'chevron-right': [['path', { d: 'M9.6 5.8l6.2 6.2-6.2 6.2' }]],

  'chevron-down': [['path', { d: 'M5.8 9.6l6.2 6.2 6.2-6.2' }]],

  'zoom-in': [
    ['circle', { cx: 10.6, cy: 10.6, r: 6.4 }],
    ['path', { d: 'M15.4 15.4l5 5' }],
    ['path', { d: 'M10.6 7.6v6' }],
    ['path', { d: 'M7.6 10.6h6' }],
  ],

  'zoom-out': [
    ['circle', { cx: 10.6, cy: 10.6, r: 6.4 }],
    ['path', { d: 'M15.4 15.4l5 5' }],
    ['path', { d: 'M7.6 10.6h6' }],
  ],

  fit: [
    ['path', { d: 'M9.2 4H4v5.2' }],
    ['path', { d: 'M14.8 4H20v5.2' }],
    ['path', { d: 'M20 14.8V20h-5.2' }],
    ['path', { d: 'M4 14.8V20h5.2' }],
  ],

  undo: [
    ['path', { d: 'M9 5.6L4.5 10L9 14.4' }],
    ['path', { d: 'M4.5 10h9.8a4.6 4.6 0 0 1 0 9.2H9.6' }],
  ],

  redo: [
    ['path', { d: 'M15 5.6L19.5 10L15 14.4' }],
    ['path', { d: 'M19.5 10H9.7a4.6 4.6 0 0 0 0 9.2h4.7' }],
  ],

  copy: [
    ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
    ['path', { d: 'M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3' }],
  ],

  external: [
    ['path', { d: 'M14 4h6v6' }],
    ['path', { d: 'M20 4l-8.2 8.2' }],
    ['path', { d: 'M18 14.2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.8' }],
  ],

  spark: [
    ['path', { d: 'M11 3.8l1.5 5.1 5.1 1.5-5.1 1.5L11 17l-1.5-5.1L4.4 10.4l5.1-1.5L11 3.8z' }],
    ['path', { d: 'M17.6 15.4l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4z' }],
  ],

  cpu: [
    ['rect', { x: 6.4, y: 6.4, width: 11.2, height: 11.2, rx: 2 }],
    ['rect', { x: 10, y: 10, width: 4, height: 4, rx: 1 }],
    ['path', { d: 'M12 3v3.4' }],
    ['path', { d: 'M12 17.6V21' }],
    ['path', { d: 'M3 12h3.4' }],
    ['path', { d: 'M17.6 12H21' }],
  ],

  gpu: [
    ['rect', { x: 2.8, y: 6.8, width: 18.4, height: 10.4, rx: 2 }],
    ['circle', { cx: 8.6, cy: 12, r: 2.5 }],
    ['circle', { cx: 15.4, cy: 12, r: 2.5 }],
    ['path', { d: 'M2.8 20h6' }],
  ],

  file: [
    ['path', { d: 'M13.8 3.6H7.4a2 2 0 0 0-2 2v12.8a2 2 0 0 0 2 2h9.2a2 2 0 0 0 2-2V8.4l-4.8-4.8z' }],
    ['path', { d: 'M13.8 3.6v4.8h4.8' }],
  ],
};

const FALLBACK_GLYPH = [['circle', { cx: 12, cy: 12, r: 3.4, fill: 'currentColor', stroke: 'none' }]];

const warnedNames = new Set();

function normalizeSize(size) {
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) return `${size}px`;
  if (typeof size === 'string' && size.trim()) return size;
  return `${DEFAULT_SIZE}px`;
}

function glyphFor(name) {
  if (Object.prototype.hasOwnProperty.call(GLYPHS, name)) return GLYPHS[name];
  if (!warnedNames.has(name)) {
    warnedNames.add(name);
    console.warn(`icons: unknown icon "${String(name)}", using fallback`);
  }
  return FALLBACK_GLYPH;
}

export function icon(name, size = DEFAULT_SIZE) {
  const dimension = normalizeSize(size);
  const root = svg('svg', {
    class: 'af-icon',
    viewBox: '0 0 24 24',
    width: dimension,
    height: dimension,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': STROKE_WIDTH,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  for (const [tag, attrs] of glyphFor(name)) root.appendChild(svg(tag, attrs));
  return root;
}
