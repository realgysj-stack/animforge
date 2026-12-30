/* Canvas 2D preview of a compiled AnimForge scene.
 *
 * The engine samples signed distance fields in document coordinates, so this
 * module reuses the same rules: sample each track at time t with the engine's
 * easing formulas, then draw the shapes as vectors. Keeping the drawing vector
 * based means canvas antialiasing handles every resolution, and one transform
 * maps document space onto the letterboxed canvas rect.
 */

const TAU = Math.PI * 2;
const SHAPE_TYPES = ['rect', 'ellipse', 'polygon', 'line'];
const MAX_PIXEL_RATIO = 2;

const scheduleFrame = typeof requestAnimationFrame === 'function'
  ? (fn) => requestAnimationFrame(fn)
  : (fn) => setTimeout(() => fn(Date.now()), 16);
const cancelFrame = typeof cancelAnimationFrame === 'function'
  ? (id) => cancelAnimationFrame(id)
  : (id) => clearTimeout(id);

/* ---------------------------------------------------------------- easings */

function clamp01(t) {
  const n = Number(t);
  if (!(n > 0)) return 0;
  return n > 1 ? 1 : n;
}

function linear(t) {
  return clamp01(t);
}

function easeIn(t) {
  const v = clamp01(t);
  return v * v;
}

function easeOut(t) {
  const v = clamp01(t);
  return 1 - (1 - v) ** 2;
}

function easeInOut(t) {
  const v = clamp01(t);
  return v < 0.5 ? 2 * v * v : 1 - 2 * (1 - v) ** 2;
}

function cubicIn(t) {
  return clamp01(t) ** 3;
}

function cubicOut(t) {
  const v = clamp01(t);
  return 1 - (1 - v) ** 3;
}

function cubicInOut(t) {
  const v = clamp01(t);
  return v < 0.5 ? 4 * v ** 3 : 1 - 4 * (1 - v) ** 3;
}

function expoOut(t) {
  const v = clamp01(t);
  return v >= 1 ? 1 : 1 - 2 ** (-10 * v);
}

function backOut(t) {
  const s = 1.70158;
  const v = clamp01(t) - 1;
  return 1 + (s + 1) * v ** 3 + s * v ** 2;
}

function elasticOut(t) {
  const v = clamp01(t);
  if (v === 0 || v === 1) return v;
  const c4 = TAU / 3;
  return 2 ** (-10 * v) * Math.sin((v * 10 - 0.75) * c4) + 1;
}

function bounceOut(t) {
  let v = clamp01(t);
  const n1 = 7.5625;
  const d1 = 2.75;
  if (v < 1 / d1) return n1 * v * v;
  if (v < 2 / d1) {
    v -= 1.5 / d1;
    return n1 * v * v + 0.75;
  }
  if (v < 2.5 / d1) {
    v -= 2.25 / d1;
    return n1 * v * v + 0.9375;
  }
  v -= 2.625 / d1;
  return n1 * v * v + 0.984375;
}

function stepEase(t) {
  return clamp01(t) < 1 ? 0 : 1;
}

function smoothstep(t) {
  const v = clamp01(t);
  return v * v * (3 - 2 * v);
}

const EASINGS = {
  linear,
  ease_in: easeIn,
  ease_out: easeOut,
  ease_in_out: easeInOut,
  cubic_in: cubicIn,
  cubic_out: cubicOut,
  cubic_in_out: cubicInOut,
  expo_out: expoOut,
  back_out: backOut,
  elastic_out: elasticOut,
  bounce_out: bounceOut,
  step: stepEase,
  smoothstep,
};

function applyEasing(name, t) {
  const fn = Object.prototype.hasOwnProperty.call(EASINGS, name) ? EASINGS[name] : linear;
  return fn(t);
}

/* ----------------------------------------------------------------- values */

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, lo, hi) {
  const n = Number(value);
  if (!Number.isFinite(n)) return lo;
  return n < lo ? lo : (n > hi ? hi : n);
}

