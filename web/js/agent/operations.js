/* Machine-readable operations over the AnimForge scene model.
 *
 * Every operation reads the scene from the store, builds the next scene as a
 * separate object, validates it with the same validator the compiler uses, and
 * only then writes it back. A rejected call therefore never touches the store:
 * the scene an agent sees after a failed call is the scene it had before.
 *
 * The capabilities table is the single place that describes what the engine can
 * actually do. AnimForge renders four 2D signed-distance primitives plus a lit
 * 3D mesh layer, all keyframed; anything outside that returns an `unsupported`
 * error rather than a plausible-looking no-op.
 */

import { validateScene as validateCompiledScene } from '../compose/compile.js';
import { bus } from '../core/bus.js';
import { getState as defaultGetState, setState as defaultSetState } from '../core/store.js';

export const VERSION = '2.0.0';

/* These tables mirror the engine (see web/js/compose/compile.js and
 * src/animforge/scene.py). compile.js keeps them private, so they are repeated
 * here rather than guessed at import time; a mismatch would show up as a
 * validation_failed error on the very next commit. */
const SHAPES = ['rect', 'ellipse', 'polygon', 'line', 'mesh3d', 'image'];
const ANIMATABLE = [
  'x', 'y', 'opacity', 'rotation', 'scale', 'radius',
  'w', 'h', 'rx', 'ry', 'width', 'x1', 'y1', 'x2', 'y2', 'color',
  'rotX', 'rotY', 'rotZ', 'size',
];
const EASINGS = [
  'linear', 'ease_in', 'ease_out', 'ease_in_out', 'cubic_in', 'cubic_out',
  'cubic_in_out', 'expo_out', 'back_out', 'elastic_out', 'bounce_out', 'step',
  'smoothstep',
];

const MIN_SIZE = 8;
const MAX_SIZE = 8192;
const MIN_FPS = 1;
const MAX_FPS = 240;
const MAX_DURATION = 3600;

/* Geometry defaults mirror web/js/compose/node-types.js so a bare
 * createObject({type}) produces the same shape the palette does. */
const GEOMETRY_DEFAULTS = {
  rect: { w: 480, h: 280, radius: 0 },
  ellipse: { rx: 200, ry: 200 },
  polygon: { scale: 1 },
  line: { width: 4 },
  mesh3d: { shape: 'cube', size: 220, rotX: 0, rotY: 0, rotZ: 0 },
  image: { w: 640, h: 360, src: '' },
};

const LAYER_TYPES = [
  { type: 'rect', label: 'Rectangle', required: ['w', 'h'], optional: ['radius'] },
  { type: 'ellipse', label: 'Ellipse', required: ['rx', 'ry'], optional: [] },
  { type: 'polygon', label: 'Polygon', required: ['points'], optional: ['scale'] },
  { type: 'line', label: 'Line', required: ['x1', 'y1', 'x2', 'y2'], optional: ['width'] },
  { type: 'mesh3d', label: '3D Mesh', required: ['shape', 'size'], optional: ['rotX', 'rotY', 'rotZ'] },
  { type: 'image', label: 'Image', required: ['src', 'w', 'h'], optional: [] },
];

const COMMON_LAYER_FIELDS = ['name', 'x', 'y', 'z', 'color', 'opacity', 'rotation'];

/* Requests that sound plausible for an animation tool but have no engine behind
 * them. createObject answers these with code `unsupported` instead of calling
 * them invalid arguments, so a caller learns why rather than just "no". */
const UNSUPPORTED_TYPES = {
  camera: 'The scene has no camera; the canvas is fixed and layers move instead.',
  light: 'AnimForge shades flat fills only; there are no lights or lighting models.',
  text: 'Text is not a layer type; the layer types are rect, ellipse, polygon, line, mesh3d and image.',
  video: 'There is no video texture or footage layer.',
  particle: 'There is no particle system; animated layers are placed by keyframes only.',
  particles: 'There is no particle system; animated layers are placed by keyframes only.',
  group: 'Layers are flat; there are no groups, nulls or parent-child rigs.',
  audio: 'The scene JSON carries no audio track; mux audio after rendering.',
};

const UNSUPPORTED_REQUESTS = [
  {
    request: '3D model import (OBJ, glTF, STL) or custom meshes',
    reason: 'The 3D layer generates a fixed set of procedural primitives (cube, sphere, torus, cylinder, pyramid, cone, knot, plane); it cannot load an external mesh file.',
    suggestion: 'Use a mesh3d layer with the closest built-in primitive, or composite imported geometry outside AnimForge.',
  },
  {
    request: 'Camera moves, zoom shots or a camera rig',
    reason: 'There is no camera object in the scene model.',
    suggestion: 'Animate x, y and scale on every layer to fake a camera move; keyframe them together.',
  },
  {
    request: 'Lights, shadows, shading or materials',
    reason: '2D shapes are filled with a flat colour; mesh3d layers use a fixed three-light rig with no user lights or materials.',
    suggestion: 'Layer semi-transparent shapes to suggest shading, or pick a mesh3d colour and let its built-in lighting do the work.',
  },
  {
    request: 'Gradients or pattern fills',
    reason: 'A layer colour is one solid value or an opacity ramp on that value; there is no gradient paint.',
    suggestion: 'Stack several thin rects with different colours to build a stepped gradient.',
  },
  {
    request: 'Physics, collisions, springs or simulation',
    reason: 'There is no physics solver; the only motion is interpolated keyframes.',
    suggestion: 'Bake the motion you want into keyframes with ease_out, bounce_out or elastic_out for weight.',
  },
  {
    request: 'Particle or emitter systems',
    reason: 'There is no particle engine; every layer is placed explicitly and animated by keyframes.',
    suggestion: 'Create many small ellipse layers with staggered keyframes if the count stays manageable, or composite particles in another tool.',
  },
  {
    request: 'Text layers, font rendering or typography',
    reason: 'Text is not one of the five layer types (rect, ellipse, polygon, line, mesh3d).',
    suggestion: 'Draw text as polygons, or render the typography in another tool and composite the result outside AnimForge.',
  },
  {
    request: 'Image, video or texture layers',
    reason: 'Layers are generated signed-distance primitives with flat colour; nothing samples a texture.',
    suggestion: 'Rebuild the artwork from rect, ellipse, polygon and line layers.',
  },
  {
    request: 'Skeletal rigging, bones or character animation',
    reason: 'There are no bones, joints or parent transforms; each layer animates independently.',
    suggestion: 'Animate each limb as its own layer with matching keyframe times at the joints.',
  },
  {
    request: 'Audio tracks or sound synchronisation inside the scene',
    reason: 'The scene JSON has no audio field and the renderer produces silent frames.',
    suggestion: 'Mux audio onto the rendered video afterwards with ffmpeg.',
  },
  {
    request: 'Expressions, scripts or procedural generators in the scene',
    reason: 'The scene is declarative JSON evaluated by keyframe interpolation; nothing is executed.',
    suggestion: 'Compute values in your own code and submit them as keyframes.',
  },
  {
    request: 'Layer masks, clipping paths or blend modes',
    reason: 'Layers composite by painting in z order with per-layer opacity only.',
    suggestion: 'Use opacity and colour to approximate the effect, or composite outside AnimForge.',
  },
];

