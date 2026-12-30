/**
 * Selection gizmo for the compose preview: bounding box, corner handles and a
 * rotation nub.
 *
 * Everything here is pure: nothing touches the DOM and nothing creates a
 * canvas, the caller passes the 2D context it already draws with. Sizes are
 * given in screen pixels and divided by `view.scale` so the gizmo keeps the
 * same on-screen footprint at any zoom, exactly like an editor overlay.
 *
 * Geometry follows the engine: document pixels, y down, a layer's rotation
 * turns its local axes clockwise on screen (see `hit-test.js`).
 */
import { rotatePoint } from './hit-test.js';

const HANDLE_PX = 8;
const HIT_PX = 9;
const NUB_GAP_PX = 20;
const NUB_RADIUS_PX = 5;
const MIN_HALF = 0.5;
const MIN_SCALE = 0.01;

const HANDLE_SIGNS = {
  nw: [-1, -1],
  ne: [1, -1],
  se: [1, 1],
  sw: [-1, 1],
};
const HANDLE_ORDER = ['nw', 'ne', 'se', 'sw'];

function isNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function prop(obj, key, fallback) {
  if (!obj) return fallback;
  const value = obj[key];
  if (value === undefined || value === null) return fallback;
  return isNum(value) ? value : NaN;
}

/** Trim float noise so patches compare cleanly against hand-written values. */
function tidy(value) {
  if (!isNum(value)) return value;
  const rounded = Math.round(value * 10000) / 10000;
  return rounded === 0 ? 0 : rounded;
}

/** Wrap degrees into [-180, 180). Angles are orientation, so 540 is 180. */
function wrapAngle(degrees) {
  const shifted = (((degrees + 180) % 360) + 360) % 360;
  return shifted - 180;
}

function scaleOf(view) {
  const scale = view ? view.scale : undefined;
  return isNum(scale) && scale > 0 ? scale : 1;
}

/** Screen-space sizes may be overridden by the caller to follow the theme. */
function styleOf(view) {
  const source = view || {};
  return {
    stroke: typeof source.stroke === 'string' ? source.stroke : '#f0b429',
    fill: typeof source.fill === 'string' ? source.fill : '#ffffff',
  };
}

function vertex(point) {
  if (Array.isArray(point) && point.length >= 2 && isNum(point[0]) && isNum(point[1])) {
    return [point[0], point[1]];
  }
  if (point && typeof point === 'object' && isNum(point.x) && isNum(point.y)) {
    return [point.x, point.y];
  }
  return null;
}

/**
 * Bounding extents of a layer in its own unscaled local space, as
 * {cx, cy, hw, hh}. cx/cy is the box centre relative to the layer origin:
 * polygons and lines are not necessarily centred on it, so the offset has to
 * travel with the box or the handles would sit off the shape.
 */
function localBox(layer) {
  const type = layer.type;
  if (type === 'rect') {
    const w = prop(layer, 'w', NaN);
    const h = prop(layer, 'h', NaN);
    if (!(w > 0) || !(h > 0)) return null;
    return { cx: 0, cy: 0, hw: w / 2, hh: h / 2 };
  }
  if (type === 'ellipse') {
    const rx = prop(layer, 'rx', NaN);
    const ry = prop(layer, 'ry', NaN);
    if (!(rx > 0) || !(ry > 0)) return null;
    return { cx: 0, cy: 0, hw: rx, hh: ry };
  }
  if (type === 'polygon') {
    const scale = prop(layer, 'scale', 1);
    const points = Array.isArray(layer.points) ? layer.points : null;
    if (!isNum(scale) || !points || points.length < 3) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < points.length; i += 1) {
      const v = vertex(points[i]);
      if (!v) return null;
      const px = v[0] * scale;
      const py = v[1] * scale;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (!(maxX > minX) || !(maxY > minY)) return null;
    return {
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      hw: (maxX - minX) / 2,
      hh: (maxY - minY) / 2,
    };
  }
  if (type === 'line') {
    const x1 = prop(layer, 'x1', NaN);
    const y1 = prop(layer, 'y1', NaN);
    const x2 = prop(layer, 'x2', NaN);
    const y2 = prop(layer, 'y2', NaN);
    const width = prop(layer, 'width', 1);
    const scale = prop(layer, 'scale', 1);
    if (!isNum(x1) || !isNum(y1) || !isNum(x2) || !isNum(y2)) return null;
    if (!isNum(width) || !(width > 0) || !isNum(scale)) return null;
    const pad = width / 2;
    const minX = Math.min(x1 * scale, x2 * scale) - pad;
    const maxX = Math.max(x1 * scale, x2 * scale) + pad;
    const minY = Math.min(y1 * scale, y2 * scale) - pad;
    const maxY = Math.max(y1 * scale, y2 * scale) + pad;
    return {
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      hw: (maxX - minX) / 2,
      hh: (maxY - minY) / 2,
    };
  }
  return null;
}

