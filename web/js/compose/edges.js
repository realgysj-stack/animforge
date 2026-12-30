/* Edge geometry and rendering for the compose graph.
   Paths are plain cubic beziers with horizontal control handles, so links read as
   left-to-right flow regardless of where the ports sit. Everything here is pure except
   renderEdges/clearEdges, which only touch the SVG layer handed in by editor.js. */

import { svg as svgNode } from '../core/dom.js';

/* Reach limits for the control handles. Below 40px a short link turns into a straight
   diagonal and loses its direction cue; above 160px long links balloon into loops. */
const CTRL_MIN = 40;
const CTRL_MAX = 160;
const CTRL_RATIO = 0.5;

/* Samples per edge for hit testing. Enough that the polyline stays within a pixel of the
   true curve at normal zoom, cheap enough to run on every pointer move. */
const HIT_SAMPLES = 24;

const MARKER_ID = 'af-edge-arrow';

/* Stroke values are authored as CSS custom properties and applied through inline style,
   because presentation attributes do not resolve var() in every browser. Components.css
   can still override them with .af-edge rules. */
export const EDGE_STYLE = {
  stroke: 'var(--af-border-strong)',
  activeStroke: 'var(--af-accent)',
  strokeWidth: 2,
  dash: '6 4',
};

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPoint(point) {
  return Boolean(point) && isFiniteNumber(point.x) && isFiniteNumber(point.y);
}