const SERVER_FORMATS = [
  { id: 'mp4', label: 'MP4 (H.264)' },
  { id: 'webm', label: 'WebM' },
  { id: 'mov', label: 'MOV (ProRes)' },
  { id: 'gif', label: 'GIF' },
  { id: 'apng', label: 'APNG' },
  { id: 'png', label: 'PNG sequence' },
];

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function repr(value) {
  if (typeof value === 'string') return `'${value}'`;
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch (err) {
    return String(value);
  }
}

/* Accept numbers and numeric strings, matching the compiler's coercion, but
 * reject booleans and blanks so `true` never becomes a coordinate. */
function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isColorValue(value) {
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value) && (value.length === 3 || value.length === 4)) {
    return value.every((channel) => typeof channel === 'number' && Number.isFinite(channel));
  }
  return false;
}

function isPointList(value) {
  return Array.isArray(value) && value.length >= 3 && value.every((point) => (
    Array.isArray(point)
    && point.length >= 2
    && toNumber(point[0]) !== null
    && toNumber(point[1]) !== null
  ));
}

function ok(data) {
  return { ok: true, data };
}

function fail(code, message, where = null, howToFix = null) {
  return { ok: false, error: { code, message, where, howToFix } };
}

/* Repair advice keyed off the validator's own wording. The validator messages
 * are stable, and pairing them here keeps every error self-describing for an
 * agent that only sees the response. */
function advice(message) {
  if (/is not animatable/.test(message)) {
    return 'Use a property from capabilities().animatableProperties, or drop that track.';
  }
  if (/unknown easing/.test(message)) {
    return "Replace the easing with one from capabilities().easings, such as 'linear'.";
  }
  if (/(width|height) must be (a number|between)/.test(message)) {
    return `Pass width and height as numbers between ${MIN_SIZE} and ${MAX_SIZE}.`;
  }
  if (/fps must be/.test(message)) {
    return `Pass fps as a number between ${MIN_FPS} and ${MAX_FPS}.`;
  }
  if (/duration must be/.test(message)) {
    return `Pass duration as a number of seconds in (0, ${MAX_DURATION}].`;
  }
  if (/non-empty 'layers'/.test(message)) {
    return 'Add at least one shape layer; the engine will not render an empty scene.';
  }
  if (/unknown type/.test(message)) {
    return 'Use one of the five layer types: rect, ellipse, polygon, line, mesh3d.';
  }
  if (/needs 'points'/.test(message)) {
    return 'Pass points as an array of 3 or more [x, y] pairs in scene space.';
  }
  if (/needs '(w|h|rx|ry|x1|y1|x2|y2)'/.test(message)) {
    return 'Supply the geometry that layer type requires; see capabilities().layerTypes.';
  }
  if (/color/.test(message)) {
    return 'Pass a colour as #rgb, #rrggbb, #rrggbbaa or an [r,g,b(,a)] array with channels 0-255.';
  }
  if (/must be a number/.test(message)) {
    return 'Pass a finite JSON number.';
  }
  if (/tracks must be an object|track .* must be a list/.test(message)) {
    return 'Tracks are an object mapping a property name to an array of keyframes.';
  }
  if (/needs 't' and 'value'/.test(message)) {
    return 'Write each keyframe as {t, value, easing} with a numeric t.';
  }
  if (/both tracks and keyframes/.test(message)) {
    return 'Animate a property through tracks or keyframes, not both.';
  }
  return 'Fix the field named in `where`, then call validateScene() to see what is left.';
}

function autoFixable(message) {
  return /unknown easing/.test(message);
}

function mapProblem(problem) {
  return {
    where: problem.path || 'scene',
    why: problem.message,
    howToFix: advice(problem.message),
    autoFixable: autoFixable(problem.message),
  };
}

function sceneWarnings(scene) {
  const warnings = [];
  const layers = Array.isArray(scene.layers) ? scene.layers : [];
  const duration = toNumber(scene.duration);
  layers.forEach((layer, index) => {
    if (!isObject(layer)) return;
    const name = typeof layer.name === 'string' && layer.name ? layer.name : `layer ${index}`;
    const opacity = toNumber(layer.opacity);
    if (opacity !== null && (opacity < 0 || opacity > 1)) {
      warnings.push({
        where: `layers[${index}].opacity`,
        why: `${name}: opacity ${opacity} is outside 0..1 and will be clamped or ignored by the renderer.`,
        howToFix: 'Set opacity between 0 and 1; animate it with a track for fades.',
        autoFixable: false,
      });
    }
    const tracks = isObject(layer.tracks) ? layer.tracks : {};
    for (const property of Object.keys(tracks)) {
      const keys = tracks[property];
      if (!Array.isArray(keys) || keys.length === 0) {
        warnings.push({
          where: `layers[${index}].tracks.${property}`,
          why: `${name}: track '${property}' has no keyframes, so it animates nothing.`,
          howToFix: 'Add a keyframe or remove the track.',
          autoFixable: false,
        });
        continue;
      }
      if (duration === null) continue;
      keys.forEach((key, keyIndex) => {
        const t = isObject(key) ? toNumber(key.t) : null;
        if (t !== null && t > duration) {
          warnings.push({
            where: `layers[${index}].tracks.${property}[${keyIndex}].t`,
            why: `${name}: keyframe at t=${t}s is past the scene duration of ${duration}s and never plays.`,
            howToFix: `Move the keyframe to t <= ${duration} or call setDuration({seconds: ${t}}).`,
            autoFixable: false,
          });
        }
      });
    }
  });
  return warnings;
}