/**
 * Resolve a layer's box into the document space the caller draws in: centre,
 * half extents and the rotation frame. Returns null for anything the renderer
 * would skip, so callers can bail out with one check.
 */
function geometry(layer) {
  if (!layer || typeof layer !== 'object') return null;
  const rotation = prop(layer, 'rotation', 0);
  const ox = prop(layer, 'x', 0);
  const oy = prop(layer, 'y', 0);
  if (!isNum(rotation) || !isNum(ox) || !isNum(oy)) return null;
  const box = localBox(layer);
  if (!box) return null;

  const theta = (rotation * Math.PI) / 180;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return {
    type: layer.type,
    origin: { x: ox, y: oy },
    centre: { x: ox + box.cx * c - box.cy * s, y: oy + box.cx * s + box.cy * c },
    hw: box.hw,
    hh: box.hh,
    rotation,
    c,
    s,
  };
}

/** Local offset from the box centre to document space (rotation only). */
function turn(lx, ly, g) {
  return { x: lx * g.c - ly * g.s, y: lx * g.s + ly * g.c };
}

function toDocument(lx, ly, g) {
  const d = turn(lx, ly, g);
  return { x: g.centre.x + d.x, y: g.centre.y + d.y };
}

function cornerPoints(g) {
  return HANDLE_ORDER.map((key) => {
    const sign = HANDLE_SIGNS[key];
    const point = toDocument(sign[0] * g.hw, sign[1] * g.hh, g);
    return { handle: key, x: point.x, y: point.y };
  });
}

/** Rotation nub, pushed `gap` document units beyond the box's local top edge. */
function nubPoint(g, gap) {
  return toDocument(0, -(g.hh + gap), g);
}

/**
 * Draw the selection frame for `layer` in document coordinates. The caller's
 * transform maps document pixels to screen, so only `view.scale` is needed to
 * keep the frame a constant size on screen.
 */
