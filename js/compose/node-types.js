/* Node catalog for the block graph (contract §7.3, §8.1).
   Mirrors src/animforge/blocks.py so the studio's palette, inspector and
   defaults stay identical to what the server reports at GET /blocks. */

export const SCENE_WIDTH = 1280;
export const SCENE_HEIGHT = 720;
const CENTRE_X = SCENE_WIDTH / 2;
const CENTRE_Y = SCENE_HEIGHT / 2;

const ANIMATABLE = [
  'color', 'h', 'opacity', 'radius', 'rotation', 'rotX', 'rotY', 'rotZ',
  'rx', 'ry', 'scale', 'size', 'w', 'width', 'x', 'x1', 'x2', 'y', 'y1', 'y2',
];

const EASINGS = [
  'back_out', 'bounce_out', 'cubic_in', 'cubic_in_out', 'cubic_out',
  'ease_in', 'ease_in_out', 'ease_out', 'elastic_out', 'expo_out',
  'linear', 'smoothstep', 'step',
];

function num(defaultValue, label, extra = {}) {
  return { type: 'number', default: defaultValue, label, ...extra };
}

function text(defaultValue, label, extra = {}) {
  return { type: 'string', default: defaultValue, label, ...extra };
}

function colour(defaultValue, label) {
  return { type: 'color', default: defaultValue, label };
}

function choice(defaultValue, label, options, extra = {}) {
  return { type: 'enum', default: defaultValue, label, options: [...options], ...extra };
}

/* Style params shared by every shape layer, in inspector order. */
function sharedStyle() {
  return {
    color: colour('#ffffff', 'Colour'),
    opacity: num(1, 'Opacity', { min: 0, max: 1, step: 0.01 }),
    rotation: num(0, 'Rotation', { step: 1, help: 'Degrees, clockwise.' }),
    z: num(0, 'Z order', { step: 1, help: 'Paint order; defaults to the node index when compiled.' }),
  };
}

/* Layer origin params; rect and ellipse are centred on this point. */
function sharedOrigin() {
  return {
    name: text('', 'Name', { help: 'Layer name; defaults to the node id.' }),
    x: num(CENTRE_X, 'X', { step: 1 }),
    y: num(CENTRE_Y, 'Y', { step: 1 }),
  };
}

function shapeParams(geometry) {
  return { ...sharedOrigin(), ...geometry, ...sharedStyle() };
}

const SHAPE_INPUTS = [{ id: 'keyframes', label: 'Keyframes', multiple: true }];
const SHAPE_OUTPUTS = [{ id: 'out', label: 'Layer' }];

function shapeDef(type, label, description, geometry) {
  return {
    type,
    label,
    category: 'shape',
    stage: 1,
    description,
    params: shapeParams(geometry),
    inputs: SHAPE_INPUTS.map((port) => ({ ...port })),
    outputs: SHAPE_OUTPUTS.map((port) => ({ ...port })),
  };
}