/* Keeps the d strings short and stable so identical layouts produce identical markup. */
function round(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

/* Shared by edgePath and the hit-test sampler so both trace the exact same curve. */
function controlPoints(from, to, opts) {
  const ratio = isFiniteNumber(opts.curvature) ? opts.curvature : CTRL_RATIO;
  const lo = isFiniteNumber(opts.minControl) ? opts.minControl : CTRL_MIN;
  const hi = isFiniteNumber(opts.maxControl) ? opts.maxControl : CTRL_MAX;
  const gap = Math.abs(to.x - from.x);
  const reach = clamp(gap * ratio, lo, Math.max(lo, hi));
  return {
    c1: { x: from.x + reach, y: from.y },
    c2: { x: to.x - reach, y: to.y },
  };
}

/**
 * SVG path data for one link, curving horizontally out of `from` and into `to`.
 * Returns an empty string when either anchor is unusable, so callers can skip the link.
 */
export function edgePath(from, to, opts = {}) {
  if (!isPoint(from) || !isPoint(to)) return '';
  const { c1, c2 } = controlPoints(from, to, opts || {});
  return [
    `M ${round(from.x)} ${round(from.y)}`,
    `C ${round(c1.x)} ${round(c1.y)} ${round(c2.x)} ${round(c2.y)} ${round(to.x)} ${round(to.y)}`,
  ].join(' ');
}

/* Layout is either a Map or a plain object keyed by node id. */
function getLayoutNode(layout, id) {
  if (!layout) return null;
  if (typeof layout.get === 'function') return layout.get(id) || null;
  if (typeof layout === 'object') return layout[id] || null;
  return null;
}

/* Port coordinates live under inputs/outputs; a missing port means "do not draw this
   link" rather than a guess, so half-known graphs never show phantom edges. */
function anchorFor(layout, nodeId, portId, kind) {
  const node = getLayoutNode(layout, nodeId);
  if (!node) return null;
  const ports = node[kind];
  if (!ports) return null;
  const anchor = ports[portId];
  return isPoint(anchor) ? anchor : null;
}

function toIdSet(ids) {
  if (!ids) return null;
  if (typeof ids.has === 'function' && typeof ids.add === 'function') return ids;
  if (Array.isArray(ids)) return new Set(ids);
  return null;
}

/* One marker shared by every path: subtle, fixed size in user units so zooming the graph
   does not inflate it, and pointing at the anchor the curve ends on. */
function ensureMarker(svgRoot) {
  const markers = svgRoot.querySelectorAll ? Array.from(svgRoot.querySelectorAll('marker')) : [];
  if (markers.some((marker) => marker.id === MARKER_ID)) return MARKER_ID;

  const arrow = svgNode('path', {
    d: 'M 0 0 L 10 5 L 0 10 Z',
    style: { fill: EDGE_STYLE.stroke },
  });
  const marker = svgNode(
    'marker',
    {
      id: MARKER_ID,
      viewBox: '0 0 10 10',
      refX: 10,
      refY: 5,
      markerWidth: 10,
      markerHeight: 10,
      markerUnits: 'userSpaceOnUse',
      orient: 'auto',
    },
    arrow,
  );
  svgRoot.appendChild(svgNode('defs', { class: 'af-edge__defs' }, marker));
  return MARKER_ID;
}

function edgeAttrs(edge, d, active, markerId) {
  const attrs = {
    class: active ? 'af-edge af-edge--active' : 'af-edge',
    d,
    fill: 'none',
    'stroke-width': String(EDGE_STYLE.strokeWidth),
    'stroke-dasharray': EDGE_STYLE.dash,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    /* Only the stroke is hittable, so a path never steals clicks from the canvas behind it. */
    'pointer-events': 'stroke',
    'vector-effect': 'non-scaling-stroke',
    'marker-end': `url(#${markerId})`,
    style: { stroke: active ? EDGE_STYLE.activeStroke : EDGE_STYLE.stroke },
  };
  if (edge.id != null) attrs['data-edge-id'] = String(edge.id);
  return attrs;
}

/**
 * Draws one path.af-edge per link into `svg`. Links whose node or port is absent from the
 * layout are skipped. Returns the created path elements.
 */
export function renderEdges(svgRoot, graph, layout, opts = {}) {
  if (!svgRoot) return [];
  const options = opts || {};
  const markerId = ensureMarker(svgRoot);

  const previous = svgRoot.querySelectorAll ? Array.from(svgRoot.querySelectorAll('path.af-edge')) : [];
  for (const path of previous) path.remove();

  const edges = graph && Array.isArray(graph.edges) ? graph.edges : [];
  const activeIds = toIdSet(options.activeEdgeIds);
  const drawn = [];
  for (const edge of edges) {
    if (!edge || edge.id == null) continue;
    const from = anchorFor(layout, edge.from, edge.fromPort, 'outputs');
    const to = anchorFor(layout, edge.to, edge.toPort, 'inputs');
    if (!from || !to) continue;
    /* Default curve settings only: hitEdge traces the same fixed geometry, so rendering
       with custom control points would put the clickable line off the drawn one. */
    const d = edgePath(from, to);
    if (!d) continue;
    const active = Boolean(activeIds && activeIds.has(edge.id));
    const path = svgNode('path', edgeAttrs(edge, d, active, markerId));
    svgRoot.appendChild(path);
    drawn.push(path);
  }
  return drawn;
}

/**
 * Distance-to-segment search over the sampled curve, so picking a link never depends on
 * SVG hit testing (which also fails when the layer has pointer-events disabled).
 * Returns the closest edge id within `tolerance`, else null.
 */
export function hitEdge(graph, layout, x, y, tolerance = 6) {
  const edges = graph && Array.isArray(graph.edges) ? graph.edges : [];
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || edges.length === 0) return null;
  const tol = isFiniteNumber(tolerance) && tolerance >= 0 ? tolerance : 6;

  let bestId = null;
  let bestDistance = Infinity;
  for (const edge of edges) {
    if (!edge || edge.id == null) continue;
    const from = anchorFor(layout, edge.from, edge.fromPort, 'outputs');
    const to = anchorFor(layout, edge.to, edge.toPort, 'inputs');
    if (!from || !to) continue;

    const { c1, c2 } = controlPoints(from, to, {});
    let prevX = from.x;
    let prevY = from.y;
    for (let step = 1; step <= HIT_SAMPLES; step += 1) {
      const t = step / HIT_SAMPLES;
      const point = cubicAt(from, c1, c2, to, t);
      const distance = distanceToSegment(x, y, prevX, prevY, point.x, point.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestId = edge.id;
      }
      prevX = point.x;
      prevY = point.y;
    }
  }
  return bestDistance <= tol ? bestId : null;
}

function cubicAt(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * c1.x + c * c2.x + d * p3.x,
    y: a * p0.y + b * c1.y + c * c2.y + d * p3.y,
  };
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Removes everything renderEdges owns, leaving any other markup in the layer alone. */
export function clearEdges(svgRoot) {
  if (!svgRoot) return;
  const owned = svgRoot.querySelectorAll
    ? Array.from(svgRoot.querySelectorAll('path.af-edge, defs.af-edge__defs'))
    : [];
  for (const node of owned) node.remove();
}
