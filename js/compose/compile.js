// Block-graph compiler and scene validator (contract §7.4, §8.1).
//
// This module is the browser-side twin of `animforge.compiler` + `animforge.scene`:
// the studio needs to compile and explain errors without a round trip, and the result
// has to be indistinguishable from what the server would accept. The graph is treated
// as read-only input; every structure built here is new.

const SHAPE_PREFIX = 'shape.';
const SHAPES = ['rect', 'ellipse', 'polygon', 'line', 'mesh3d', 'image'];
const TRACK_TYPE = 'anim.track';
const KEYFRAME_TYPE = 'anim.keyframe';

const MIN_SIZE = 8;
const MAX_SIZE = 8192;
const MIN_FPS = 1;
const MAX_FPS = 240;
const MAX_DURATION = 3600;

// These tables mirror `scene.ANIMATABLE` and `easing.EASINGS`. They live here rather
// than behind an import so the compiler has no dependency on the editor's catalog and
// can never disagree with the engine about what a property or easing is called.
const ANIMATABLE = new Set([
  'x', 'y', 'opacity', 'rotation', 'scale', 'radius',
  'w', 'h', 'rx', 'ry', 'width', 'x1', 'y1', 'x2', 'y2', 'color',
  'rotX', 'rotY', 'rotZ', 'size',
]);
const EASINGS = new Set([
  'linear', 'ease_in', 'ease_out', 'ease_in_out', 'cubic_in', 'cubic_out',
  'cubic_in_out', 'expo_out', 'back_out', 'elastic_out', 'bounce_out', 'step',
  'smoothstep',
]);

// Engine defaults per shape; only used for validation, never copied into a layer.
const LAYER_DEFAULTS = {
  rect: { radius: 0, rotation: 0, opacity: 1 },
  ellipse: { rotation: 0, opacity: 1 },
  polygon: { rotation: 0, opacity: 1, scale: 1 },
  line: { rotation: 0, opacity: 1 },
  mesh3d: { rotation: 0, opacity: 1, scale: 1, shape: 'cube', size: 220, rotX: 0, rotY: 0, rotZ: 0 },
  image: { rotation: 0, opacity: 1, scale: 1, w: 640, h: 360 },
};

const REQUIRED_GEOMETRY = {
  rect: ['w', 'h'],
  ellipse: ['rx', 'ry'],
  polygon: ['points'],
  line: ['x1', 'y1', 'x2', 'y2'],
  mesh3d: [],
  image: ['w', 'h', 'src'],
};

// Keys the engine reads structurally rather than as static style properties.
const LAYER_META_KEYS = new Set(['type', 'name', 'z', 'tracks', 'easing', 'keyframes']);

class CompileFailure extends Error {
  constructor(message, node) {
    super(message);
    this.name = 'CompileFailure';
    this.node = node;
  }
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

// Coerce a JSON-ish value to a finite number, or null. Booleans are rejected (true is
// not a timeline position) but numeric strings are accepted because form fields hand
// the inspector text.
function toNumber(value) {
  if (typeof value === 'boolean' || value == null) return null;
  let result;
  if (typeof value === 'number') {
    result = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    result = Number(value);
  } else {
    return null;
  }
  return Number.isFinite(result) ? result : null;
}

function repr(value) {
  return typeof value === 'string' ? `'${value}'` : String(value);
}

function propertyName(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text || null;
}

function paramsOf(node) {
  return isObject(node.params) ? node.params : {};
}

function shapeKind(type) {
  if (typeof type === 'string' && type.startsWith(SHAPE_PREFIX)) {
    const kind = type.slice(SHAPE_PREFIX.length);
    return SHAPES.includes(kind) ? kind : null;
  }
  return null;
}

// Params are copied out of the graph, so deep-copy composite values (points lists) to
// keep the compiled scene independent of the graph the editor keeps mutating.
function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (isObject(value)) {
    const copy = {};
    for (const key of Object.keys(value)) copy[key] = cloneValue(value[key]);
    return copy;
  }
  return value;
}

