/* Block graph data model (contract §7.2, §8.1).
 *
 * Pure data helpers: no DOM, no imports, no side effects beyond the graph that
 * the caller owns. Every mutator returns the same graph object so callers can
 * chain, and rejection paths never leave a half-written graph behind.
 *
 * The node catalogue is mirrored here rather than imported so this module stays
 * dependency-free; the types, ports and defaults match `GET /blocks` (§7.3) and
 * `src/animforge/blocks.py`. A mismatch would show up as a compile error, so
 * keep the two tables in step when the catalogue changes.
 */

export const GRAPH_VERSION = 1;

const SCENE_DEFAULTS = {
  name: 'untitled',
  width: 1280,
  height: 720,
  fps: 30,
  duration: 3,
  background: '#0b0f14',
};

/* Catalog order: scene output, shapes, then animation nodes. */
const NODE_SPECS = {
  'scene.output': { params: {}, inputs: [{ id: 'layers', multiple: true }], outputs: [] },
  'shape.rect': {
    params: {
      name: '', x: 640, y: 360, w: 480, h: 280, radius: 0,
      color: '#ffffff', opacity: 1, rotation: 0, z: 0,
    },
    inputs: [{ id: 'keyframes', multiple: true }],
    outputs: [{ id: 'out' }],
  },
  'shape.ellipse': {
    params: {
      name: '', x: 640, y: 360, rx: 200, ry: 200,
      color: '#ffffff', opacity: 1, rotation: 0, z: 0,
    },
    inputs: [{ id: 'keyframes', multiple: true }],
    outputs: [{ id: 'out' }],
  },
  'shape.polygon': {
    params: {
      name: '', x: 640, y: 360,
      points: [[640, 200], [800, 480], [480, 480]], scale: 1,
      color: '#ffffff', opacity: 1, rotation: 0, z: 0,
    },
    inputs: [{ id: 'keyframes', multiple: true }],
    outputs: [{ id: 'out' }],
  },
  'shape.line': {
    params: {
      name: '', x: 640, y: 360, x1: 540, y1: 360, x2: 740, y2: 360, width: 4,
      color: '#ffffff', opacity: 1, rotation: 0, z: 0,
    },
    inputs: [{ id: 'keyframes', multiple: true }],
    outputs: [{ id: 'out' }],
  },
  'anim.track': {
    params: { property: 'x', easing: 'linear' },
    inputs: [{ id: 'keyframes', multiple: true }],
    outputs: [{ id: 'out' }],
  },
  'anim.keyframe': {
    params: { property: 'x', t: 0, value: 0, easing: 'linear' },
    inputs: [],
    outputs: [{ id: 'out' }],
  },
};

const NODE_TYPES = Object.keys(NODE_SPECS);

export const SHAPE_TYPES = NODE_TYPES.filter((t) => t.startsWith('shape.'));