function parseColor(value) {
  if (typeof value === 'string') {
    let hex = value.trim().replace(/^#/, '');
    if (hex.length === 3 || hex.length === 4) hex = hex.replace(/./g, (c) => c + c);
    if (hex.length === 6) hex += 'ff';
    if (hex.length !== 8 || /[^0-9a-fA-F]/.test(hex)) return null;
    const out = [];
    for (let i = 0; i < 8; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
    return out;
  }
  if (Array.isArray(value)) {
    const vals = value.map((c) => Number(c));
    if (vals.length === 3 && vals.every(Number.isFinite)) return [vals[0], vals[1], vals[2], 255];
    if (vals.length === 4 && vals.every(Number.isFinite)) return vals;
  }
  return null;
}

function normalizeColor(value, fallback) {
  return parseColor(value) || fallback || [255, 255, 255, 255];
}

function colorCss(rgba) {
  const r = Math.round(clamp(rgba[0], 0, 255));
  const g = Math.round(clamp(rgba[1], 0, 255));
  const b = Math.round(clamp(rgba[2], 0, 255));
  return 'rgb(' + r + ', ' + g + ', ' + b + ')';
}

function interpValues(a, b, k) {
  const aArr = Array.isArray(a);
  const bArr = Array.isArray(b);
  if (aArr || bArr) {
    const left = aArr ? a : [a];
    const right = bArr ? b : [b];
    const n = Math.max(left.length, right.length);
    const out = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const av = Number(left[Math.min(i, left.length - 1)]);
      const bv = Number(right[Math.min(i, right.length - 1)]);
      if (Number.isFinite(av) && Number.isFinite(bv)) out[i] = av + (bv - av) * k;
      else out[i] = Number.isFinite(bv) ? bv : (Number.isFinite(av) ? av : 0);
    }
    return out;
  }
  const an = Number(a);
  const bn = Number(b);
  if (Number.isFinite(an) && Number.isFinite(bn)) return an + (bn - an) * k;
  // Non-numeric values cannot be interpolated; hold the start until the end.
  return k < 1 ? a : b;
}

function keyValue(key) {
  return key && typeof key === 'object' ? key.value : undefined;
}

function sampleTrack(track, t, defaultEase) {
  if (!Array.isArray(track) || track.length === 0) return null;
  const keys = track.slice().sort((p, q) => num(p && p.t) - num(q && q.t));
  if (t <= num(keys[0].t)) return keyValue(keys[0]);
  if (t >= num(keys[keys.length - 1].t)) return keyValue(keys[keys.length - 1]);
  for (let i = 0; i < keys.length - 1; i += 1) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    const t0 = num(k0.t);
    const t1 = num(k1.t);
    if (t0 <= t && t <= t1) {
      const span = (t1 - t0) || 1e-9;
      const eased = applyEasing(k1.easing || defaultEase, (t - t0) / span);
      return interpValues(keyValue(k0), keyValue(k1), eased);
    }
  }
  return keyValue(keys[keys.length - 1]);
}

/* ----------------------------------------------------------- scene model */

function normalizeTrack(prop, track) {
  if (!Array.isArray(track)) return null;
  if (prop !== 'color') return track;
  // Colour keyframes are interpolated in RGB, so resolve hex values up front.
  return track.map((key) => {
    if (!key || typeof key !== 'object') return key;
    const rgba = parseColor(key.value);
    return rgba ? Object.assign({}, key, { value: rgba }) : key;
  });
}

function normalizeTracks(raw) {
  const tracks = {};
  const sources = [raw.tracks, raw.keyframes];
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const [prop, track] of Object.entries(source)) {
      if (Object.prototype.hasOwnProperty.call(tracks, prop)) continue;
      const normalized = normalizeTrack(prop, track);
      if (normalized) tracks[prop] = normalized;
    }
  }
  return tracks;
}

function normalizeLayer(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  const type = SHAPE_TYPES.includes(raw.type) ? raw.type : 'rect';
  const props = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'type' || key === 'name' || key === 'z' || key === 'easing') continue;
    if (key === 'tracks' || key === 'keyframes') continue;
    props[key] = value;
  }
  if (!('rotation' in props)) props.rotation = 0;
  if (!('opacity' in props)) props.opacity = 1;
  if (!('scale' in props)) props.scale = 1;
  if (type === 'rect' && !('radius' in props)) props.radius = 0;
  if (type === 'line' && !('width' in props)) props.width = 1;
  if ('color' in props) props.color = normalizeColor(props.color);
  else props.color = [255, 255, 255, 255];
  return {
    index,
    type,
    name: typeof raw.name === 'string' && raw.name ? raw.name : type + '_' + index,
    z: num(raw.z, index),
    easing: typeof raw.easing === 'string' ? raw.easing : 'linear',
    props,
    tracks: normalizeTracks(raw),
  };
}

