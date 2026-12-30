/* Track helpers for the timeline and keyframe editors.
 *
 * Everything here is pure: plain objects in, plain objects or strings out. The
 * module deliberately has no DOM or bus dependency so the sampling helpers can be
 * reused by the timeline, the keyframe editor and the canvas preview.
 */

/* Times come from pixels and from floats, so equality needs a tolerance. */
const EPS = 1e-6;

const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

/* Mirrors src/animforge/easing.py so a sampled value matches what the renderer
 * produces for the same scene. */
const EASINGS = {
  linear: (t) => clamp01(t),
  ease_in: (t) => {
    const x = clamp01(t);
    return x * x;
  },
  ease_out: (t) => {
    const x = clamp01(t);
    return 1 - (1 - x) ** 2;
  },
  ease_in_out: (t) => {
    const x = clamp01(t);
    return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) ** 2;
  },
  cubic_in: (t) => clamp01(t) ** 3,
  cubic_out: (t) => 1 - (1 - clamp01(t)) ** 3,
  cubic_in_out: (t) => {
    const x = clamp01(t);
    return x < 0.5 ? 4 * x ** 3 : 1 - 4 * (1 - x) ** 3;
  },
  expo_out: (t) => {
    const x = clamp01(t);
    return x >= 1 ? 1 : 1 - 2 ** (-10 * x);
  },
  back_out: (t) => {
    const s = 1.70158;
    const x = clamp01(t) - 1;
    return 1 + (s + 1) * x ** 3 + s * x ** 2;
  },
  elastic_out: (t) => {
    const x = clamp01(t);
    if (x === 0 || x === 1) return x;
    const c4 = (2 * Math.PI) / 3;
    return 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
  },
  bounce_out: (t) => {
    let x = clamp01(t);
    const n1 = 7.5625;
    const d1 = 2.75;
    if (x < 1 / d1) return n1 * x * x;
    if (x < 2 / d1) {
      x -= 1.5 / d1;
      return n1 * x * x + 0.75;
    }
    if (x < 2.5 / d1) {
      x -= 2.25 / d1;
      return n1 * x * x + 0.9375;
    }
    x -= 2.625 / d1;
    return n1 * x * x + 0.984375;
  },
  smoothstep: (t) => {
    const x = clamp01(t);
    return x * x * (3 - 2 * x);
  },
  step: (t) => (clamp01(t) < 1 ? 0 : 1),
};

function ease(name, localT) {
  const fn = typeof name === 'string' ? EASINGS[name] : null;
  return (fn || EASINGS.linear)(clamp01(localT));
}

function num(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isEasing(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EASINGS, value);
}

/* Track objects carry their keys on `.keys`; a bare keyframe array is accepted too
 * so callers can pass a scene's raw track list straight in. */
function keysOf(track) {
  if (Array.isArray(track)) return track;
  if (track && Array.isArray(track.keys)) return track.keys;
  return [];
}

function defaultEasingOf(track) {
  if (track && isEasing(track.easing)) return track.easing;
  return 'linear';
}

function normalizeKey(raw, fallbackEasing) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    t: num(source.t, 0),
    value: source.value,
    easing: isEasing(source.easing) ? source.easing : fallbackEasing,
  };
}

function sortByTime(keys) {
  return keys.sort((a, b) => num(a.t, 0) - num(b.t, 0));
}

function sortedKeys(track) {
  return sortByTime(keysOf(track).map((k) => normalizeKey(k, defaultEasingOf(track))));
}

/**
 * Build the editable track list for a scene.
 * Order is by layer name, then property name, so the UI stays stable between renders.
 * Properties absent from a layer produce no entry; an explicitly empty track is kept
 * so a first keyframe can still be added to it.
 */
export function buildTracks(scene) {
  const layers = scene && Array.isArray(scene.layers) ? scene.layers : [];
  const out = [];
  layers.forEach((layer, index) => {
    if (!layer || typeof layer !== 'object') return;
    const name = typeof layer.name === 'string' && layer.name ? layer.name : 'layer_' + index;
    const layerEasing = isEasing(layer.easing) ? layer.easing : 'linear';
    const sources = new Map();
    const tracks = layer.tracks && typeof layer.tracks === 'object' ? layer.tracks : {};
    for (const [property, keys] of Object.entries(tracks)) {
      if (Array.isArray(keys)) sources.set(property, keys);
    }
    /* scene.py accepts a layer-level `keyframes` map as a synonym for `tracks`;
     * compiled scenes may use either spelling for the same property. */
    const legacy = layer.keyframes && typeof layer.keyframes === 'object' ? layer.keyframes : {};
    for (const [property, keys] of Object.entries(legacy)) {
      if (!sources.has(property) && Array.isArray(keys)) sources.set(property, keys);
    }
    for (const [property, rawKeys] of sources) {
      const keys = rawKeys.map((k) => normalizeKey(k, layerEasing));
      sortByTime(keys);
      out.push({ layer: name, property, keys, easing: layerEasing });
    }
  });
  out.sort((a, b) => {
    if (a.layer !== b.layer) return a.layer < b.layer ? -1 : 1;
    if (a.property !== b.property) return a.property < b.property ? -1 : 1;
    return 0;
  });
  return out;
}

/** Index of the keyframe sitting at `t`, or -1. Used to replace instead of stack. */
export function keyframeConflict(track, t) {
  const time = num(t, 0);
  const keys = keysOf(track);
  for (let i = 0; i < keys.length; i += 1) {
    if (Math.abs(num(keys[i] && keys[i].t, 0) - time) <= EPS) return i;
  }
  return -1;
}

/**
 * Insert a keyframe, or replace the one already at `t`. Keys stay sorted by time.
 * Returns the keyframe object that is now in the track.
 */
