/**
 * Geometric hit testing for the compose preview.
 *
 * Coordinates are document pixels with y increasing downwards, matching the
 * renderer. A world point is moved into a layer's local space by undoing the
 * layer rotation about its origin, exactly as `sdf.rotate_point` does in
 * `src/animforge/sdf.py`, so what the preview picks is what the engine draws.
 *
 * A test returns false whenever a property it needs is missing or is not a
 * finite number: a layer the renderer would skip can never be picked.
 */

function isNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Read a numeric property with a default. Returns NaN for present-but-invalid
 * values so callers can reject the test instead of silently guessing.
 */
function prop(obj, key, fallback) {
  if (!obj) return fallback;
  const value = obj[key];
  if (value === undefined || value === null) return fallback;
  return isNum(value) ? value : NaN;
}

/** Normalise a polygon vertex written as [x, y] or {x, y}. */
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
 * Rotate a point by -degrees about (cx, cy), i.e. bring it from document space
 * into a layer's local space. Positive degrees therefore read as clockwise on
 * screen, which is the renderer's convention for y-down document pixels.
 */
export function rotatePoint(x, y, cx, cy, degrees) {
  const angle = isNum(degrees) ? degrees : 0;
  const theta = (angle * Math.PI) / 180;
  const dx = x - cx;
  const dy = y - cy;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

/** Shortest distance from (px, py) to the segment (x1,y1)-(x2,y2). */
export function distanceToSegment(px, py, x1, y1, x2, y2) {
  if (!isNum(px) || !isNum(py) || !isNum(x1) || !isNum(y1) || !isNum(x2) || !isNum(y2)) {
    return NaN;
  }
  const bx = x2 - x1;
  const by = y2 - y1;
  const lengthSq = bx * bx + by * by;
  let t = 0;
  if (lengthSq > 0) {
    t = ((px - x1) * bx + (py - y1) * by) / lengthSq;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
  }
  const dx = px - x1 - bx * t;
  const dy = py - y1 - by * t;
  return Math.hypot(dx, dy);
}

/** Point-in-polygon by ray casting; returns false for degenerate rings. */
function insideRing(px, py, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > py) !== (yj > py)) {
      const cross = xi + ((py - yi) / (yj - yi)) * (xj - xi);
      if (px < cross) inside = !inside;
    }
  }
  return inside;
}

/**
 * Axis-aligned rect centred on the layer origin, with optional rounded
 * corners. Radii beyond half the smallest side are clamped the same way the
 * renderer clamps them, so a fat radius cannot pick outside the shape.
 */
export function rectAt(p, x, y) {
  if (!p || !isNum(x) || !isNum(y)) return false;
  const w = prop(p, 'w', NaN);
  const h = prop(p, 'h', NaN);
  const ox = prop(p, 'x', 0);
  const oy = prop(p, 'y', 0);
  const rotation = prop(p, 'rotation', 0);
  const radius = prop(p, 'radius', 0);
  if (!(w > 0) || !(h > 0)) return false;
  if (!isNum(ox) || !isNum(oy) || !isNum(rotation) || !isNum(radius)) return false;

  const local = rotatePoint(x, y, ox, oy, rotation);
  const hw = w / 2;
  const hh = h / 2;
  if (Math.abs(local.x) > hw || Math.abs(local.y) > hh) return false;

  const r = Math.min(Math.max(radius, 0), Math.min(hw, hh));
  if (r > 0) {
    const qx = Math.abs(local.x) - (hw - r);
    const qy = Math.abs(local.y) - (hh - r);
    if (qx > 0 && qy > 0 && qx * qx + qy * qy > r * r) return false;
  }
  return true;
}

/** Ellipse centred on the layer origin, radii rx/ry, rotated about the origin. */
export function ellipseAt(p, x, y) {
  if (!p || !isNum(x) || !isNum(y)) return false;
  const rx = prop(p, 'rx', NaN);
  const ry = prop(p, 'ry', NaN);
  const ox = prop(p, 'x', 0);
  const oy = prop(p, 'y', 0);
  const rotation = prop(p, 'rotation', 0);
  if (!(rx > 0) || !(ry > 0)) return false;
  if (!isNum(ox) || !isNum(oy) || !isNum(rotation)) return false;

  const local = rotatePoint(x, y, ox, oy, rotation);
  const nx = local.x / rx;
  const ny = local.y / ry;
  return nx * nx + ny * ny <= 1;
}

/**
 * Polygon in local space around the layer origin, scaled then rotated. The
 * explicit `points` argument wins over `p.points` so callers can test a live
 * drag preview without cloning the layer.
 */
export function polygonAt(p, points, x, y) {
  if (!p || !isNum(x) || !isNum(y)) return false;
  const raw = Array.isArray(points) ? points : Array.isArray(p && p.points) ? p.points : null;
  if (!raw || raw.length < 3) return false;
  const scale = prop(p, 'scale', 1);
  const ox = prop(p, 'x', 0);
  const oy = prop(p, 'y', 0);
  const rotation = prop(p, 'rotation', 0);
  if (!isNum(scale) || scale === 0) return false;
  if (!isNum(ox) || !isNum(oy) || !isNum(rotation)) return false;

  const ring = [];
  for (let i = 0; i < raw.length; i += 1) {
    const v = vertex(raw[i]);
    if (!v) return false;
    ring.push([v[0] * scale, v[1] * scale]);
  }

  const local = rotatePoint(x, y, ox, oy, rotation);
  if (insideRing(local.x, local.y, ring)) return true;

  // A click landing exactly on an edge should still select the shape.
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const d = distanceToSegment(local.x, local.y, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
    if (d <= 1e-9) return true;
  }
  return false;
}

/**
 * Line segments pick within half the stroke width plus `tol`, which callers use
 * to give thin strokes a usable screen-space target.
 */
export function lineAt(p, x, y, tol) {
  if (!p || !isNum(x) || !isNum(y)) return false;
  const x1 = prop(p, 'x1', NaN);
  const y1 = prop(p, 'y1', NaN);
  const x2 = prop(p, 'x2', NaN);
  const y2 = prop(p, 'y2', NaN);
  const width = prop(p, 'width', 1);
  const scale = prop(p, 'scale', 1);
  const ox = prop(p, 'x', 0);
  const oy = prop(p, 'y', 0);
  const rotation = prop(p, 'rotation', 0);
  const slack = tol === undefined || tol === null ? 0 : tol;
  if (!isNum(x1) || !isNum(y1) || !isNum(x2) || !isNum(y2)) return false;
  if (!isNum(width) || width < 0 || !isNum(scale) || !isNum(slack) || slack < 0) return false;
  if (!isNum(ox) || !isNum(oy) || !isNum(rotation)) return false;

  const local = rotatePoint(x, y, ox, oy, rotation);
  const d = distanceToSegment(local.x, local.y, x1 * scale, y1 * scale, x2 * scale, y2 * scale);
  return d <= width / 2 + slack;
}

/** Dispatch a document-space point to the shape test for the layer's type. */
export function layerAt(layer, x, y) {
  if (!layer || typeof layer !== 'object') return false;
  if (!isNum(x) || !isNum(y)) return false;
  switch (layer.type) {
    case 'rect':
      return rectAt(layer, x, y);
    case 'ellipse':
      return ellipseAt(layer, x, y);
    case 'polygon':
      return polygonAt(layer, layer.points, x, y);
    case 'line':
      return lineAt(layer, x, y, 0);
    default:
      return false;
  }
}