export function normalizeScene(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const layers = Array.isArray(raw.layers) ? raw.layers : [];
  const normalized = [];
  for (let i = 0; i < layers.length; i += 1) {
    const layer = normalizeLayer(layers[i], i);
    if (layer) normalized.push(layer);
  }
  normalized.sort((a, b) => (a.z - b.z) || (a.index - b.index));
  return {
    width: Math.max(1, num(raw.width, 1920)),
    height: Math.max(1, num(raw.height, 1080)),
    duration: Math.max(0, num(raw.duration, 3)),
    fps: Math.max(1, num(raw.fps, 30)),
    background: normalizeColor(raw.background, [0, 0, 0, 255]),
    layers: normalized,
  };
}

function sampleLayer(layer, t) {
  const out = Object.assign({}, layer.props);
  for (const [prop, track] of Object.entries(layer.tracks)) {
    const value = sampleTrack(track, t, layer.easing);
    if (value === undefined || value === null) continue;
    out[prop] = prop === 'color' ? normalizeColor(value, out.color) : value;
  }
  return out;
}

/* -------------------------------------------------------------- drawing */

function roundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
  const right = x + w;
  const bottom = y + h;
  ctx.beginPath();
  if (r <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(right - r, y);
  ctx.arcTo(right, y, right, y + r, r);
  ctx.lineTo(right, bottom - r);
  ctx.arcTo(right, bottom, right - r, bottom, r);
  ctx.lineTo(x + r, bottom);
  ctx.arcTo(x, bottom, x, bottom - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function polygonPath(ctx, points, scale) {
  if (!Array.isArray(points) || points.length < 3) return false;
  let started = false;
  ctx.beginPath();
  for (const point of points) {
    if (!Array.isArray(point) || point.length < 2) return false;
    const px = num(point[0]) * scale;
    const py = num(point[1]) * scale;
    if (!started) {
      ctx.moveTo(px, py);
      started = true;
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  return started;
}

function drawRect(ctx, p, scale) {
  const w = num(p.w) * scale;
  const h = num(p.h) * scale;
  if (!(w > 0) || !(h > 0)) return false;
  const radius = num(p.radius) * scale;
  roundedRectPath(ctx, -w / 2, -h / 2, w, h, radius);
  ctx.fill();
  return true;
}

function drawEllipse(ctx, p, scale) {
  const rx = num(p.rx) * scale;
  const ry = num(p.ry) * scale;
  if (!(rx > 0) || !(ry > 0)) return false;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
  ctx.fill();
  return true;
}

function drawPolygon(ctx, p, scale) {
  if (!polygonPath(ctx, p.points, scale)) return false;
  ctx.fill();
  return true;
}

function drawLine(ctx, p, scale) {
  const width = num(p.width, 1);
  if (!(width > 0)) return false;
  ctx.beginPath();
  ctx.moveTo(num(p.x1) * scale, num(p.y1) * scale);
  ctx.lineTo(num(p.x2) * scale, num(p.y2) * scale);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  return true;
}

/* Draws one exact frame of an already-normalised scene into any 2D context.
 * The render engine reuses this so an exported frame and the editor preview can
 * never disagree about what the scene looks like. The context is transformed to
 * letterbox the scene inside width x height and left with its alpha restored. */
export function drawFrame(ctx, scene, time, width, height) {
  if (!ctx || !scene || !Array.isArray(scene.layers)) return false;
  const cw = Math.max(1, Math.round(num(width, 1)));
  const ch = Math.max(1, Math.round(num(height, 1)));
  const fit = Math.min(cw / scene.width, ch / scene.height);
  if (!Number.isFinite(fit) || fit <= 0) return false;
  const offsetX = (cw - scene.width * fit) / 2;
  const offsetY = (ch - scene.height * fit) / 2;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, cw, ch);
  ctx.setTransform(fit, 0, 0, fit, offsetX, offsetY);

  const bg = scene.background;
  ctx.globalAlpha = clamp(num(bg[3], 255) / 255, 0, 1);
  ctx.fillStyle = colorCss(bg);
  ctx.fillRect(0, 0, scene.width, scene.height);
  ctx.globalAlpha = 1;

  const t = Number.isFinite(time) ? time : 0;
  for (const layer of scene.layers) {
    const props = sampleLayer(layer, t);
    const opacity = clamp(num(props.opacity, 1), 0, 1);
    if (opacity <= 0) continue;
    const color = normalizeColor(props.color);
    const alpha = opacity * clamp(num(color[3], 255) / 255, 0, 1);
    if (alpha <= 0) continue;
    const scale = num(props.scale, 1);
    if (!(scale > 0)) continue;

    ctx.save();
    ctx.translate(num(props.x), num(props.y));
    const rotation = num(props.rotation);
    if (rotation) ctx.rotate((rotation * Math.PI) / 180);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = colorCss(color);
    ctx.strokeStyle = colorCss(color);
    if (layer.type === 'ellipse') drawEllipse(ctx, props, scale);
    else if (layer.type === 'polygon') drawPolygon(ctx, props, scale);
    else if (layer.type === 'line') drawLine(ctx, props, scale);
    else drawRect(ctx, props, scale);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  return true;
}

/* ----------------------------------------------------------------- mount */

export function mount(el, opts = {}) {
  const host = el && typeof el.appendChild === 'function' ? el : null;
  const options = opts && typeof opts === 'object' ? opts : {};
  const loop = options.loop !== false;

  let canvas = null;
  let ctx = null;
  let scene = null;
  let time = 0;
  let playing = false;
  let frame = 0;
  let lastStamp = null;
  let observer = null;
  const size = { w: 0, h: 0 };

  function report() {
    if (typeof options.onTime !== 'function') return;
    const duration = scene ? scene.duration : 0;
    try {
      options.onTime(time, duration);
    } catch (err) {
      // A broken readout callback must not stop the playback loop.
    }
  }

  function syncCanvas() {
    if (!canvas) return;
    const cssW = Math.max(1, Math.round(size.w > 0 ? size.w : (host ? host.clientWidth : 0) || 1));
    const cssH = Math.max(1, Math.round(size.h > 0 ? size.h : (host ? host.clientHeight : 0) || 1));
    if (size.w > 0) canvas.style.width = cssW + 'px';
    if (size.h > 0) canvas.style.height = cssH + 'px';
    const ratio = Math.min(MAX_PIXEL_RATIO, Math.max(1, num(typeof window === 'undefined' ? 1 : window.devicePixelRatio, 1)));
    const pixelW = Math.max(1, Math.round(cssW * ratio));
    const pixelH = Math.max(1, Math.round(cssH * ratio));
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;
  }

  function draw() {
    if (!canvas || !ctx) return;
    syncCanvas();
    const cw = canvas.width;
    const ch = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (!scene) return;
    drawFrame(ctx, scene, time, cw, ch);
  }

  function tick(stamp) {
    frame = 0;
    if (!playing) return;
    const now = num(stamp, 0);
    if (lastStamp === null) lastStamp = now;
    let dt = (now - lastStamp) / 1000;
    lastStamp = now;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    if (dt > 0.25) dt = 0.25;
    const duration = scene ? scene.duration : 0;
    time += dt;
    if (!(duration > 0)) {
      time = 0;
      draw();
      report();
      pause();
      return;
    }
    if (time >= duration) {
      if (loop) {
        time %= duration;
      } else {
        time = duration;
        draw();
        report();
        pause();
        return;
      }
    }
    draw();
    report();
    frame = scheduleFrame(tick);
  }

  function play() {
    if (!scene || playing) return;
    if (!(scene.duration > 0)) {
      time = 0;
      draw();
      report();
      return;
    }
    if (time >= scene.duration) time = 0;
    playing = true;
    lastStamp = null;
    if (!frame) frame = scheduleFrame(tick);
  }

  function pause() {
    playing = false;
    lastStamp = null;
    if (frame) {
      cancelFrame(frame);
      frame = 0;
    }
  }

  function isPlaying() {
    return playing;
  }

  function seek(value) {
    let t = num(value, 0);
    if (!Number.isFinite(t)) t = 0;
    if (t < 0) t = 0;
    if (scene && scene.duration > 0 && t > scene.duration) t = scene.duration;
    time = t;
    draw();
    report();
  }

  function setScene(next) {
    scene = normalizeScene(next);
    if (scene) {
      if (time > scene.duration) time = scene.duration;
      if (time < 0) time = 0;
    } else {
      time = 0;
    }
    if (playing && (!scene || !(scene.duration > 0))) pause();
    draw();
    report();
  }

  function setSize(w, h) {
    size.w = Math.max(0, num(w, 0));
    size.h = Math.max(0, num(h, 0));
    draw();
  }

  function unmount() {
    pause();
    if (observer && typeof observer.disconnect === 'function') observer.disconnect();
    observer = null;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', onViewportResize);
    }
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    canvas = null;
    ctx = null;
    scene = null;
  }

  function onViewportResize() {
    draw();
  }

  if (host) {
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    host.appendChild(canvas);
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => draw());
      observer.observe(host);
    } else if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', onViewportResize);
    }
    draw();
  }

  return { unmount, setScene, seek, play, pause, isPlaying, setSize };
}