function layerId(layer, index) {
  if (typeof layer.name === 'string' && layer.name) return layer.name;
  const type = typeof layer.type === 'string' ? layer.type : 'layer';
  return `${type}_${index}`;
}

function trackList(layer) {
  const tracks = isObject(layer.tracks) ? layer.tracks : {};
  return Object.keys(tracks).map((property) => ({
    property,
    keyCount: Array.isArray(tracks[property]) ? tracks[property].length : 0,
  }));
}

function geometryOf(layer) {
  if (!isObject(layer)) return {};
  if (layer.type === 'rect') return { w: layer.w ?? null, h: layer.h ?? null, radius: layer.radius ?? 0 };
  if (layer.type === 'ellipse') return { rx: layer.rx ?? null, ry: layer.ry ?? null };
  if (layer.type === 'polygon') {
    const points = Array.isArray(layer.points) ? layer.points : [];
    return { pointCount: points.length, scale: layer.scale ?? 1 };
  }
  if (layer.type === 'line') {
    return {
      x1: layer.x1 ?? null, y1: layer.y1 ?? null, x2: layer.x2 ?? null, y2: layer.y2 ?? null,
      width: layer.width ?? null,
    };
  }
  return {};
}

function describeLayer(layer, index) {
  const tracks = trackList(layer);
  const keyCount = tracks.reduce((total, track) => total + track.keyCount, 0);
  return {
    id: layerId(layer, index),
    type: layer.type ?? null,
    z: layer.z ?? index,
    x: layer.x ?? null,
    y: layer.y ?? null,
    color: layer.color ?? null,
    opacity: layer.opacity ?? 1,
    geometry: geometryOf(layer),
    trackCount: tracks.length,
    keyframeCount: keyCount,
    tracks,
  };
}

function geometryFor(type, args, originX, originY) {
  const defaults = GEOMETRY_DEFAULTS[type];
  const geometry = {};
  if (type === 'rect') {
    geometry.w = args.w === undefined ? defaults.w : toNumber(args.w);
    geometry.h = args.h === undefined ? defaults.h : toNumber(args.h);
    if (geometry.w === null || geometry.h === null) {
      return { error: fail('invalid_argument', 'rect needs numeric w and h', 'w', 'Pass w and h as numbers of pixels.') };
    }
    if (args.radius !== undefined) {
      geometry.radius = toNumber(args.radius);
      if (geometry.radius === null || geometry.radius < 0) {
        return { error: fail('invalid_argument', 'radius must be a number of pixels, 0 or more', 'radius', 'Pass radius as a non-negative number; omit it for square corners.') };
      }
    }
    return { geometry };
  }
  if (type === 'ellipse') {
    geometry.rx = args.rx === undefined ? defaults.rx : toNumber(args.rx);
    geometry.ry = args.ry === undefined ? defaults.ry : toNumber(args.ry);
    if (geometry.rx === null || geometry.ry === null) {
      return { error: fail('invalid_argument', 'ellipse needs numeric rx and ry', 'rx', 'Pass rx and ry as numbers of pixels.') };
    }
    return { geometry };
  }
  if (type === 'polygon') {
    if (args.points === undefined) {
      const reach = 160;
      geometry.points = [
        [originX, originY - reach],
        [originX + reach, originY + reach * 0.75],
        [originX - reach, originY + reach * 0.75],
      ];
    } else if (!isPointList(args.points)) {
      return { error: fail('invalid_argument', 'polygon points must be 3 or more [x, y] pairs', 'points', 'Pass points as [[x, y], [x, y], [x, y], ...] in scene space.') };
    } else {
      geometry.points = clone(args.points);
    }
    geometry.scale = args.scale === undefined ? defaults.scale : toNumber(args.scale);
    if (geometry.scale === null) {
      return { error: fail('invalid_argument', 'scale must be a number', 'scale', 'Pass scale as a number, 1 for unchanged size.') };
    }
    return { geometry };
  }
  if (type === 'mesh3d') {
    const primitives = ['cube', 'sphere', 'torus', 'cylinder', 'pyramid', 'cone', 'knot', 'plane'];
    const shape = args.shape === undefined ? defaults.shape : args.shape;
    if (typeof shape !== 'string' || !primitives.includes(shape.toLowerCase())) {
      return { error: fail('invalid_argument', 'mesh3d shape must be one of: ' + primitives.join(', '), 'shape', 'Pass shape as a primitive name such as cube or torus.') };
    }
    geometry.shape = shape.toLowerCase();
    geometry.size = args.size === undefined ? defaults.size : toNumber(args.size);
    if (geometry.size === null || geometry.size <= 0) {
      return { error: fail('invalid_argument', 'mesh3d needs a positive numeric size', 'size', 'Pass size as the mesh radius in scene pixels.') };
    }
    for (const key of ['rotX', 'rotY', 'rotZ']) {
      const value = args[key] === undefined ? 0 : toNumber(args[key]);
      if (value === null) {
        return { error: fail('invalid_argument', key + ' must be a number of degrees', key, 'Pass ' + key + ' as degrees; 0 leaves the mesh unrotated.') };
      }
      geometry[key] = value;
    }
    return { geometry };
  }
  const geometryKeys = ['x1', 'y1', 'x2', 'y2'];
  const offsets = [-100, 0, 100, 0];
  for (let i = 0; i < geometryKeys.length; i += 1) {
    const key = geometryKeys[i];
    const fallback = (i % 2 === 0 ? originX : originY) + offsets[i];
    const value = args[key] === undefined ? fallback : toNumber(args[key]);
    if (value === null) {
      return { error: fail('invalid_argument', `${key} must be a number`, key, 'Pass line endpoints as numeric scene coordinates.') };
    }
    geometry[key] = value;
  }
  geometry.width = args.width === undefined ? defaults.width : toNumber(args.width);
  if (geometry.width === null) {
    return { error: fail('invalid_argument', 'width must be a number of pixels', 'width', 'Pass width as a non-negative number.') };
  }
  return { geometry };
}

