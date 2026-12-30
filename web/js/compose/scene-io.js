/**
 * Scene/graph interchange: file download and upload, plus the two conversions
 * between AnimForge scene JSON and the block graph the studio edits.
 *
 * The graph is the editable source of truth in the composer, so importing a
 * scene has to produce a graph that compiles back to the same animation. The
 * converter therefore writes every value it needs explicitly (z order, layer
 * easing, effective keyframe easing) instead of relying on compiler defaults,
 * and wires keyframes straight to shapes rather than inventing track nodes.
 */
import { compileGraph } from './compile.js';

const MAX_JSON_BYTES = 8 * 1024 * 1024;
const JSON_INDENT = 2;

const SHAPE_TYPES = new Set(['rect', 'ellipse', 'polygon', 'line', 'mesh3d', 'image']);
const LAYER_META_KEYS = new Set(['type', 'name', 'z', 'tracks', 'keyframes', 'easing']);

// Canvas geometry for a converted graph: one column per animated property with
// the shape node to the right of its keyframes, one horizontal band per layer.
const COLUMN_W = 260;
const ROW_H = 96;
const BAND_GAP = 48;

const SHAPE_INPUT = 'keyframes';
const KEYFRAME_OUTPUT = 'out';

/**
 * Save a value as pretty-printed JSON through a temporary Blob URL.
 * Returns false when there is no document to download from (e.g. node, worker).
 */
export function downloadJson(name, obj) {
  const text = JSON.stringify(obj, null, JSON_INDENT);
  if (typeof document === 'undefined' || typeof Blob === 'undefined') {
    return false;
  }
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = String(name);
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return true;
}

/**
 * Read a File (or Blob) as JSON. Rejects with an Error that can be shown to the
 * user when the file is too big or does not parse; the browser's own parse
 * message is kept because it names the offending position.
 */
export async function readJsonFile(file) {
  if (!file || typeof file !== 'object' || typeof file.text !== 'function') {
    throw new Error('Choose a JSON file to import.');
  }
  if (typeof file.size === 'number' && file.size > MAX_JSON_BYTES) {
    throw new Error('That file is larger than 8 MB, which is more than a scene should need.');
  }
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    const label = file.name ? `"${file.name}"` : 'the file';
    throw new Error(`Could not parse ${label} as JSON: ${err.message}`);
  }
}

/**
 * Compile a graph and hand back the scene, or throw the first compile message.
 * Callers show that message next to the graph, so it stays short and verbatim.
 */
export function sceneFromGraph(graph) {
  const result = compileGraph(graph);
  if (result && result.ok) {
    return result.scene;
  }
  const errors = result && Array.isArray(result.errors) ? result.errors : [];
  const first = errors.find((err) => err && typeof err.message === 'string' && err.message);
  throw new Error(first ? first.message : 'The graph could not be compiled.');
}