export function drawGizmo(ctx, layer, view) {
  if (!ctx || typeof ctx.save !== 'function') return;
  const g = geometry(layer);
  if (!g) return;

  const scale = scaleOf(view);
  const style = styleOf(view);
  const corners = cornerPoints(g);
  const half = HANDLE_PX / (2 * scale);
  const nub = nubPoint(g, NUB_GAP_PX / scale);
  const nubBase = toDocument(0, -g.hh, g);
  const nubRadius = NUB_RADIUS_PX / scale;

  ctx.save();
  try {
    ctx.lineWidth = 1 / scale;
    ctx.strokeStyle = style.stroke;
    ctx.fillStyle = style.fill;

    ctx.beginPath();
    for (let i = 0; i < corners.length; i += 1) {
      const corner = corners[i];
      if (i === 0) ctx.moveTo(corner.x, corner.y);
      else ctx.lineTo(corner.x, corner.y);
    }
    ctx.closePath();
    ctx.stroke();

    for (let i = 0; i < corners.length; i += 1) {
      const corner = corners[i];
      ctx.beginPath();
      ctx.rect(corner.x - half, corner.y - half, half * 2, half * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(nubBase.x, nubBase.y);
    ctx.lineTo(nub.x, nub.y);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(nub.x, nub.y, nubRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } finally {
    ctx.restore();
  }
}

/**
 * Which gizmo part is under the point, or null. The nub wins over a corner
 * because it can overlap on a very short layer; inside the box means a move.
 */
export function hitGizmo(layer, view, x, y) {
  if (!isNum(x) || !isNum(y)) return null;
  const g = geometry(layer);
  if (!g) return null;

  const scale = scaleOf(view);
  const reach = HIT_PX / scale;
  const nub = nubPoint(g, NUB_GAP_PX / scale);
  if (Math.hypot(x - nub.x, y - nub.y) <= reach) return { handle: 'rotate' };

  const corners = cornerPoints(g);
  for (let i = 0; i < corners.length; i += 1) {
    const corner = corners[i];
    if (Math.hypot(x - corner.x, y - corner.y) <= reach) return { handle: corner.handle };
  }

  const local = rotatePoint(x, y, g.centre.x, g.centre.y, g.rotation);
  if (Math.abs(local.x) <= g.hw && Math.abs(local.y) <= g.hh) return { handle: 'move' };
  return null;
}

/**
 * Patch for a drag of (dx, dy) document pixels in `mode`. Drags are applied to
 * the layer as given and returned as a patch so callers can keep their own
 * undo history; the layer itself is never mutated.
 *
 * Corner drags resize about the opposite corner, which is what people expect
 * from a bounding box, and rotation follows the tangent of the nub's swing.
 */
export function applyDrag(layer, dx, dy, mode) {
  if (!layer || typeof layer !== 'object') return {};
  if (!isNum(dx) || !isNum(dy)) return {};
  const g = geometry(layer);
  if (!g) return {};

  if (mode === 'move') {
    return { x: tidy(g.origin.x + dx), y: tidy(g.origin.y + dy) };
  }
  if (mode === 'rotate') return rotatePatch(layer, g, dx, dy);

  const sign = HANDLE_SIGNS[mode];
  if (!sign) return {};
  const sx = sign[0];
  const sy = sign[1];

  // Work along the layer's own axes so a rotated box resizes on its edges
  // rather than on the screen's.
  const local = rotatePoint(dx, dy, 0, 0, g.rotation);
  if (!isNum(local.x) || !isNum(local.y)) return {};

  if (g.type === 'rect' || g.type === 'ellipse') {
    const isRect = g.type === 'rect';
    const halfW = isRect ? prop(layer, 'w', 0) / 2 : prop(layer, 'rx', 0);
    const halfH = isRect ? prop(layer, 'h', 0) / 2 : prop(layer, 'ry', 0);
    if (!isNum(halfW) || !isNum(halfH) || halfW <= 0 || halfH <= 0) return {};

    const nextW = Math.max(MIN_HALF, halfW + (sx * local.x) / 2);
    const nextH = Math.max(MIN_HALF, halfH + (sy * local.y) / 2);
    const shift = turn(sx * (nextW - halfW), sy * (nextH - halfH), g);
    const patch = {
      x: tidy(g.origin.x + shift.x),
      y: tidy(g.origin.y + shift.y),
    };
    if (isRect) {
      patch.w = tidy(nextW * 2);
      patch.h = tidy(nextH * 2);
    } else {
      patch.rx = tidy(nextW);
      patch.ry = tidy(nextH);
    }
    return patch;
  }

  // Polygon and line layers have no width/height to write, so a corner drag
  // scales them about the layer origin, which is how the renderer applies
  // `scale` in the first place.
  const current = prop(layer, 'scale', 1);
  if (!isNum(current) || current <= 0) return {};
  const span = g.hw * g.hw + g.hh * g.hh;
  if (!(span > 0)) return {};
  const along = (local.x * sx * g.hw + local.y * sy * g.hh) / span;
  const factor = Math.max(MIN_SCALE, 1 + along);
  return { scale: tidy(Math.max(MIN_SCALE, current * factor)) };
}

function rotatePatch(layer, g, dx, dy) {
  const from = prop(layer, 'rotation', 0);
  if (!isNum(from)) return {};
  const nub = nubPoint(g, 0);
  const rx = nub.x - g.centre.x;
  const ry = nub.y - g.centre.y;
  const length = Math.hypot(rx, ry);
  if (!(length > 1e-6)) return {};

  // Project the drag onto the circle's tangent at the nub: dragging sideways
  // around the centre turns the shape, dragging radially does nothing.
  const tangentX = -ry / length;
  const tangentY = rx / length;
  const travel = (dx * tangentX + dy * tangentY) / length;
  const degrees = (travel * 180) / Math.PI;
  return { rotation: tidy(wrapAngle(from + degrees)) };
}
