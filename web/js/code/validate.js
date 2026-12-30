/* Client-side mirror of `animforge.scene` validation.
 *
 * The engine is the authority (see `src/animforge/scene.py`); this module exists
 * so the studio can show every problem in a scene before a render is attempted.
 * Unlike the Python model, which raises on the first fault, validation here
 * collects all errors so one edit round trip fixes as much as possible.
 */

export const SHAPE_TYPES = ['rect', 'ellipse', 'polygon', 'line', 'mesh3d', 'image'];

export const ANIMATABLE_PROPERTIES = [
  'x', 'y', 'opacity', 'rotation', 'scale', 'radius',
  'w', 'h', 'rx', 'ry', 'width', 'x1', 'y1', 'x2', 'y2', 'color',
  'rotX', 'rotY', 'rotZ', 'size',
];

export const EASING_NAMES = [
  'linear', 'ease_in', 'ease_out', 'ease_in_out', 'cubic_in', 'cubic_out',
  'cubic_in_out', 'expo_out', 'back_out', 'elastic_out', 'bounce_out',
  'smoothstep', 'step',
];

/* Static geometry every layer type must carry, mirroring `Layer._validate_geometry`. */
export const GEOMETRY_FIELDS = {
  rect: ['w', 'h'],
  ellipse: ['rx', 'ry'],
  polygon: [],
  line: ['x1', 'y1', 'x2', 'y2'],
  mesh3d: [],
  image: ['w', 'h'],
};

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/* Mirrors `_hex_to_rgba` / `_color`: hex with 3, 4, 6 or 8 digits, or an
 * [r, g, b] / [r, g, b, a] numeric array. Returns normalised rgba or null. */