export function addKeyframe(track, t, value, easing) {
  const keys = keysOf(track);
  const time = num(t, 0);
  const key = {
    t: time,
    value,
    easing: isEasing(easing) ? easing : defaultEasingOf(track),
  };
  const conflict = keyframeConflict(track, time);
  if (conflict >= 0) {
    /* Keep the stored time so repeated near-miss edits cannot creep the keyframe. */
    key.t = num(keys[conflict] && keys[conflict].t, time);
    keys[conflict] = key;
    return key;
  }
  keys.push(key);
  sortByTime(keys);
  return key;
}

/** Drop the keyframe at `index`; returns it, or null when the index is out of range. */
export function removeKeyframe(track, index) {
  const keys = keysOf(track);
  if (!Number.isInteger(index) || index < 0 || index >= keys.length) return null;
  return keys.splice(index, 1)[0];
}

/**
 * Neighbours of time `t`: `prev` is the last key at or before it, `next` the first at
 * or after it. An exact hit returns the same key twice; outside the track the far
 * neighbour is null, which clamps the answer to the nearest key. `index` is where a
 * key at `t` would be inserted.
 */
export function keysAt(track, t) {
  const time = num(t, 0);
  const keys = sortedKeys(track);
  if (keys.length === 0) return { prev: null, next: null, index: 0 };
  let index = keys.findIndex((k) => k.t > time + EPS);
  if (index < 0) index = keys.length;
  const before = index - 1 >= 0 ? keys[index - 1] : null;
  const after = index < keys.length ? keys[index] : null;
  const exact = before && Math.abs(before.t - time) <= EPS;
  if (exact) return { prev: before, next: before, index };
  return { prev: before, next: after, index };
}

function interpolate(a, b, k) {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * k;
  /* The engine interpolates colour channels given as [r,g,b,a]; pad the shorter list
   * with its last channel to copy that behaviour. */
  if (Array.isArray(a) || Array.isArray(b)) {
    const left = Array.isArray(a) ? a : [a];
    const right = Array.isArray(b) ? b : [b];
    const n = Math.max(left.length, right.length);
    const fill = (list) => list.concat(new Array(n - list.length).fill(list[list.length - 1]));
    const la = fill(left);
    const lb = fill(right);
    return la.map((v, i) => num(v, 0) + (num(lb[i], 0) - num(v, 0)) * k);
  }
  /* Non-numeric values (strings, objects) cannot be blended, so hold the value the
   * segment is heading towards rather than emitting NaN. */
  return b;
}

/**
 * Sample a track at time `t`, following src/animforge/scene.py: sort by time, clamp
 * outside the key range, apply the arriving keyframe's easing, interpolate linearly.
 * Returns undefined for an empty track, matching the engine's None.
 */
export function sampleTrack(track, t) {
  const keys = sortedKeys(track);
  if (keys.length === 0) return undefined;
  const time = num(t, 0);
  if (time <= keys[0].t) return keys[0].value;
  if (time >= keys[keys.length - 1].t) return keys[keys.length - 1].value;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (k0.t <= time && time <= k1.t) {
      const span = k1.t - k0.t || 1e-9;
      const k = ease(k1.easing, (time - k0.t) / span);
      return interpolate(k0.value, k1.value, k);
    }
  }
  return keys[keys.length - 1].value;
}

/** End of the track in seconds; 0 for a track with no keys. */
export function trackDuration(track) {
  const keys = keysOf(track);
  let end = 0;
  for (const key of keys) {
    const t = num(key && key.t, 0);
    if (t > end) end = t;
  }
  return end;
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return String(value);
  if (value !== 0 && (Math.abs(value) >= 1e6 || Math.abs(value) < 1e-3)) {
    return value.toExponential(1);
  }
  const rounded = Math.round(value * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
}

function toHexChannel(n) {
  const v = Math.max(0, Math.min(255, Math.round(num(n, 0))));
  return v.toString(16).padStart(2, '0');
}

function formatColor(value) {
  if (typeof value === 'string') {
    const raw = value.trim();
    const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(raw);
    if (!match) return raw;
    let hex = match[1].toLowerCase();
    if (hex.length <= 4) hex = hex.split('').map((c) => c + c).join('');
    if (hex.length === 6) return '#' + hex;
    /* Only show alpha when it is actually visible; 8 digits otherwise just noise. */
    return hex.slice(6) === 'ff' ? '#' + hex.slice(0, 6) : '#' + hex;
  }
  if (Array.isArray(value) && value.length >= 3) {
    const [r, g, b] = value;
    const alpha = value.length >= 4 ? num(value[3], 255) : 255;
    const rgb = '#' + toHexChannel(r) + toHexChannel(g) + toHexChannel(b);
    return alpha >= 255 ? rgb : rgb + toHexChannel(alpha);
  }
  return shortText(value);
}

function shortText(value) {
  if (value == null) return '\u2014';
  let text;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value);
  } catch (err) {
    text = String(value);
  }
  if (text == null) return String(value);
  return text.length > 32 ? text.slice(0, 31) + '\u2026' : text;
}

/**
 * One-line label for a property value: colours become hex, numbers lose float noise,
 * point lists become a count. Used by the timeline and the keyframe editor.
 */
export function formatValue(property, value) {
  if (value == null) return '\u2014';
  if (property === 'color') return formatColor(value);
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'string') return shortText(value);
  if (Array.isArray(value)) {
    if (value.length > 0 && Array.isArray(value[0])) return value.length + ' pts';
    if (value.every((v) => typeof v === 'number')) {
      return '[' + value.map(formatNumber).join(', ') + ']';
    }
    return shortText(value);
  }
  return shortText(value);
}