function collectKeyframes(keyNodes, defaultEasing) {
  const keys = [];
  const issues = [];
  for (const node of keyNodes) {
    const params = paramsOf(node);
    const t = toNumber(params.t);
    if (t === null) {
      issues.push({ node: node.id ?? null, message: "keyframe 't' must be a number" });
      continue;
    }
    if (params.value == null) {
      issues.push({ node: node.id ?? null, message: "keyframe needs a 'value'" });
      continue;
    }
    const easing = params.easing || defaultEasing || 'linear';
    if (typeof easing !== 'string' || !EASINGS.has(easing)) {
      issues.push({ node: node.id ?? null, message: `unknown easing ${repr(easing)}` });
      continue;
    }
    keys.push({ t, value: params.value, easing });
  }
  keys.sort((a, b) => a.t - b.t);
  return { keys, issues };
}

// Resolve which keyframes feed which shape property, without judging the result.
// Mirrors `compiler.resolve_tracks`: attachments are ordered by shape node, then
// track node, then first keyframe so diagnostics stay stable.
function resolveTracks(graph) {
  const empty = { attachments: [], orphanTracks: [], orphanKeyframes: [] };
  if (!isObject(graph)) return empty;

  const rawNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const rawEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const nodes = rawNodes.filter(isObject);
  const edges = rawEdges.filter(isObject);

  const index = new Map();
  const order = new Map();
  nodes.forEach((node, position) => {
    const id = node.id;
    if (id == null || index.has(id)) return;
    index.set(id, node);
    order.set(id, position);
  });

  const trackKeys = new Map();
  const trackShapes = new Map();
  const direct = [];

  const pushUnique = (map, key, value) => {
    const bucket = map.get(key);
    if (!bucket) {
      map.set(key, [value]);
      return;
    }
    if (!bucket.includes(value)) bucket.push(value);
  };

  for (const edge of edges) {
    const source = index.get(edge.from);
    const target = index.get(edge.to);
    if (!source || !target) continue;
    const sourceId = source.id;
    const targetId = target.id;
    if (shapeKind(target.type) !== null) {
      if (source.type === KEYFRAME_TYPE) {
        const prop = propertyName(paramsOf(source).property);
        let group = direct.find((g) => g.shape === targetId && g.property === prop);
        if (!group) {
          group = { shape: targetId, property: prop, keyframes: [] };
          direct.push(group);
        }
        if (!group.keyframes.includes(sourceId)) group.keyframes.push(sourceId);
      } else if (source.type === TRACK_TYPE) {
        pushUnique(trackShapes, sourceId, targetId);
      }
    } else if (target.type === TRACK_TYPE && source.type === KEYFRAME_TYPE) {
      pushUnique(trackKeys, targetId, sourceId);
    }
  }

  const attachments = [];
  const shapeIds = [...index.keys()].filter((id) => shapeKind(index.get(id).type) !== null);
  shapeIds.sort((a, b) => order.get(a) - order.get(b));
  for (const shapeId of shapeIds) {
    const trackIds = [...trackShapes.keys()].filter((id) => trackShapes.get(id).includes(shapeId));
    trackIds.sort((a, b) => order.get(a) - order.get(b));
    for (const trackId of trackIds) {
      attachments.push({
        shape: shapeId,
        node: trackId,
        property: propertyName(paramsOf(index.get(trackId)).property),
        keyframes: [...(trackKeys.get(trackId) || [])],
      });
    }
    const groups = direct
      .map((group, position) => ({ group, position }))
      .filter((entry) => entry.group.shape === shapeId)
      .sort((a, b) => (order.get(a.group.keyframes[0]) - order.get(b.group.keyframes[0]))
        || (a.position - b.position));
    for (const entry of groups) {
      attachments.push({
        shape: shapeId,
        node: null,
        property: entry.group.property,
        keyframes: [...entry.group.keyframes],
      });
    }
  }

  const usedTracks = new Set();
  const usedKeys = new Set();
  for (const attachment of attachments) {
    if (attachment.node !== null) usedTracks.add(attachment.node);
    for (const keyId of attachment.keyframes) usedKeys.add(keyId);
  }
  const orderedIds = (predicate) => [...index.entries()]
    .filter(([id, node]) => predicate(id, node))
    .map(([id]) => id)
    .sort((a, b) => order.get(a) - order.get(b));

  return {
    attachments,
    orphanTracks: orderedIds((id, node) => node.type === TRACK_TYPE && !usedTracks.has(id)),
    orphanKeyframes: orderedIds((id, node) => node.type === KEYFRAME_TYPE && !usedKeys.has(id)),
  };
}