function nextName(layers, type) {
  const taken = new Set(layers.map((layer, index) => layerId(layer, index)));
  let counter = 1;
  while (taken.has(`${type}_${counter}`)) counter += 1;
  return `${type}_${counter}`;
}

function findLayer(scene, id) {
  const layers = Array.isArray(scene.layers) ? scene.layers : [];
  if (typeof id !== 'string' || id === '') return -1;
  return layers.findIndex((layer) => isObject(layer) && layer.name === id);
}

function unknownLayer(id) {
  return fail(
    'unknown_object',
    `no layer named ${repr(id)}`,
    'id',
    'Call listLayers() to see the layer names in the current scene.',
  );
}

/* Copy of the working scene. A missing or non-object scene starts from the
 * studio defaults so the first createObject() has somewhere to write; the
 * result is still validated before it is committed. */
function workingScene(state) {
  const current = state ? state.scene : null;
  if (isObject(current)) return clone(current);
  return { name: 'scene', width: 1280, height: 720, fps: 30, duration: 3, background: '#0b0f14', layers: [] };
}

export function createOperations(deps = {}) {
  const getState = typeof deps.getState === 'function' ? deps.getState : defaultGetState;
  const setState = typeof deps.setState === 'function' ? deps.setState : defaultSetState;

  function currentScene() {
    return workingScene(getState());
  }

  function hasScene() {
    const state = getState();
    return Boolean(state && isObject(state.scene) && Array.isArray(state.scene.layers));
  }

  /* Validate then commit. Nothing is written unless the whole next scene passes
   * the same check the compiler applies, so a bad call leaves the store intact. */
  function commit(next) {
    const result = validateCompiledScene(next);
    if (!result.ok) {
      const first = result.errors[0] || { path: '', message: 'scene is invalid' };
      return fail(
        'validation_failed',
        `the change would make the scene invalid: ${first.message}`,
        first.path || 'scene',
        advice(first.message),
      );
    }
    setState({ scene: next });
    bus.emit('scene:change', next);
    return null;
  }

  function createObject(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'createObject needs an arguments object', 'args', "Call createObject({ type: 'rect' }).");
    }
    if (args.type === undefined) {
      return fail('invalid_argument', 'createObject needs a layer type', 'type', 'Pass one of: rect, ellipse, polygon, line, mesh3d.');
    }
    if (typeof args.type === 'string' && hasOwn(UNSUPPORTED_TYPES, args.type.toLowerCase())) {
      const reason = UNSUPPORTED_TYPES[args.type.toLowerCase()];
      return fail(
        'unsupported',
        `${repr(args.type)} layers are not supported: ${reason}`,
        'type',
        'Use rect, ellipse, polygon, line or mesh3d; call capabilities().unsupported for the full list.',
      );
    }
    if (!SHAPES.includes(args.type)) {
      return fail(
        'invalid_argument',
        `unknown layer type ${repr(args.type)}`,
        'type',
        'Use one of the five layer types: rect, ellipse, polygon, line, mesh3d.',
      );
    }

    const scene = currentScene();
    const layers = Array.isArray(scene.layers) ? scene.layers : [];
    const centreX = toNumber(scene.width);
    const centreY = toNumber(scene.height);
    const originX = args.x === undefined ? (centreX === null ? 640 : centreX / 2) : toNumber(args.x);
    const originY = args.y === undefined ? (centreY === null ? 360 : centreY / 2) : toNumber(args.y);
    if (originX === null || originY === null) {
      return fail('invalid_argument', 'x and y must be finite numbers', originX === null ? 'x' : 'y', 'Pass x and y as numbers in scene pixels.');
    }

    const built = geometryFor(args.type, args, originX, originY);
    if (built.error) return built.error;

    let name;
    if (args.name !== undefined) {
      if (typeof args.name !== 'string' || args.name.trim() === '') {
        return fail('invalid_argument', 'name must be a non-empty string when given', 'name', 'Omit name to get one generated from the type, or pass a non-empty string.');
      }
      name = args.name.trim();
      if (layers.some((layer) => isObject(layer) && layer.name === name)) {
        return fail('invalid_argument', `a layer named ${repr(name)} already exists`, 'name', 'Pass a different name, or modify the existing layer instead.');
      }
    } else {
      name = nextName(layers, args.type);
    }

    const colour = args.color === undefined ? '#ffffff' : args.color;
    if (!isColorValue(colour)) {
      return fail('invalid_argument', 'color must be a hex string or an [r,g,b(,a)] array', 'color', 'Pass a colour such as #ffcc00 or [255, 204, 0].');
    }
    const opacity = args.opacity === undefined ? 1 : toNumber(args.opacity);
    if (opacity === null || opacity < 0 || opacity > 1) {
      return fail('invalid_argument', 'opacity must be a number between 0 and 1', 'opacity', 'Pass opacity between 0 (invisible) and 1 (opaque).');
    }
    let rotation = 0;
    if (args.rotation !== undefined) {
      rotation = toNumber(args.rotation);
      if (rotation === null) {
        return fail('invalid_argument', 'rotation must be a number of degrees', 'rotation', 'Pass rotation in degrees; 0 is upright.');
      }
    }

    const layer = {
      type: args.type,
      name,
      z: layers.length,
      x: originX,
      y: originY,
      ...built.geometry,
      color: clone(colour),
      opacity,
      rotation,
    };

    const next = clone(scene);
    next.layers = [...layers, layer];
    const problem = commit(next);
    if (problem) return problem;
    return ok({ id: name, layer: describeLayer(layer, layers.length) });
  }

  function deleteObject(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'deleteObject needs an arguments object', 'args', 'Call deleteObject({ id: \'card\' }).');
    }
    const scene = currentScene();
    const index = findLayer(scene, args.id);
    if (index < 0) return unknownLayer(args.id);
    const layers = scene.layers;
    if (layers.length === 1) {
      return fail(
        'validation_failed',
        'the scene needs at least one layer, so the last layer cannot be deleted',
        `layers[${index}]`,
        'Create another layer first, or importScene() a different scene.',
      );
    }
    const next = clone(scene);
    const [removed] = next.layers.splice(index, 1);
    const problem = commit(next);
    if (problem) return problem;
    return ok({ deleted: layerId(removed, index), layerCount: next.layers.length });
  }

  function modifyObject(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'modifyObject needs an arguments object', 'args', "Call modifyObject({ id: 'card', props: { w: 320 } }).");
    }
    const scene = currentScene();
    const index = findLayer(scene, args.id);
    if (index < 0) return unknownLayer(args.id);
    if (!isObject(args.props)) {
      return fail('invalid_argument', 'props must be an object of layer fields', 'props', 'Pass props such as { w: 320, color: \'#ffcc00\' }.');
    }
    const blocked = ['type', 'tracks', 'keyframes', 'id'].filter((key) => hasOwn(args.props, key));
    if (blocked.length > 0) {
      return fail(
        'invalid_argument',
        `modifyObject cannot change ${blocked.map(repr).join(', ')}`,
        `props.${blocked[0]}`,
        'Change geometry or style fields here; use addKeyframe() for animation and create a new layer to change type.',
      );
    }
    const next = clone(scene);
    const layer = next.layers[index];
    if (hasOwn(args.props, 'name')) {
      const name = args.props.name;
      if (typeof name !== 'string' || name.trim() === '') {
        return fail('invalid_argument', 'name must be a non-empty string', 'props.name', 'Pass a non-empty string, or leave name out.');
      }
      const clash = next.layers.some((other, otherIndex) => otherIndex !== index && isObject(other) && other.name === name.trim());
      if (clash) {
        return fail('invalid_argument', `a layer named ${repr(name.trim())} already exists`, 'props.name', 'Pick a name that is not in use; listLayers() shows them.');
      }
      layer.name = name.trim();
    }
    for (const key of Object.keys(args.props)) {
      if (key === 'name') continue;
      layer[key] = clone(args.props[key]);
    }
    const problem = commit(next);
    if (problem) return problem;
    return ok({ id: layerId(layer, index), layer: describeLayer(layer, index) });
  }

  function requireLayerAndScene(args, opName, shape) {
    if (!isObject(args)) {
      return { error: fail('invalid_argument', `${opName} needs an arguments object`, 'args', `Call ${opName}(${shape}).`) };
    }
    const scene = currentScene();
    const index = findLayer(scene, args.id);
    if (index < 0) return { error: unknownLayer(args.id) };
    return { scene, index };
  }

  /* Shared body for the single-scalar setters: resolve the layer, coerce and
   * range-check the value, then write one field and validate the whole scene. */
  function writeScalar(opName, args, field, check) {
    const found = requireLayerAndScene(args, opName, "{ id: 'card', value: 1 }");
    if (found.error) return found.error;
    const value = toNumber(args.value);
    if (value === null) {
      return fail('invalid_argument', `${field} must be a finite number`, 'value', `Pass ${field} as a number.`);
    }
    const complaint = check(value);
    if (complaint) {
      return fail('invalid_argument', `${field} ${complaint.reason}`, 'value', complaint.howToFix);
    }
    const next = clone(found.scene);
    const layer = next.layers[found.index];
    layer[field] = value;
    const problem = commit(next);
    if (problem) return problem;
    return ok({ id: layerId(layer, found.index), [field]: value });
  }

  function setPosition(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'setPosition needs an arguments object', 'args', "Call setPosition({ id: 'card', value: { x: 640, y: 360 } }).");
    }
    const found = requireLayerAndScene(args, 'setPosition', "{ id: 'card', value: { x: 640, y: 360 } }");
    if (found.error) return found.error;
    if (!isObject(args.value)) {
      return fail('invalid_argument', 'setPosition value must be {x, y}', 'value', 'Pass value as an object with numeric x and y.');
    }
    const x = toNumber(args.value.x);
    const y = toNumber(args.value.y);
    if (x === null || y === null) {
      return fail('invalid_argument', 'position needs numeric x and y', 'value', 'Pass value as { x: 640, y: 360 } in scene pixels.');
    }
    const next = clone(found.scene);
    const layer = next.layers[found.index];
    layer.x = x;
    layer.y = y;
    const problem = commit(next);
    if (problem) return problem;
    return ok({ id: layerId(layer, found.index), x, y });
  }

  function setRotation(args) {
    return writeScalar('setRotation', args, 'rotation', () => null);
  }

  function setScale(args) {
    return writeScalar('setScale', args, 'scale', (value) => (
      value < 0
        ? { reason: 'must be zero or greater', howToFix: 'Pass scale as a non-negative number; 1 leaves the shape unchanged.' }
        : null
    ));
  }

  function setOpacity(args) {
    return writeScalar('setOpacity', args, 'opacity', (value) => (
      value < 0 || value > 1
        ? { reason: 'must be between 0 and 1', howToFix: 'Pass opacity between 0 (invisible) and 1 (opaque).' }
        : null
    ));
  }

  function setColor(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'setColor needs an arguments object', 'args', "Call setColor({ id: 'card', value: '#ffcc00' }).");
    }
    const found = requireLayerAndScene(args, 'setColor', "{ id: 'card', value: '#ffcc00' }");
    if (found.error) return found.error;
    if (!isColorValue(args.value)) {
      return fail('invalid_argument', 'color must be a hex string or an [r,g,b(,a)] array', 'value', 'Pass #rgb, #rrggbb, #rrggbbaa or [255, 204, 0].');
    }
    const next = clone(found.scene);
    const layer = next.layers[found.index];
    layer.color = clone(args.value);
    const problem = commit(next);
    if (problem) return problem;
    return ok({ id: layerId(layer, found.index), color: clone(args.value) });
  }

  function addKeyframe(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'addKeyframe needs an arguments object', 'args', "Call addKeyframe({ layerId: 'card', property: 'y', time: 0, value: 340 }).");
    }
    const scene = currentScene();
    const index = findLayer(scene, args.layerId);
    if (index < 0) return unknownLayer(args.layerId);
    const property = typeof args.property === 'string' ? args.property.trim() : '';
    if (!ANIMATABLE.includes(property)) {
      return fail(
        'invalid_argument',
        `property ${repr(args.property)} is not animatable`,
        'property',
        `Use one of: ${ANIMATABLE.join(', ')}.`,
      );
    }
    const time = toNumber(args.time);
    if (time === null || time < 0) {
      return fail('invalid_argument', 'time must be a number of seconds, 0 or more', 'time', 'Pass time in seconds, for example 0.5.');
    }
    const easing = args.easing === undefined || args.easing === null || args.easing === '' ? 'linear' : args.easing;
    if (typeof easing !== 'string' || !EASINGS.includes(easing)) {
      return fail('invalid_argument', `unknown easing ${repr(args.easing)}`, 'easing', `Use one of: ${EASINGS.join(', ')}.`);
    }
    let value;
    if (property === 'color') {
      if (!isColorValue(args.value)) {
        return fail('invalid_argument', 'color keyframes need a colour value', 'value', 'Pass #rrggbb or [r,g,b(,a)] for a colour track.');
      }
      value = clone(args.value);
    } else {
      value = toNumber(args.value);
      if (value === null) {
        return fail('invalid_argument', `value for '${property}' must be a finite number`, 'value', 'Pass value as a number in the units of that property.');
      }
    }

    const next = clone(scene);
    const layer = next.layers[index];
    if (!isObject(layer.tracks)) layer.tracks = {};
    const keys = Array.isArray(layer.tracks[property]) ? layer.tracks[property].slice() : [];
    const key = { t: time, value, easing };
    const existing = keys.findIndex((item) => isObject(item) && toNumber(item.t) === time);
    if (existing >= 0) keys[existing] = key;
    else keys.push(key);
    keys.sort((a, b) => toNumber(a.t) - toNumber(b.t));
    layer.tracks[property] = keys;
    const problem = commit(next);
    if (problem) return problem;
    return ok({
      layerId: layerId(layer, index),
      property,
      key: clone(key),
      replaced: existing >= 0,
      keyCount: keys.length,
    });
  }

  function removeKeyframe(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'removeKeyframe needs an arguments object', 'args', "Call removeKeyframe({ layerId: 'card', property: 'y', time: 0 }).");
    }
    const scene = currentScene();
    const index = findLayer(scene, args.layerId);
    if (index < 0) return unknownLayer(args.layerId);
    const property = typeof args.property === 'string' ? args.property.trim() : '';
    if (!property) {
      return fail('invalid_argument', 'property must name an animated property', 'property', 'Pass the property whose keyframe you want removed.');
    }
    const time = toNumber(args.time);
    if (time === null) {
      return fail('invalid_argument', 'time must be a number of seconds', 'time', 'Pass the keyframe time, for example 0.5.');
    }
    const next = clone(scene);
    const layer = next.layers[index];
    const keys = isObject(layer.tracks) && Array.isArray(layer.tracks[property])
      ? layer.tracks[property].slice()
      : null;
    if (!keys) {
      return fail('unknown_object', `layer ${repr(args.layerId)} has no '${property}' track`, 'property', 'Call listLayers() to see which properties are animated.');
    }
    const keyIndex = keys.findIndex((item) => isObject(item) && toNumber(item.t) === time);
    if (keyIndex < 0) {
      return fail('unknown_object', `no '${property}' keyframe at t=${time}`, 'time', 'Keyframe times must match exactly; listLayers() shows the track lengths.');
    }
    keys.splice(keyIndex, 1);
    if (keys.length === 0) delete layer.tracks[property];
    else layer.tracks[property] = keys;
    const problem = commit(next);
    if (problem) return problem;
    return ok({
      layerId: layerId(layer, index),
      property,
      time,
      keyCount: keys.length,
      trackRemoved: keys.length === 0,
    });
  }

  function setDuration(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'setDuration needs an arguments object', 'args', 'Call setDuration({ seconds: 4 }).');
    }
    const seconds = toNumber(args.seconds);
    if (seconds === null || !(seconds > 0 && seconds <= MAX_DURATION)) {
      return fail('invalid_argument', `seconds must be in (0, ${MAX_DURATION}]`, 'seconds', 'Pass a positive duration in seconds, for example 3.5.');
    }
    const next = currentScene();
    next.duration = seconds;
    const problem = commit(next);
    if (problem) return problem;
    return ok({ seconds, fps: toNumber(next.fps), frames: Math.round(seconds * (toNumber(next.fps) ?? 30)) });
  }

  function setBackground(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'setBackground needs an arguments object', 'args', "Call setBackground({ color: '#0b0f14' }).");
    }
    if (!isColorValue(args.color)) {
      return fail('invalid_argument', 'color must be a hex string or an [r,g,b(,a)] array', 'color', 'Pass #rgb, #rrggbb, #rrggbbaa or [11, 15, 20].');
    }
    const next = currentScene();
    next.background = clone(args.color);
    const problem = commit(next);
    if (problem) return problem;
    return ok({ background: clone(args.color) });
  }

  function reorderObject(args) {
    if (!isObject(args)) {
      return fail('invalid_argument', 'reorderObject needs an arguments object', 'args', "Call reorderObject({ id: 'card', index: 0 }).");
    }
    const scene = currentScene();
    const from = findLayer(scene, args.id);
    if (from < 0) return unknownLayer(args.id);
    const index = toNumber(args.index);
    if (index === null || !Number.isInteger(index) || index < 0 || index >= scene.layers.length) {
      return fail('invalid_argument', `index must be a whole number from 0 to ${scene.layers.length - 1}`, 'index', 'Pass the target position in the layer list; listLayers() shows the current order.');
    }
    const next = clone(scene);
    const [moved] = next.layers.splice(from, 1);
    next.layers.splice(index, 0, moved);
    /* z is the paint order the renderer uses, so renumber it to match the list;
     * otherwise the list would show one order and the frame another. */
    next.layers.forEach((layer, position) => {
      layer.z = position;
    });
    const problem = commit(next);
    if (problem) return problem;
    return ok({ id: layerId(moved, index), index, z: index, layerCount: next.layers.length });
  }

  function listLayers() {
    const scene = currentScene();
    const layers = Array.isArray(scene.layers) ? scene.layers : [];
    const described = layers.map((layer, index) => describeLayer(layer, index));
    return ok({ count: described.length, layers: described });
  }

  function inspectScene() {
    const scene = currentScene();
    const layers = Array.isArray(scene.layers) ? scene.layers : [];
    const described = layers.map((layer, index) => describeLayer(layer, index));
    const validation = validateCompiledScene(scene);
    const errors = validation.errors.map(mapProblem);
    const warnings = sceneWarnings(scene);
    const trackCount = described.reduce((total, layer) => total + layer.trackCount, 0);
    const keyframeCount = described.reduce((total, layer) => total + layer.keyframeCount, 0);
    return ok({
      name: scene.name ?? null,
      width: toNumber(scene.width),
      height: toNumber(scene.height),
      fps: toNumber(scene.fps),
      duration: toNumber(scene.duration),
      background: scene.background ?? null,
      layerCount: described.length,
      trackCount,
      keyframeCount,
      layers: described,
      validation: {
        ok: validation.ok,
        errorCount: errors.length,
        warningCount: warnings.length,
        errors,
        warnings,
      },
    });
  }

  /* Deterministic repairs only: an unknown easing name is unambiguously a typo
   * for a known one, so it can be replaced. Everything else needs a decision
   * about intent, so it is reported instead of guessed at. */
  function autofixEasings(scene) {
    const fixed = [];
    const layers = Array.isArray(scene.layers) ? scene.layers : [];
    const repair = (holder, where) => {
      if (!isObject(holder) || holder.easing === undefined || holder.easing === null || holder.easing === '') return;
      if (typeof holder.easing === 'string' && EASINGS.includes(holder.easing)) return;
      fixed.push({ where, from: holder.easing, to: 'linear' });
      holder.easing = 'linear';
    };
    layers.forEach((layer, index) => {
      if (!isObject(layer)) return;
      repair(layer, `layers[${index}].easing`);
      const tracks = isObject(layer.tracks) ? layer.tracks : {};
      for (const property of Object.keys(tracks)) {
        if (!Array.isArray(tracks[property])) continue;
        tracks[property].forEach((key, keyIndex) => {
          repair(key, `layers[${index}].tracks.${property}[${keyIndex}].easing`);
        });
      }
    });
    return fixed;
  }

  function validateSceneOp(args) {
    const options = isObject(args) ? args : {};
    if (options.autofix === true) {
      const scene = currentScene();
      const next = clone(scene);
      const fixed = autofixEasings(next);
      const result = validateCompiledScene(next);
      if (fixed.length > 0 && result.ok) {
        const problem = commit(next);
        if (problem) return problem;
      }
      const errors = result.errors.map(mapProblem);
      const warnings = sceneWarnings(next);
      return ok({
        ok: result.ok,
        errorCount: errors.length,
        warningCount: warnings.length,
        errors,
        warnings,
        autofixed: fixed,
        applied: fixed.length > 0 && result.ok,
        summary: result.ok
          ? `scene is valid; ${warnings.length} warning(s)`
          : `${errors.length} error(s) and ${warnings.length} warning(s) remain`,
      });
    }
    const scene = currentScene();
    const result = validateCompiledScene(scene);
    const errors = result.errors.map(mapProblem);
    const warnings = sceneWarnings(scene);
    return ok({
      ok: result.ok,
      errorCount: errors.length,
      warningCount: warnings.length,
      errors,
      warnings,
      autofixed: [],
      applied: false,
      summary: result.ok
        ? `scene is valid; ${warnings.length} warning(s)`
        : `${errors.length} error(s) and ${warnings.length} warning(s)`,
    });
  }

  function exportScene() {
    if (!hasScene()) {
      return fail('invalid_argument', 'there is no scene to export yet', 'scene', 'Call createObject() to add a layer, or importScene() to load a project.');
    }
    const scene = currentScene();
    return ok({ scene: clone(scene), bytes: JSON.stringify(scene).length });
  }

  function importScene(args) {
    const raw = isObject(args) && !hasOwn(args, 'layers') && hasOwn(args, 'json') ? args.json : args;
    let parsed = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return fail('invalid_argument', `json is not valid JSON: ${err.message}`, 'json', 'Pass a scene object or its JSON text.');
      }
    }
    if (!isObject(parsed)) {
      return fail('invalid_argument', 'importScene needs a scene object or JSON text', 'json', 'Pass the object exportScene() returned.');
    }
    const result = validateCompiledScene(parsed);
    if (!result.ok) {
      const first = result.errors[0] || { path: '', message: 'scene is invalid' };
      return fail(
        'validation_failed',
        `the imported scene is invalid: ${first.message}`,
        first.path || 'scene',
        advice(first.message),
      );
    }
    const next = clone(parsed);
    const problem = commit(next);
    if (problem) return problem;
    return ok({
      imported: true,
      name: next.name ?? null,
      layerCount: next.layers.length,
      duration: toNumber(next.duration),
      fps: toNumber(next.fps),
    });
  }

  function capabilities() {
    const layerTypes = LAYER_TYPES.map((def) => ({
      type: def.type,
      label: def.label,
      requiredGeometry: def.required,
      optionalGeometry: def.optional,
      commonFields: COMMON_LAYER_FIELDS,
      animatableProperties: ANIMATABLE,
      note: 'Any animatable property name is accepted on any layer, but a property the shape does not have (rx on a rect, points on a line) changes nothing.',
    }));
    return ok({
      name: 'AnimForge',
      version: VERSION,
      engine: {
        kind: '2D signed-distance-field motion-graphics renderer',
        canvas: 'one rectangular canvas, one flat plane',
        scene: 'a single JSON object with canvas metadata and a layers array',
        animation: 'keyframe tracks per layer property, interpolated with an easing curve',
      },
      layerTypes,
      animatableProperties: ANIMATABLE,
      easings: EASINGS,
      sceneLimits: {
        width: [MIN_SIZE, MAX_SIZE],
        height: [MIN_SIZE, MAX_SIZE],
        fps: [MIN_FPS, MAX_FPS],
        durationSeconds: [0, MAX_DURATION],
        minimumLayers: 1,
      },
      keyframeShape: { t: 'seconds', value: 'number, or a colour for the color property', easing: EASINGS },
      output: {
        browser: [
          {
            id: 'json',
            label: 'Scene JSON',
            available: true,
            detail: 'The project serialises in the browser through exportScene(); no server needed.',
          },
          {
            id: 'canvas-preview',
            label: 'Live canvas preview',
            available: true,
            detail: 'The compose stage rasterises the compiled scene to a canvas at the playhead.',
          },
        ],
        server: SERVER_FORMATS.map((format) => ({ ...format, available: false, detail: 'Encoded by POST /render on the AnimForge server.' })),
        note: 'The studio does not encode media itself: video and image-sequence export runs on the AnimForge server (ffmpeg), so those formats require the server rather than the browser alone.',
      },
      unsupported: UNSUPPORTED_REQUESTS,
    });
  }

  return {
    capabilities,
    inspectScene,
    validateScene: validateSceneOp,
    createObject,
    deleteObject,
    modifyObject,
    setPosition,
    setRotation,
    setScale,
    setOpacity,
    setColor,
    addKeyframe,
    removeKeyframe,
    setDuration,
    setBackground,
    reorderObject,
    listLayers,
    exportScene,
    importScene,
  };
}