export const NODE_TYPES = {
  'scene.output': {
    type: 'scene.output',
    label: 'Scene Output',
    category: 'output',
    stage: 1,
    description: 'Collects layers into the rendered scene. Scene metadata (size, fps, duration) comes from the graph, not this node.',
    params: {},
    inputs: [{ id: 'layers', label: 'Layers', multiple: true }],
    outputs: [],
  },

  'shape.rect': shapeDef(
    'shape.rect',
    'Rectangle',
    'A rectangle centred on its origin, with optional corner radius.',
    {
      w: num(480, 'Width', { min: 0, step: 1 }),
      h: num(280, 'Height', { min: 0, step: 1 }),
      radius: num(0, 'Corner radius', { min: 0, step: 1 }),
    },
  ),

  'shape.ellipse': shapeDef(
    'shape.ellipse',
    'Ellipse',
    'An ellipse centred on its origin, sized by its two radii.',
    {
      rx: num(200, 'Radius X', { min: 0, step: 1 }),
      ry: num(200, 'Radius Y', { min: 0, step: 1 }),
    },
  ),

  'shape.polygon': shapeDef(
    'shape.polygon',
    'Polygon',
    'A closed polygon defined by three or more points.',
    {
      points: {
        type: 'points',
        label: 'Points',
        default: [
          [CENTRE_X, CENTRE_Y - 160],
          [CENTRE_X + 160, CENTRE_Y + 120],
          [CENTRE_X - 160, CENTRE_Y + 120],
        ],
        help: 'Three or more [x, y] pairs in scene space.',
      },
      scale: num(1, 'Scale', { min: 0, step: 0.1 }),
    },
  ),

  'shape.line': shapeDef(
    'shape.line',
    'Line',
    'A straight stroked segment between two points.',
    {
      x1: num(CENTRE_X - 100, 'Start X', { step: 1 }),
      y1: num(CENTRE_Y, 'Start Y', { step: 1 }),
      x2: num(CENTRE_X + 100, 'End X', { step: 1 }),
      y2: num(CENTRE_Y, 'End Y', { step: 1 }),
      width: num(4, 'Stroke width', { min: 0, step: 1 }),
    },
  ),

  'shape.image': shapeDef(
    'shape.image',
    'Image',
    'A bitmap layer. Paste a data URL for a PNG, JPEG or WebP and it is drawn into a width x height box at the layer origin, so a painted illustration can be panned, zoomed and faded like any other layer.',
    {
      src: text('', 'Image data URL', { help: 'data:image/png;base64,... — paste an exported frame or illustration.' }),
      w: num(640, 'Width', { min: 1, step: 1, help: 'Drawn width in scene pixels.' }),
      h: num(360, 'Height', { min: 1, step: 1, help: 'Drawn height in scene pixels.' }),
    },
  ),

  'shape.mesh3d': shapeDef(
    'shape.mesh3d',
    '3D Mesh',
    'A lit 3D solid (cube, sphere, torus, cylinder, pyramid, cone, torus knot or flat card) with perspective projection, depth sorting and a contact shadow. Animate rotX, rotY and rotZ to tumble it in space.',
    {
      shape: choice('cube', 'Primitive', ['cube', 'sphere', 'torus', 'cylinder', 'pyramid', 'cone', 'knot', 'plane'], {
        help: 'Geometry generated at render time; the mesh is cached per primitive.',
      }),
      size: num(220, 'Size', { min: 1, step: 1, help: 'Radius in scene pixels before perspective.' }),
      rotX: num(0, 'Rotate X', { step: 1, help: 'Degrees around the horizontal axis.' }),
      rotY: num(0, 'Rotate Y', { step: 1, help: 'Degrees around the vertical axis.' }),
      rotZ: num(0, 'Rotate Z', { step: 1, help: 'Degrees around the view axis.' }),
    },
  ),

  'anim.track': {
    type: 'anim.track',
    label: 'Animation Track',
    category: 'anim',
    stage: 1,
    description: 'Groups keyframes into one animated property on a layer.',
    params: {
      property: choice('x', 'Property', ANIMATABLE, {
        help: 'Animatable layer property this track drives.',
      }),
      easing: choice('linear', 'Default easing', EASINGS, {
        help: 'Used by keyframes that omit an easing.',
      }),
    },
    inputs: [{ id: 'keyframes', label: 'Keyframes', multiple: true }],
    outputs: [{ id: 'out', label: 'Track' }],
  },

  'anim.keyframe': {
    type: 'anim.keyframe',
    label: 'Keyframe',
    category: 'anim',
    stage: 1,
    description: 'One timed value. Connect to a track, or straight to a shape to form an implicit track.',
    params: {
      property: choice('x', 'Property', ANIMATABLE, {
        help: "Must match the parent track's property.",
      }),
      t: num(0, 'Time', { min: 0, step: 0.01, help: 'Seconds.' }),
      value: num(0, 'Value', { step: 1 }),
      easing: choice('linear', 'Easing', EASINGS),
    },
    inputs: [],
    outputs: [{ id: 'out', label: 'Keyframe' }],
  },
};

/* Palette order: primitives first, then animation wiring, then the sink. */
export const TOOLBAR_GROUPS = [
  { id: 'shapes', label: 'Shapes', types: ['shape.rect', 'shape.ellipse', 'shape.polygon', 'shape.line', 'shape.mesh3d', 'shape.image'] },
  { id: 'anim', label: 'Animation', types: ['anim.track', 'anim.keyframe'] },
  { id: 'output', label: 'Output', types: ['scene.output'] },
];

/* Category → design token used to tint node headers and palette chips. */
export const NODE_ACCENTS = {
  shape: '--af-accent',
  anim: '--af-info',
  output: '--af-ok',
};

function requireType(type) {
  const def = NODE_TYPES[type];
  if (!def) {
    throw new Error(`unknown node type ${JSON.stringify(type)} (known: ${Object.keys(NODE_TYPES).join(', ')})`);
  }
  return def;
}

export function getType(type) {
  return requireType(type);
}

function clonePorts(ports) {
  return ports.map((port) => ({ ...port }));
}

export function portList(type) {
  const def = requireType(type);
  return { inputs: clonePorts(def.inputs), outputs: clonePorts(def.outputs) };
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const copy = {};
    for (const key of Object.keys(value)) copy[key] = cloneValue(value[key]);
    return copy;
  }
  return value;
}

/* Fresh defaults every call so two nodes never share a points array. */
export function defaultParams(type) {
  const def = requireType(type);
  const params = {};
  for (const name of Object.keys(def.params)) {
    const spec = def.params[name];
    if (Object.prototype.hasOwnProperty.call(spec, 'default')) {
      params[name] = cloneValue(spec.default);
    }
  }
  return params;
}