/** Lowercase identifier fragment; empty when nothing usable is left. */
function slug(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Deterministic id that stays readable and never repeats inside one graph. */
function uniqueId(base, used) {
  const root = base || 'node';
  let candidate = root;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${root}-${n}`;
    n += 1;
  }
  used.add(candidate);
  return candidate;
}

/** Track keys of a layer, accepting the legacy `keyframes` spelling too. */
function layerTracks(layer) {
  const tracks = [];
  const seen = new Set();
  const sources = [layer.tracks, layer.keyframes];
  for (const source of sources) {
    if (!source || typeof source !== 'object') {
      continue;
    }
    for (const prop of Object.keys(source)) {
      if (seen.has(prop)) {
        continue;
      }
      seen.add(prop);
      tracks.push([prop, source[prop]]);
    }
  }
  return tracks;
}

/** Numeric time for a keyframe, or NaN when the scene is malformed. */
function keyframeTime(key) {
  const t = key == null ? NaN : Number(key.t);
  return Number.isFinite(t) ? t : NaN;
}

/**
 * Convert scene JSON into an equivalent block graph.
 *
 * One shape node per layer carries the static properties, and each keyframe is
 * its own `anim.keyframe` node wired directly into the shape's `keyframes` port,
 * which the compiler groups into an implicit track by property. Ids derive from
 * the layer name, property and keyframe index, so converting the same scene
 * twice yields the same graph.
 */
export function graphFromScene(scene) {
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
    throw new Error('Scene must be a JSON object.');
  }
  if (!Array.isArray(scene.layers)) {
    throw new Error('Scene needs a "layers" list.');
  }

  const meta = {};
  for (const key of Object.keys(scene)) {
    if (key !== 'layers') {
      meta[key] = scene[key];
    }
  }

  const nodes = [];
  const edges = [];
  const used = new Set();
  let bandY = 0;

  scene.layers.forEach((layer, index) => {
    if (!layer || typeof layer !== 'object' || Array.isArray(layer)) {
      throw new Error(`Layer ${index} must be an object.`);
    }
    const type = layer.type || 'rect';
    if (!SHAPE_TYPES.has(type)) {
      throw new Error(`Layer ${index} has unknown type "${type}".`);
    }
    const name = typeof layer.name === 'string' && layer.name ? layer.name : '';
    const label = name || `${type}_${index}`;
    const layerEasing = typeof layer.easing === 'string' ? layer.easing : '';

    const params = {};
    if (name) {
      params.name = name;
    }
    const z = Number(layer.z);
    params.z = Number.isFinite(z) ? z : index;
    if (layerEasing) {
      params.easing = layerEasing;
    }
    for (const key of Object.keys(layer)) {
      if (!LAYER_META_KEYS.has(key)) {
        params[key] = layer[key];
      }
    }

    const tracks = layerTracks(layer);
    for (const [prop, keys] of tracks) {
      if (!Array.isArray(keys)) {
        throw new Error(`Layer "${label}" has a "${prop}" track that is not a list.`);
      }
      keys.forEach((key, i) => {
        if (!key || typeof key !== 'object' || Number.isNaN(keyframeTime(key))) {
          throw new Error(`Layer "${label}" keyframe ${i} on "${prop}" needs a numeric "t".`);
        }
        if (!Object.prototype.hasOwnProperty.call(key, 'value')) {
          throw new Error(`Layer "${label}" keyframe ${i} on "${prop}" needs a "value".`);
        }
      });
    }

    const rowCount = tracks.reduce((max, entry) => Math.max(max, entry[1].length), 1);
    const shapeId = uniqueId(slug(label) || `${type}-${index}`, used);
    const shapeX = tracks.length * COLUMN_W;
    const shapeY = bandY + Math.floor(((rowCount - 1) * ROW_H) / 2);

    nodes.push({ id: shapeId, type: `shape.${type}`, x: shapeX, y: shapeY, params });

    tracks.forEach(([prop, keys], column) => {
      keys.forEach((key, row) => {
        const keyId = uniqueId(`${shapeId}-${slug(prop) || 'prop'}-${row}`, used);
        const kfParams = { property: prop, t: key.t, value: key.value };
        // An omitted easing inherits the layer's; spelling it out keeps the
        // animation identical even though the compiler defaults to linear.
        const easing = typeof key.easing === 'string' && key.easing
          ? key.easing
          : (layerEasing && layerEasing !== 'linear' ? layerEasing : '');
        if (easing) {
          kfParams.easing = easing;
        }
        nodes.push({
          id: keyId,
          type: 'anim.keyframe',
          x: column * COLUMN_W,
          y: bandY + row * ROW_H,
          params: kfParams,
        });
        edges.push({
          id: `e-${keyId}`,
          from: keyId,
          fromPort: KEYFRAME_OUTPUT,
          to: shapeId,
          toPort: SHAPE_INPUT,
        });
      });
    });

    bandY += rowCount * ROW_H + BAND_GAP;
  });

  return { version: 1, scene: meta, nodes, edges };
}

function rect(id, x, y, params) {
  return { id, type: 'shape.rect', x, y, params };
}

function ellipse(id, x, y, params) {
  return { id, type: 'shape.ellipse', x, y, params };
}

function polygon(id, x, y, params) {
  return { id, type: 'shape.polygon', x, y, params };
}

function line(id, x, y, params) {
  return { id, type: 'shape.line', x, y, params };
}

function keyframe(id, x, y, params) {
  return { id, type: 'anim.keyframe', x, y, params };
}

function wire(id, from, to) {
  return { id, from, fromPort: KEYFRAME_OUTPUT, to, toPort: SHAPE_INPUT };
}

const titleCardGraph = {
  version: 1,
  scene: {
    name: 'title_card',
    width: 1280,
    height: 720,
    fps: 30,
    duration: 3,
    background: '#0b0f14',
  },
  nodes: [
    keyframe('title-card-y-0', 60, 60, { property: 'y', t: 0, value: 340, easing: 'back_out' }),
    keyframe('title-card-y-1', 60, 156, { property: 'y', t: 0.9, value: 300 }),
    keyframe('title-card-opacity-0', 320, 60, { property: 'opacity', t: 0, value: 0 }),
    keyframe('title-card-opacity-1', 320, 156, { property: 'opacity', t: 0.6, value: 1, easing: 'cubic_out' }),
    keyframe('title-rule-w-0', 60, 300, { property: 'w', t: 0.2, value: 0, easing: 'ease_out' }),
    keyframe('title-rule-w-1', 60, 396, { property: 'w', t: 1.2, value: 420 }),
    rect('title-card', 580, 108, {
      name: 'card',
      x: 640,
      y: 300,
      w: 520,
      h: 180,
      radius: 28,
      color: '#161b22',
      z: 1,
    }),
    rect('title-rule', 580, 348, {
      name: 'rule',
      x: 640,
      y: 470,
      w: 420,
      h: 8,
      radius: 4,
      color: '#3ddc97',
      z: 0,
    }),
  ],
  edges: [
    wire('e-title-card-y-0', 'title-card-y-0', 'title-card'),
    wire('e-title-card-y-1', 'title-card-y-1', 'title-card'),
    wire('e-title-card-opacity-0', 'title-card-opacity-0', 'title-card'),
    wire('e-title-card-opacity-1', 'title-card-opacity-1', 'title-card'),
    wire('e-title-rule-w-0', 'title-rule-w-0', 'title-rule'),
    wire('e-title-rule-w-1', 'title-rule-w-1', 'title-rule'),
  ],
};

const spinnerGraph = {
  version: 1,
  scene: {
    name: 'spinner',
    width: 512,
    height: 512,
    fps: 60,
    duration: 2,
    background: '#101218',
  },
  nodes: [
    keyframe('spin-arc-rotation-0', 60, 40, { property: 'rotation', t: 0, value: 0, easing: 'linear' }),
    keyframe('spin-arc-rotation-1', 60, 136, { property: 'rotation', t: 2, value: 720 }),
    keyframe('spin-hub-scale-0', 60, 280, { property: 'scale', t: 0, value: 0.8, easing: 'ease_in_out' }),
    keyframe('spin-hub-scale-1', 60, 376, { property: 'scale', t: 1, value: 1 }),
    ellipse('spin-track', 560, 88, {
      name: 'track',
      x: 256,
      y: 256,
      rx: 140,
      ry: 140,
      color: [255, 255, 255, 22],
      z: 0,
    }),
    polygon('spin-arc', 560, 220, {
      name: 'arc',
      x: 256,
      y: 256,
      points: [[0, -130], [46, -122], [26, -110], [0, -104], [-26, -110], [-46, -122]],
      color: '#3ddc97',
      z: 1,
    }),
    ellipse('spin-hub', 560, 352, {
      name: 'hub',
      x: 256,
      y: 256,
      rx: 34,
      ry: 34,
      color: '#101218',
      z: 2,
    }),
  ],
  edges: [
    wire('e-spin-arc-rotation-0', 'spin-arc-rotation-0', 'spin-arc'),
    wire('e-spin-arc-rotation-1', 'spin-arc-rotation-1', 'spin-arc'),
    wire('e-spin-hub-scale-0', 'spin-hub-scale-0', 'spin-hub'),
    wire('e-spin-hub-scale-1', 'spin-hub-scale-1', 'spin-hub'),
  ],
};

const barChartGraph = {
  version: 1,
  scene: {
    name: 'bars',
    width: 960,
    height: 540,
    fps: 30,
    duration: 4,
    background: '#0b0f14',
  },
  nodes: [
    keyframe('bars-1-y-0', 60, 40, { property: 'y', t: 0.1, value: 450, easing: 'cubic_out' }),
    keyframe('bars-1-y-1', 60, 136, { property: 'y', t: 0.9, value: 400 }),
    keyframe('bars-1-h-0', 320, 40, { property: 'h', t: 0.1, value: 0 }),
    keyframe('bars-1-h-1', 320, 136, { property: 'h', t: 0.9, value: 100 }),
    keyframe('bars-2-y-0', 60, 280, { property: 'y', t: 0.3, value: 450, easing: 'cubic_out' }),
    keyframe('bars-2-y-1', 60, 376, { property: 'y', t: 1.1, value: 330 }),
    keyframe('bars-2-h-0', 320, 280, { property: 'h', t: 0.3, value: 0 }),
    keyframe('bars-2-h-1', 320, 376, { property: 'h', t: 1.1, value: 240 }),
    line('bars-axis', 580, 48, {
      name: 'axis',
      x: 0,
      y: 0,
      x1: 120,
      y1: 450,
      x2: 840,
      y2: 450,
      width: 2,
      color: '#30363d',
      z: 0,
    }),
    rect('bars-bar1', 580, 208, {
      name: 'bar1',
      x: 200,
      y: 400,
      w: 80,
      h: 40,
      radius: 8,
      color: '#3ddc97',
      z: 1,
    }),
    rect('bars-bar2', 580, 328, {
      name: 'bar2',
      x: 340,
      y: 330,
      w: 80,
      h: 40,
      radius: 8,
      color: '#58a6ff',
      z: 2,
    }),
  ],
  edges: [
    wire('e-bars-1-y-0', 'bars-1-y-0', 'bars-bar1'),
    wire('e-bars-1-y-1', 'bars-1-y-1', 'bars-bar1'),
    wire('e-bars-1-h-0', 'bars-1-h-0', 'bars-bar1'),
    wire('e-bars-1-h-1', 'bars-1-h-1', 'bars-bar1'),
    wire('e-bars-2-y-0', 'bars-2-y-0', 'bars-bar2'),
    wire('e-bars-2-y-1', 'bars-2-y-1', 'bars-bar2'),
    wire('e-bars-2-h-0', 'bars-2-h-0', 'bars-bar2'),
    wire('e-bars-2-h-1', 'bars-2-h-1', 'bars-bar2'),
  ],
};

/** Starter graphs offered by the composer's example menu. */
export const EXAMPLES = [
  {
    id: 'title_card',
    label: 'Title card',
    description: 'A card that rises into place while its accent rule grows from nothing.',
    graph: titleCardGraph,
  },
  {
    id: 'spinner',
    label: 'Spinner',
    description: 'A rotating arc over a dim ring, with a hub that eases up to full size.',
    graph: spinnerGraph,
  },
  {
    id: 'bar_chart',
    label: 'Bar chart',
    description: 'Two bars that grow out of a baseline after the axis is already in place.',
    graph: barChartGraph,
  },
];