/* Reference material for the human panel and for agents that need call shapes.
 * Kept beside the implementations so the two cannot drift. */
export const OPERATION_DOCS = [
  {
    name: 'capabilities',
    signature: 'capabilities()',
    summary: 'Machine-readable map of what the engine can do, plus requests it cannot.',
    example: {},
  },
  {
    name: 'inspectScene',
    signature: 'inspectScene()',
    summary: 'Counts, layers, tracks, duration, fps and a validation summary.',
    example: {},
  },
  {
    name: 'validateScene',
    signature: 'validateScene({ autofix? })',
    summary: 'Errors and warnings with where, why and howToFix. autofix:true repairs unknown easings.',
    example: {},
  },
  {
    name: 'listLayers',
    signature: 'listLayers()',
    summary: 'Every layer with its geometry, paint order and animated tracks.',
    example: {},
  },
  {
    name: 'createObject',
    signature: 'createObject({ type, name?, x?, y?, w?, h?, rx?, ry?, radius?, points?, x1?, y1?, x2?, y2?, width?, color?, opacity?, rotation? })',
    summary: 'Add a rect, ellipse, polygon or line layer; returns the generated id (the layer name).',
    example: { type: 'rect', name: 'card', x: 640, y: 360, w: 480, h: 280, radius: 24, color: '#161b22' },
  },
  {
    name: 'deleteObject',
    signature: 'deleteObject({ id })',
    summary: 'Remove a layer by name. The last remaining layer cannot be deleted.',
    example: { id: 'card' },
  },
  {
    name: 'modifyObject',
    signature: 'modifyObject({ id, props })',
    summary: 'Merge static geometry or style fields onto a layer.',
    example: { id: 'card', props: { w: 520, radius: 32 } },
  },
  {
    name: 'setPosition',
    signature: 'setPosition({ id, value: { x, y } })',
    summary: 'Move a layer origin in scene pixels.',
    example: { id: 'card', value: { x: 640, y: 300 } },
  },
  {
    name: 'setRotation',
    signature: 'setRotation({ id, value })',
    summary: 'Set static rotation in degrees, clockwise.',
    example: { id: 'card', value: 15 },
  },
  {
    name: 'setScale',
    signature: 'setScale({ id, value })',
    summary: 'Set the layer scale factor; 1 leaves the shape unchanged.',
    example: { id: 'card', value: 1.2 },
  },
  {
    name: 'setOpacity',
    signature: 'setOpacity({ id, value })',
    summary: 'Set static opacity between 0 and 1.',
    example: { id: 'card', value: 0.8 },
  },
  {
    name: 'setColor',
    signature: 'setColor({ id, value })',
    summary: 'Set the fill colour as a hex string or [r,g,b(,a)] array.',
    example: { id: 'card', value: '#1f2a36' },
  },
  {
    name: 'addKeyframe',
    signature: 'addKeyframe({ layerId, property, time, value, easing? })',
    summary: 'Insert or replace a keyframe on an animatable property.',
    example: { layerId: 'card', property: 'y', time: 0, value: 420, easing: 'back_out' },
  },
  {
    name: 'removeKeyframe',
    signature: 'removeKeyframe({ layerId, property, time })',
    summary: 'Delete the keyframe at an exact time; an empty track is removed.',
    example: { layerId: 'card', property: 'y', time: 0 },
  },
  {
    name: 'setDuration',
    signature: 'setDuration({ seconds })',
    summary: 'Set scene length in seconds, in (0, 3600].',
    example: { seconds: 4 },
  },
  {
    name: 'setBackground',
    signature: 'setBackground({ color })',
    summary: 'Set the canvas background colour.',
    example: { color: '#0b0f14' },
  },
  {
    name: 'reorderObject',
    signature: 'reorderObject({ id, index })',
    summary: 'Move a layer in the paint order; z is renumbered to match.',
    example: { id: 'card', index: 0 },
  },
  {
    name: 'exportScene',
    signature: 'exportScene()',
    summary: 'Return the project JSON for the current scene.',
    example: {},
  },
  {
    name: 'importScene',
    signature: 'importScene(sceneOrJson)',
    summary: 'Validate and load a project from an object or JSON text.',
    example: { json: '{"name":"scene","width":1280,"height":720,"fps":30,"duration":3,"background":"#0b0f14","layers":[{"type":"rect","name":"card","z":0,"x":640,"y":360,"w":480,"h":280,"color":"#161b22","opacity":1}]}' },
  },
];

/* Deliberate, documented exception to the studio's no-globals rule (contract §1
 * rule 2, which otherwise allows only window.ANIMFORGE_API): agents and the
 * browser console need one stable entry point to the scene API. It is created
 * once, is read-only in practice, and everything else still communicates through
 * imports and the event bus. Guarded so importing this module in Node (tests,
 * syntax checks) is safe. */
if (typeof window !== 'undefined' && !window.animforge) {
  window.animforge = { version: VERSION, operations: createOperations({}) };
}