function metadataProblems(meta) {
  const problems = [];
  for (const key of ['width', 'height']) {
    if (!hasOwn(meta, key)) continue;
    const size = toNumber(meta[key]);
    if (size === null) {
      problems.push(`scene ${key} must be a number`);
      continue;
    }
    const whole = Math.trunc(size);
    if (whole < MIN_SIZE || whole > MAX_SIZE) {
      problems.push(`scene ${key} must be between ${MIN_SIZE} and ${MAX_SIZE}`);
    }
  }
  if (hasOwn(meta, 'fps')) {
    const fps = toNumber(meta.fps);
    if (fps === null) problems.push('scene fps must be a number');
    else if (fps < MIN_FPS || fps > MAX_FPS) {
      problems.push(`scene fps must be between ${MIN_FPS} and ${MAX_FPS}`);
    }
  }
  if (hasOwn(meta, 'duration')) {
    const duration = toNumber(meta.duration);
    if (duration === null) problems.push('scene duration must be a number');
    else if (!(duration > 0 && duration <= MAX_DURATION)) {
      problems.push(`scene duration must be in (0, ${MAX_DURATION}] seconds`);
    }
  }
  return problems;
}

// One `shape.*` node becomes one layer (rule 2): name and z are hoisted out of params
// and the rest is carried through as static geometry and style, with nulls dropped so
// an untouched inspector field does not shadow an engine default.
function shapeLayer(node, position) {
  const nodeId = node.id ?? null;
  const rawParams = node.params;
  const params = rawParams == null ? {} : rawParams;
  if (!isObject(params)) throw new CompileFailure('params must be an object', nodeId);

  const layer = { type: shapeKind(node.type) };
  const name = params.name;
  layer.name = typeof name === 'string' && name ? name : nodeId;

  if (params.z == null) {
    layer.z = position;
  } else {
    const z = toNumber(params.z);
    if (z === null) throw new CompileFailure('z must be a number', nodeId);
    layer.z = z;
  }

  for (const key of Object.keys(params)) {
    if (key === 'name' || key === 'z') continue;
    const value = params[key];
    if (value == null) continue;
    layer[key] = cloneValue(value);
  }
  return layer;
}

export function compileGraph(graph) {
  const errors = [];
  const warnings = [];
  const fail = (node, message) => errors.push({ node: node ?? null, message });

  let nodes = [];
  let meta = {};
  if (!isObject(graph)) {
    fail(null, 'graph must be an object');
  } else {
    let rawNodes = graph.nodes;
    if (rawNodes == null) rawNodes = [];
    if (!Array.isArray(rawNodes)) {
      fail(null, 'graph nodes must be a list');
      rawNodes = [];
    }
    nodes = rawNodes.filter(isObject);
    if (nodes.length !== rawNodes.length) fail(null, 'graph nodes must be objects');

    let rawMeta = graph.scene;
    if (rawMeta == null) rawMeta = {};
    if (!isObject(rawMeta)) {
      fail(null, 'graph scene must be an object');
      rawMeta = {};
    }
    meta = rawMeta;

    if (graph.edges != null && !Array.isArray(graph.edges)) {
      fail(null, 'graph edges must be a list');
    }
  }

  for (const problem of metadataProblems(meta)) fail(null, problem);

  const byId = new Map();
  for (const node of nodes) {
    const id = node.id;
    if (id != null && !byId.has(id)) byId.set(id, node);
  }

  const layers = [];
  const layerByShape = new Map();
  nodes.forEach((node, position) => {
    if (shapeKind(node.type) === null) return;
    try {
      const layer = shapeLayer(node, position);
      layers.push(layer);
      if (node.id != null) layerByShape.set(node.id, layer);
    } catch (err) {
      if (!(err instanceof CompileFailure)) throw err;
      fail(err.node ?? node.id ?? null, err.message);
    }
  });

  const resolved = resolveTracks(graph);
  const taken = new Map();

  for (const attachment of resolved.attachments) {
    const layer = layerByShape.get(attachment.shape);
    if (!layer) continue;
    const trackId = attachment.node;
    const prop = attachment.property;
    const keyNodes = attachment.keyframes
      .filter((id) => byId.has(id))
      .map((id) => byId.get(id));

    let defaultEasing = 'linear';
    if (trackId !== null) {
      const trackParams = paramsOf(byId.get(trackId) || {});
      const rawEasing = trackParams.easing;
      if (rawEasing != null && rawEasing !== '') {
        if (typeof rawEasing !== 'string' || !EASINGS.has(rawEasing)) {
          fail(trackId, `unknown easing ${repr(rawEasing)}`);
          continue;
        }
        defaultEasing = rawEasing;
      }
      if (prop === null) {
        fail(trackId, "track needs a 'property'");
        continue;
      }
      if (keyNodes.length === 0) {
        warnings.push(`node ${trackId}: track ${repr(prop)} has no keyframes and was dropped`);
        continue;
      }
    } else if (prop === null) {
      for (const keyNode of keyNodes) {
        fail(keyNode.id ?? null, "keyframe needs a 'property' when connected directly to a shape");
      }
      continue;
    }

    const blame = trackId !== null ? trackId : (keyNodes[0] ? keyNodes[0].id ?? null : null);

    if (!ANIMATABLE.has(prop)) {
      fail(blame, `property ${repr(prop)} is not animatable`);
      continue;
    }
    let used = taken.get(attachment.shape);
    if (!used) {
      used = new Set();
      taken.set(attachment.shape, used);
    }
    if (used.has(prop)) {
      fail(blame, `property ${repr(prop)} already has a track on this layer`);
      continue;
    }
    used.add(prop);

    const usable = [];
    for (const keyNode of keyNodes) {
      const own = propertyName(paramsOf(keyNode).property);
      if (trackId !== null && own !== null && own !== prop) {
        fail(keyNode.id ?? null,
          `keyframe property ${repr(own)} does not match track property ${repr(prop)}`);
        continue;
      }
      usable.push(keyNode);
    }

    const { keys, issues } = collectKeyframes(usable, defaultEasing);
    for (const issue of issues) fail(issue.node, issue.message);
    if (keys.length === 0) continue;
    if (!isObject(layer.tracks)) layer.tracks = {};
    layer.tracks[prop] = keys;
  }

  for (const id of resolved.orphanTracks) {
    warnings.push(`node ${id}: track is not connected to any shape`);
  }
  for (const id of resolved.orphanKeyframes) {
    warnings.push(`node ${id}: keyframe is not connected to any shape`);
  }

  const scene = { ...meta, layers };
  if (!scene.name) scene.name = 'scene';

  const problems = sceneProblems(scene);
  if (problems.length > 0) fail(null, `scene is invalid: ${problems[0].message}`);

  const ok = errors.length === 0;
  return { ok, scene: ok ? scene : null, errors, warnings };
}