export function getTypeSpec(type) {
  return Object.prototype.hasOwnProperty.call(NODE_SPECS, type) ? NODE_SPECS[type] : null;
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepClone(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      /* Fall through to JSON for values the structured clone algorithm rejects. */
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function toNumber(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function finiteOr(value, fallback) {
  const n = toNumber(value);
  return n === null ? fallback : n;
}

function positiveOr(value, fallback) {
  const n = toNumber(value);
  return n === null || n <= 0 ? fallback : n;
}

function normaliseScene(scene) {
  const source = isPlainObject(scene) ? scene : {};
  const name = typeof source.name === 'string' && source.name.trim()
    ? source.name
    : SCENE_DEFAULTS.name;
  const background = typeof source.background === 'string' && source.background.trim()
    ? source.background
    : SCENE_DEFAULTS.background;
  return {
    name,
    width: positiveOr(source.width, SCENE_DEFAULTS.width),
    height: positiveOr(source.height, SCENE_DEFAULTS.height),
    fps: positiveOr(source.fps, SCENE_DEFAULTS.fps),
    duration: positiveOr(source.duration, SCENE_DEFAULTS.duration),
    background,
  };
}

function nextId(items, prefix) {
  /* Scan existing ids rather than counting so deleted nodes never free an id
   * for reuse; reused ids would silently rewire history and edges. */
  let max = 0;
  const pattern = new RegExp('^' + prefix + '(\\d+)$');
  for (const item of items) {
    const match = pattern.exec(String(item && item.id));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return prefix + (max + 1);
}

function findNode(graph, id) {
  if (!graph || !Array.isArray(graph.nodes)) return null;
  for (const node of graph.nodes) {
    if (node && node.id === id) return node;
  }
  return null;
}

function portSpec(type, portId, side) {
  const spec = getTypeSpec(type);
  if (!spec) return null;
  const ports = side === 'input' ? spec.inputs : spec.outputs;
  return ports.find((port) => port.id === portId) || null;
}

function mergeParams(type, params) {
  const spec = getTypeSpec(type);
  const defaults = spec ? deepClone(spec.params) : {};
  if (!isPlainObject(params)) return defaults;
  const merged = { ...defaults };
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    merged[key] = deepClone(value);
  }
  return merged;
}

export function createGraph(scene) {
  return {
    version: GRAPH_VERSION,
    scene: normaliseScene(scene),
    nodes: [],
    edges: [],
  };
}

export function addNode(graph, type, x, y, params) {
  if (!getTypeSpec(type)) {
    throw new Error('unknown node type ' + JSON.stringify(type) + ' (known: '
      + NODE_TYPES.join(', ') + ')');
  }
  const node = {
    id: nextId(graph.nodes, 'n'),
    type,
    x: finiteOr(x, 0),
    y: finiteOr(y, 0),
    params: mergeParams(type, params),
  };
  graph.nodes.push(node);
  return graph;
}

export function removeNode(graph, id) {
  const index = graph.nodes.findIndex((node) => node && node.id === id);
  if (index === -1) return graph;
  graph.nodes.splice(index, 1);
  graph.edges = graph.edges.filter((edge) => edge.from !== id && edge.to !== id);
  return graph;
}

export function moveNode(graph, id, x, y) {
  const node = findNode(graph, id);
  const nx = toNumber(x);
  const ny = toNumber(y);
  if (!node || nx === null || ny === null) return graph;
  node.x = nx;
  node.y = ny;
  return graph;
}

export function getNode(graph, id) {
  return findNode(graph, id);
}

export function nodesOfType(graph, type) {
  if (!graph || !Array.isArray(graph.nodes)) return [];
  return graph.nodes.filter((node) => node && node.type === type);
}

export function addEdge(graph, from, fromPort, to, toPort) {
  const fromNode = findNode(graph, from);
  const toNode = findNode(graph, to);
  if (!fromNode || !toNode) return null;
  if (from === to) return null;
  if (!portSpec(fromNode.type, fromPort, 'output')) return null;
  const input = portSpec(toNode.type, toPort, 'input');
  if (!input) return null;
  const duplicate = graph.edges.some((edge) => edge.from === from
    && edge.fromPort === fromPort && edge.to === to && edge.toPort === toPort);
  if (duplicate) return null;
  if (!input.multiple) {
    const occupied = graph.edges.some((edge) => edge.to === to && edge.toPort === toPort);
    if (occupied) return null;
  }
  const edge = { id: nextId(graph.edges, 'e'), from, fromPort, to, toPort };
  graph.edges.push(edge);
  return edge;
}

export function removeEdge(graph, id) {
  const index = graph.edges.findIndex((edge) => edge && edge.id === id);
  if (index === -1) return graph;
  graph.edges.splice(index, 1);
  return graph;
}

export function edgesInto(graph, nodeId, port) {
  if (!graph || !Array.isArray(graph.edges)) return [];
  return graph.edges.filter((edge) => edge && edge.to === nodeId
    && (port === undefined || port === null || edge.toPort === port));
}

export function topoOrder(graph) {
  const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : [];
  const ids = nodes.map((node) => node.id);
  const known = new Set(ids);
  const indegree = new Map(ids.map((id) => [id, 0]));
  const outgoing = new Map(ids.map((id) => [id, []]));
  const edges = graph && Array.isArray(graph.edges) ? graph.edges : [];
  for (const edge of edges) {
    if (!edge || !known.has(edge.from) || !known.has(edge.to) || edge.from === edge.to) continue;
    outgoing.get(edge.from).push(edge.to);
    indegree.set(edge.to, indegree.get(edge.to) + 1);
  }
  const queue = ids.filter((id) => indegree.get(id) === 0);
  const order = [];
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    order.push(id);
    for (const target of outgoing.get(id)) {
      indegree.set(target, indegree.get(target) - 1);
      if (indegree.get(target) === 0) queue.push(target);
    }
  }
  /* A cycle would otherwise drop its nodes; append them in node order so the
   * caller still gets a stable, complete list. */
  if (order.length < ids.length) {
    for (const id of ids) {
      if (!order.includes(id)) order.push(id);
    }
  }
  return order;
}

export function cloneGraph(graph) {
  return deepClone(serialize(graph));
}

export function serialize(graph) {
  const source = isPlainObject(graph) ? graph : {};
  const nodes = Array.isArray(source.nodes) ? source.nodes : [];
  const edges = Array.isArray(source.edges) ? source.edges : [];
  return {
    version: GRAPH_VERSION,
    scene: normaliseScene(source.scene),
    nodes: nodes.filter(isPlainObject).map((node) => ({
      id: String(node.id),
      type: String(node.type),
      x: finiteOr(node.x, 0),
      y: finiteOr(node.y, 0),
      params: isPlainObject(node.params) ? deepClone(node.params) : {},
    })),
    edges: edges.filter(isPlainObject).map((edge) => ({
      id: String(edge.id),
      from: String(edge.from),
      fromPort: String(edge.fromPort),
      to: String(edge.to),
      toPort: String(edge.toPort),
    })),
  };
}

export function parseGraph(json) {
  let data = json;
  if (typeof json === 'string') {
    try {
      data = JSON.parse(json);
    } catch (err) {
      throw new Error('graph JSON is not valid JSON: ' + err.message);
    }
  }
  if (!isPlainObject(data)) {
    throw new Error('graph must be a JSON object, got ' + typeof data);
  }
  if (data.version !== GRAPH_VERSION) {
    throw new Error('unsupported graph version ' + JSON.stringify(data.version)
      + ' (expected ' + GRAPH_VERSION + ')');
  }
  if (!Array.isArray(data.nodes)) {
    throw new Error('graph.nodes must be an array');
  }
  if (!Array.isArray(data.edges)) {
    throw new Error('graph.edges must be an array');
  }
  const nodes = [];
  const ids = new Set();
  data.nodes.forEach((raw, index) => {
    if (!isPlainObject(raw)) {
      throw new Error('graph.nodes[' + index + '] must be an object');
    }
    if (typeof raw.id !== 'string' || raw.id === '') {
      throw new Error('graph.nodes[' + index + '].id must be a non-empty string');
    }
    if (ids.has(raw.id)) {
      throw new Error('graph.nodes[' + index + '] duplicates node id ' + JSON.stringify(raw.id));
    }
    if (typeof raw.type !== 'string' || raw.type === '') {
      throw new Error('node ' + JSON.stringify(raw.id) + ' needs a string type');
    }
    ids.add(raw.id);
    nodes.push({
      id: raw.id,
      type: raw.type,
      x: finiteOr(raw.x, 0),
      y: finiteOr(raw.y, 0),
      params: isPlainObject(raw.params) ? deepClone(raw.params) : {},
    });
  });
  const edges = [];
  const edgeIds = new Set();
  data.edges.forEach((raw, index) => {
    if (!isPlainObject(raw)) {
      throw new Error('graph.edges[' + index + '] must be an object');
    }
    if (typeof raw.id !== 'string' || raw.id === '') {
      throw new Error('graph.edges[' + index + '].id must be a non-empty string');
    }
    if (edgeIds.has(raw.id)) {
      throw new Error('graph.edges[' + index + '] duplicates edge id ' + JSON.stringify(raw.id));
    }
    for (const key of ['from', 'fromPort', 'to', 'toPort']) {
      if (typeof raw[key] !== 'string' || raw[key] === '') {
        throw new Error('edge ' + JSON.stringify(raw.id) + ' needs a string ' + key);
      }
    }
    for (const end of ['from', 'to']) {
      if (!ids.has(raw[end])) {
        throw new Error('edge ' + JSON.stringify(raw.id) + ' references missing node '
          + JSON.stringify(raw[end]));
      }
    }
    edgeIds.add(raw.id);
    edges.push({
      id: raw.id,
      from: raw.from,
      fromPort: raw.fromPort,
      to: raw.to,
      toPort: raw.toPort,
    });
  });
  return {
    version: GRAPH_VERSION,
    scene: normaliseScene(data.scene),
    nodes,
    edges,
  };
}

export function graphStats(graph) {
  const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : [];
  const edges = graph && Array.isArray(graph.edges) ? graph.edges : [];
  let shapes = 0;
  let keyframes = 0;
  let tracks = 0;
  for (const node of nodes) {
    if (!node) continue;
    if (typeof node.type === 'string' && node.type.startsWith('shape.')) shapes += 1;
    else if (node.type === 'anim.keyframe') keyframes += 1;
    else if (node.type === 'anim.track') tracks += 1;
  }
  return { nodes: nodes.length, edges: edges.length, shapes, keyframes, tracks };
}