export function parseColor(value) {
  if (typeof value === 'string') {
    const raw = value.trim().replace(/^#/, '');
    const expanded = raw.length === 3 || raw.length === 4
      ? Array.from(raw, (c) => c + c).join('')
      : raw;
    const padded = expanded.length === 6 ? expanded + 'ff' : expanded;
    if (!/^[0-9a-fA-F]{8}$/.test(padded)) return null;
    return [0, 2, 4, 6].map((i) => parseInt(padded.slice(i, i + 2), 16));
  }
  if (Array.isArray(value)) {
    if (value.length !== 3 && value.length !== 4) return null;
    if (!value.every(isNumber)) return null;
    return value.length === 3 ? [...value, 255] : [...value];
  }
  return null;
}

/* A rule's `test` receives the subject for its scope: the scene, a layer, a
 * `{property, keyframes}` track, a keyframe, or a single polygon point. The
 * module brief calls the prose field `description`, §8.2 of the contract calls
 * it `message`, so both names carry the same string. */
function rule(scope, path, description, test, types) {
  const entry = { scope, path, description, message: description, test };
  if (types) entry.types = types;
  return entry;
}

const geometryRules = SHAPE_TYPES.flatMap((type) => GEOMETRY_FIELDS[type].map((field) => rule(
  'layer',
  field,
  `${type} layer needs a numeric '${field}'`,
  (layer) => isNumber(layer[field]),
  [type],
)));

export const SCENE_RULES = [
  rule('scene', 'width', 'width must be an integer between 8 and 8192',
    (scene) => Number.isInteger(scene.width) && scene.width >= 8 && scene.width <= 8192),
  rule('scene', 'height', 'height must be an integer between 8 and 8192',
    (scene) => Number.isInteger(scene.height) && scene.height >= 8 && scene.height <= 8192),
  rule('scene', 'fps', 'fps must be a number between 1 and 240',
    (scene) => isNumber(scene.fps) && scene.fps >= 1 && scene.fps <= 240),
  rule('scene', 'duration', 'duration must be a number greater than 0 and at most 3600 seconds',
    (scene) => isNumber(scene.duration) && scene.duration > 0 && scene.duration <= 3600),
  rule('scene', 'background', 'background must be a hex colour or an [r, g, b] / [r, g, b, a] array',
    (scene) => !hasOwn(scene, 'background') || parseColor(scene.background) !== null),
  rule('scene', 'layers', 'layers must be a non-empty array',
    (scene) => Array.isArray(scene.layers) && scene.layers.length > 0),

  rule('layer', 'type', `type must be one of ${SHAPE_TYPES.join(', ')}`,
    (layer) => layer.type === undefined || SHAPE_TYPES.includes(layer.type)),
  rule('layer', 'easing', `easing must be one of ${EASING_NAMES.join(', ')}`,
    (layer) => !layer.easing || EASING_NAMES.includes(layer.easing)),
  rule('layer', 'color', 'color must be a hex colour or an [r, g, b] / [r, g, b, a] array',
    (layer) => !hasOwn(layer, 'color') || parseColor(layer.color) !== null),
  rule('layer', 'tracks', 'tracks must be an object mapping property names to keyframe lists',
    (layer) => !hasOwn(layer, 'tracks') || layer.tracks === null || isPlainObject(layer.tracks)),
  ...geometryRules,
  rule('layer', 'points', 'polygon needs points with 3 or more [x, y] pairs',
    (layer) => Array.isArray(layer.points) && layer.points.length >= 3,
    ['polygon']),

  rule('point', '', 'point must be an [x, y] pair of numbers',
    (point) => Array.isArray(point) && point.length >= 2 && point.every(isNumber)),

  rule('track', '', `property is not animatable; use one of ${ANIMATABLE_PROPERTIES.join(', ')}`,
    (track) => typeof track.property === 'string' && ANIMATABLE_PROPERTIES.includes(track.property)),
  rule('track', '', 'track must be an array of keyframes',
    (track) => Array.isArray(track.keyframes)),

  rule('keyframe', 't', "keyframe needs a numeric 't'",
    (keyframe) => isPlainObject(keyframe) && isNumber(keyframe.t)),
  rule('keyframe', 'value', "keyframe needs a 'value'",
    (keyframe) => isPlainObject(keyframe) && hasOwn(keyframe, 'value')),
  /* A non-object keyframe is already reported by the two rules above, so this
   * one stays silent for it instead of tripling the noise. */
  rule('keyframe', 'easing', `keyframe easing must be one of ${EASING_NAMES.join(', ')}`,
    (keyframe) => !isPlainObject(keyframe) || !keyframe.easing
      || EASING_NAMES.includes(keyframe.easing)),
];

const BY_SCOPE = SCENE_RULES.reduce((map, entry) => {
  map[entry.scope] = (map[entry.scope] || []).concat(entry);
  return map;
}, {});

function validateLayer(layer, index, fail) {
  const base = `layers[${index}]`;
  if (!isPlainObject(layer)) {
    fail(base, 'layer must be a JSON object');
    return;
  }
  const type = layer.type === undefined ? 'rect' : layer.type;
  const geometry = SHAPE_TYPES.includes(type) ? type : null;
  for (const entry of BY_SCOPE.layer || []) {
    if (entry.types && !entry.types.includes(geometry)) continue;
    if (!entry.test(layer)) fail(`${base}.${entry.path}`, entry.message);
  }
  if (geometry === 'polygon' && Array.isArray(layer.points)) {
    layer.points.forEach((point, i) => {
      for (const entry of BY_SCOPE.point || []) {
        if (!entry.test(point)) fail(`${base}.points[${i}]${entry.path}`, entry.message);
      }
    });
  }
  validateTracks(layer, base, fail);
}

function validateTracks(layer, base, fail) {
  if (!isPlainObject(layer.tracks)) return;
  for (const [property, keyframes] of Object.entries(layer.tracks)) {
    const trackPath = `${base}.tracks.${property}`;
    const track = { property, keyframes };
    for (const entry of BY_SCOPE.track || []) {
      if (!entry.test(track)) fail(`${trackPath}${entry.path}`, entry.message);
    }
    if (!Array.isArray(keyframes)) continue;
    keyframes.forEach((keyframe, i) => {
      const keyframePath = `${trackPath}[${i}]`;
      for (const entry of BY_SCOPE.keyframe || []) {
        const path = entry.path ? `${keyframePath}.${entry.path}` : keyframePath;
        if (!entry.test(keyframe)) fail(path, entry.message);
      }
    });
  }
}

export function validateScene(scene) {
  const errors = [];
  const fail = (path, message) => {
    errors.push({ path, message });
  };

  if (!isPlainObject(scene)) {
    fail('scene', 'scene must be a JSON object');
    return { ok: false, errors };
  }

  for (const entry of BY_SCOPE.scene || []) {
    if (!entry.test(scene)) fail(entry.path, entry.message);
  }

  if (!Array.isArray(scene.layers)) return { ok: false, errors };
  scene.layers.forEach((layer, index) => {
    validateLayer(layer, index, fail);
  });

  return { ok: errors.length === 0, errors };
}