function colorProblem(value, label) {
  if (typeof value === 'string') {
    let hex = value.trim().replace(/^#+/, '');
    if (hex.length === 3 || hex.length === 4) {
      hex = hex.split('').map((char) => char + char).join('');
    }
    if (hex.length === 6) hex += 'ff';
    if (hex.length === 8 && /^[0-9a-fA-F]{8}$/.test(hex)) return null;
    return `${label} must be #rgb, #rrggbb or #rrggbbaa, got ${repr(value)}`;
  }
  if (Array.isArray(value) && (value.length === 3 || value.length === 4)) {
    if (value.every((channel) => typeof channel === 'number' && Number.isFinite(channel))) {
      return null;
    }
  }
  return `${label} must be [r,g,b] / [r,g,b,a] (0-255) or a hex string, got ${repr(value)}`;
}

function validateLayer(layer, index, add) {
  const path = `layers[${index}]`;
  if (!isObject(layer)) {
    add(path, `layer ${index} must be an object`);
    return;
  }

  const type = layer.type ?? 'rect';
  if (!SHAPES.includes(type)) {
    const names = [...SHAPES].sort().join(', ');
    add(`${path}.type`, `layer ${index}: unknown type ${repr(type)} (use ${names})`);
    return;
  }
  const name = layer.name || `${type}_${index}`;

  const z = toNumber(layer.z === undefined ? index : layer.z);
  if (z === null) add(`${path}.z`, `layer ${name}: z must be a number`);

  if (layer.easing) {
    if (typeof layer.easing !== 'string' || !EASINGS.has(layer.easing)) {
      add(`${path}.easing`, `layer ${name}: unknown easing ${repr(layer.easing)}`);
    }
  }

  const props = {};
  for (const key of Object.keys(layer)) {
    if (LAYER_META_KEYS.has(key)) continue;
    props[key] = layer[key];
  }
  const merged = { ...LAYER_DEFAULTS[type], ...props };
  if (hasOwn(merged, 'color')) {
    const problem = colorProblem(merged.color, `layer ${name} color`);
    if (problem) add(`${path}.color`, problem);
  }

  const tracks = {};
  if (layer.tracks != null) {
    if (!isObject(layer.tracks)) {
      add(`${path}.tracks`, `layer ${name}: tracks must be an object`);
    } else {
      Object.assign(tracks, layer.tracks);
    }
  }
  if (layer.keyframes != null) {
    if (!isObject(layer.keyframes)) {
      add(`${path}.keyframes`, `layer ${name}: keyframes must be an object`);
    } else {
      for (const prop of Object.keys(layer.keyframes)) {
        if (hasOwn(tracks, prop)) {
          add(`${path}.keyframes.${prop}`,
            `layer ${name}: property ${repr(prop)} given as both tracks and keyframes`);
          continue;
        }
        tracks[prop] = layer.keyframes[prop];
      }
    }
  }

  for (const prop of Object.keys(tracks)) {
    const trackPath = `${path}.tracks.${prop}`;
    if (!ANIMATABLE.has(prop)) {
      add(trackPath, `layer ${name}: property ${repr(prop)} is not animatable`);
      continue;
    }
    const track = tracks[prop];
    if (!Array.isArray(track)) {
      add(trackPath, `layer ${name}: track ${repr(prop)} must be a list`);
      continue;
    }
    track.forEach((key, keyIndex) => {
      const keyPath = `${trackPath}[${keyIndex}]`;
      if (!isObject(key) || !hasOwn(key, 't') || !hasOwn(key, 'value')) {
        add(keyPath, `layer ${name}: each keyframe in ${repr(prop)} needs 't' and 'value'`);
        return;
      }
      if (toNumber(key.t) === null) {
        add(`${keyPath}.t`, `layer ${name}: keyframe t in ${repr(prop)} must be a number`);
      }
      if (key.easing != null && key.easing !== '') {
        if (typeof key.easing !== 'string' || !EASINGS.has(key.easing)) {
          add(`${keyPath}.easing`, `layer ${name}: unknown easing ${repr(key.easing)}`);
        }
      }
    });
  }

  for (const field of REQUIRED_GEOMETRY[type]) {
    if (field === 'points') {
      const points = merged.points;
      if (!Array.isArray(points) || points.length < 3) {
        add(`${path}.points`, `layer ${name}: polygon needs 'points' with 3+ [x,y] pairs`);
      }
    } else if (!hasOwn(merged, field)) {
      add(`${path}.${field}`, `layer ${name}: ${type} layer needs ${repr(field)}`);
    }
  }
}

// Collect every engine-level complaint about a scene, in the order `Scene` would hit
// them, so the compiler can report the first one like the backend does.
function sceneProblems(scene) {
  const errors = [];
  const add = (path, message) => errors.push({ path, message });
  if (!isObject(scene)) {
    add('', 'scene must be a JSON object');
    return errors;
  }

  const width = scene.width === undefined ? 1920 : scene.width;
  const height = scene.height === undefined ? 1080 : scene.height;
  for (const [key, value] of [['width', width], ['height', height]]) {
    const size = toNumber(value);
    if (size === null) {
      add(key, `scene ${key} must be a number`);
      continue;
    }
    const whole = Math.trunc(size);
    if (whole < MIN_SIZE || whole > MAX_SIZE) {
      add(key, `${key} must be between ${MIN_SIZE} and ${MAX_SIZE}`);
    }
  }

  const fps = toNumber(scene.fps === undefined ? 30 : scene.fps);
  if (fps === null) add('fps', 'fps must be a number');
  else if (fps < MIN_FPS || fps > MAX_FPS) {
    add('fps', `fps must be between ${MIN_FPS} and ${MAX_FPS}`);
  }

  const duration = toNumber(scene.duration === undefined ? 3 : scene.duration);
  if (duration === null) add('duration', 'duration must be a number');
  else if (!(duration > 0 && duration <= MAX_DURATION)) {
    add('duration', `duration must be in (0, ${MAX_DURATION}] seconds`);
  }

  const background = colorProblem(
    scene.background === undefined ? [0, 0, 0, 255] : scene.background,
    'background',
  );
  if (background) add('background', background);

  if (!Array.isArray(scene.layers) || scene.layers.length === 0) {
    add('layers', "scene needs a non-empty 'layers' list");
    return errors;
  }
  scene.layers.forEach((layer, index) => validateLayer(layer, index, add));
  return errors;
}

export function validateScene(scene) {
  const errors = sceneProblems(scene);
  return { ok: errors.length === 0, errors };
}
