/* Compose graph editor: renders block-graph nodes as absolutely positioned DOM,
   hands edge drawing to edges.js, and owns pan, zoom, selection and dragging. */

import { el, clear, svg as svgEl } from '../core/dom.js';
import { addEdge, moveNode, removeNode } from './graph.js';
import { renderEdges } from './edges.js';
import { getType } from './node-types.js';
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
const ZOOM_STEP = 1.2;
const FIT_PADDING = 48;
const DEFAULT_W = 180, DEFAULT_H = 96;
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

/* Graph arrays are mutated in place so callers keep object identity. */
function normalize(graph) {
  if (!graph || typeof graph !== 'object') return { version: 1, nodes: [], edges: [] };
  if (!Array.isArray(graph.nodes)) graph.nodes = [];
  if (!Array.isArray(graph.edges)) graph.edges = [];
  return graph;
}
function categoryOf(type) {
  if (type === 'scene.output') return 'output';
  const head = typeof type === 'string' ? type.split('.')[0] : '';
  return head === 'shape' || head === 'anim' ? head : '';
}

/* A catalog entry may be missing for graphs saved against a newer server. */
function typeDef(type) {
  try {
    const def = getType(type);
    return def && typeof def === 'object' ? def : null;
  } catch (err) { return null; }
}
function portsOf(def, key) {
  const list = def && Array.isArray(def[key]) ? def[key] : [];
  return list.filter((port) => port && port.id);
}
function paramsSummary(params) {
  const entries = Object.entries(params || {})
    .filter(([, value]) => value != null && value !== '' && typeof value !== 'object');
  return entries.slice(0, 3).map(([key, value]) => key + ' ' + String(value).slice(0, 14)).join(' · ');
}
function buildPort(node, port, dir) {
  const label = port.label || port.id;
  const attrs = { class: 'af-node__port af-node__port--' + dir, dataset: { nodeId: node.id, port: port.id, dir }, title: label };
  return el('span', attrs, el('span', { class: 'af-port-label', text: label }));
}
function buildPorts(node, def) {
  const inputs = el('div', { class: 'af-node__ports-col af-node__ports-col--in' });
  const outputs = el('div', { class: 'af-node__ports-col af-node__ports-col--out' });
  for (const port of portsOf(def, 'inputs')) inputs.appendChild(buildPort(node, port, 'in'));
  for (const port of portsOf(def, 'outputs')) outputs.appendChild(buildPort(node, port, 'out'));
  return el('div', { class: 'af-node__ports' }, inputs, outputs);
}
function buildNode(node) {
  const def = typeDef(node.type);
  const category = categoryOf(node.type);
  const style = { left: (node.x || 0) + 'px', top: (node.y || 0) + 'px' };
  const nodeEl = el('div', {
    class: 'af-node' + (category ? ' af-node--' + category : ''),
    dataset: { nodeId: node.id },
    style,
  });
  const title = (def && def.label) || node.type || node.id;
  nodeEl.appendChild(el('div', { class: 'af-node__header' },
    el('span', { class: 'af-node__title', text: title }),
    el('span', { class: 'af-node__type', text: node.type || '' })));
  nodeEl.appendChild(el('div', { class: 'af-node__body', text: paramsSummary(node.params) }));
  nodeEl.appendChild(buildPorts(node, def));
  return nodeEl;
}
function previewPath(a, b) {
  const bend = Math.max(40, Math.abs(b.x - a.x) * 0.5);
  return 'M' + a.x + ',' + a.y + ' C' + (a.x + bend) + ',' + a.y + ' ' + (b.x - bend) + ',' + b.y + ' ' + b.x + ',' + b.y;
}
function isEditable(target) {
  const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (!!target && target.isContentEditable === true);
}
export function mount(host, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const viewport = el('div', { class: 'af-compose__graph-inner', tabindex: '0' });
  const edgesSvg = svgEl('svg', { class: 'af-graph__edges', 'aria-hidden': 'true' });
  const layerEl = el('div', { class: 'af-graph__layer' });
  const hud = el('div', { class: 'af-graph__hud' });
  const view = { zoom: 1, panX: 24, panY: 24 };
  const nodeEls = new Map();
  const selection = new Set();
  let graph = normalize(null);
  let layout = {};
  let lastSelected = null;
  let spaceHeld = false;
  let live = true;

  layerEl.style.transformOrigin = edgesSvg.style.transformOrigin = '0 0';
  viewport.appendChild(edgesSvg);
  viewport.appendChild(layerEl);
  viewport.appendChild(hud);
  host.appendChild(viewport);
  const findNode = (id) => graph.nodes.find((node) => node && node.id === id) || null;
  const nodeElOf = (id) => nodeEls.get(id) || null;
  function emitSelection() {
    if (typeof options.onSelect !== 'function') return;
    const ids = Array.from(selection);
    options.onSelect(ids.length === 0 ? null : ids.length === 1 ? ids[0] : (lastSelected || ids[0]));
  }
  function emitGraphChange() {
    if (typeof options.onGraphChange === 'function') options.onGraphChange(graph);
  }
  function paintSelection() {
    for (const [nodeId, nodeEl] of nodeEls) {
      const picked = selection.has(nodeId);
      nodeEl.classList.toggle('af-node--selected', picked);
      nodeEl.classList.toggle('af-node--multi', picked && selection.size > 1);
    }
  }
  function select(id, additive) {
    if (!id) {
      selection.clear();
      lastSelected = null;
    } else if (additive && selection.has(id)) {
      selection.delete(id);
      lastSelected = id;
    } else {
      if (!additive) selection.clear();
      selection.add(id);
      lastSelected = id;
    }
    paintSelection();
    emitSelection();
  }
  function applyTransform() {
    const t = 'translate(' + view.panX + 'px, ' + view.panY + 'px) scale(' + view.zoom + ')';
    layerEl.style.transform = t;
    edgesSvg.style.transform = t;
  }
  function zoomAround(localX, localY, nextZoom) {
    const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    const worldX = (localX - view.panX) / view.zoom;
    const worldY = (localY - view.panY) / view.zoom;
    view.zoom = zoom;
    view.panX = localX - worldX * zoom;
    view.panY = localY - worldY * zoom;
    applyTransform();
  }

  /* Port anchors are world units, so edges.js never needs to know the zoom. */
  function computeLayout() {
    const next = {};
    for (const node of graph.nodes) {
      if (!node || !node.id) continue;
      const nodeEl = nodeElOf(node.id);
      const entry = {
        x: node.x || 0, y: node.y || 0,
        w: nodeEl ? nodeEl.offsetWidth : DEFAULT_W, h: nodeEl ? nodeEl.offsetHeight : DEFAULT_H,
        inputs: {}, outputs: {},
      };
      if (nodeEl) {
        const box = nodeEl.getBoundingClientRect();
        for (const portEl of nodeEl.querySelectorAll('.af-node__port')) {
          const port = portEl.dataset.port;
          if (!port) continue;
          const rect = portEl.getBoundingClientRect();
          const side = portEl.dataset.dir === 'out' ? entry.outputs : entry.inputs;
          side[port] = {
            x: entry.x + (rect.left + rect.width / 2 - box.left) / view.zoom,
            y: entry.y + (rect.top + rect.height / 2 - box.top) / view.zoom,
          };
        }
      }
      next[node.id] = entry;
    }
    return next;
  }
  function syncEdges() {
    layout = computeLayout();
    const entries = Object.values(layout);
    const width = entries.reduce((max, entry) => Math.max(max, entry.x + entry.w), 0) + 1;
    const height = entries.reduce((max, entry) => Math.max(max, entry.y + entry.h), 0) + 1;
    edgesSvg.setAttribute('width', width + 'px');
    edgesSvg.setAttribute('height', height + 'px');
    edgesSvg.style.width = width + 'px';
    edgesSvg.style.height = height + 'px';
    edgesSvg.style.overflow = 'visible';
    renderEdges(edgesSvg, graph, layout, { zoom: view.zoom });
  }
  function render() {
    if (!live) return;
    clear(layerEl);
    nodeEls.clear();
    for (const node of graph.nodes) {
      if (!node || !node.id) continue;
      const nodeEl = buildNode(node);
      nodeEls.set(node.id, nodeEl);
      layerEl.appendChild(nodeEl);
    }
    select(lastSelected && nodeEls.has(lastSelected) ? lastSelected : null, false);
    syncEdges();
  }
  function dragListeners(onMove, onEnd) {
    const move = (ev) => onMove(ev);
    const finish = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      onEnd(ev);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }
  function startPan(ev) {
    const at = { x: ev.clientX, y: ev.clientY, panX: view.panX, panY: view.panY };
    dragListeners((moveEv) => {
      view.panX = at.panX + (moveEv.clientX - at.x);
      view.panY = at.panY + (moveEv.clientY - at.y);
      applyTransform();
    }, () => {});
  }
  function startNodeDrag(ev, node, nodeEl) {
    const startX = ev.clientX;
    const startY = ev.clientY;
    const picked = selection.has(node.id) ? graph.nodes.filter((n) => n && selection.has(n.id)) : [node];
    const origins = picked.map((n) => ({ node: n, x: n.x || 0, y: n.y || 0 }));
    const mark = (on) => origins.forEach((o) => {
      const target = nodeElOf(o.node.id);
      if (target) target.classList.toggle('af-node--dragging', on);
    });
    mark(true);
    if (nodeEl && nodeEl.setPointerCapture) nodeEl.setPointerCapture(ev.pointerId);
    dragListeners((moveEv) => {
      const dx = (moveEv.clientX - startX) / view.zoom;
      const dy = (moveEv.clientY - startY) / view.zoom;
      for (const origin of origins) {
        moveNode(graph, origin.node.id, origin.x + dx, origin.y + dy);
        const target = nodeElOf(origin.node.id);
        if (target) {
          target.style.left = origin.node.x + 'px';
          target.style.top = origin.node.y + 'px';
        }
      }
      syncEdges();
    }, () => {
      mark(false);
      if (nodeEl && nodeEl.hasPointerCapture && nodeEl.hasPointerCapture(ev.pointerId)) {
        nodeEl.releasePointerCapture(ev.pointerId);
      }
      emitGraphChange();
    });
  }
  function portAnchor(nodeId, port, dir) {
    const entry = layout[nodeId];
    if (!entry) return null;
    const side = dir === 'out' ? entry.outputs : entry.inputs;
    return side[port] || null;
  }
  function worldPoint(ev) {
    const rect = viewport.getBoundingClientRect();
    return { x: (ev.clientX - rect.left - view.panX) / view.zoom, y: (ev.clientY - rect.top - view.panY) / view.zoom };
  }
  function startPortDrag(ev, portEl) {
    const nodeId = portEl.dataset.nodeId;
    const port = portEl.dataset.port;
    const dir = portEl.dataset.dir === 'out' ? 'out' : 'in';
    if (!nodeId || !port) return;
    ev.preventDefault();
    const anchor = portAnchor(nodeId, port, dir) || worldPoint(ev);
    const path = svgEl('path', { class: 'af-edge af-edge--preview', d: previewPath(anchor, anchor) });
    edgesSvg.appendChild(path);
    dragListeners((moveEv) => {
      const point = worldPoint(moveEv);
      path.setAttribute('d', dir === 'out' ? previewPath(anchor, point) : previewPath(point, anchor));
    }, (endEv) => {
      path.remove();
      const dropped = document.elementFromPoint(endEv.clientX, endEv.clientY);
      const targetPort = dropped && dropped.closest ? dropped.closest('.af-node__port') : null;
      if (!targetPort) return;
      const targetDir = targetPort.dataset.dir === 'out' ? 'out' : 'in';
      const targetNode = targetPort.dataset.nodeId;
      const targetPortId = targetPort.dataset.port;
      if (targetDir === dir || !targetNode || !targetPortId || targetNode === nodeId) return;
      if (dir === 'out') addEdge(graph, nodeId, port, targetNode, targetPortId);
      else addEdge(graph, targetNode, targetPortId, nodeId, port);
      render();
      emitGraphChange();
    });
  }
  function onPointerDown(ev) {
    const target = ev.target;
    if (!live || ev.button !== 0) return;
    if (!target.closest || target.closest('.af-graph__hud')) return;
    const portEl = target.closest('.af-node__port');
    if (portEl) return startPortDrag(ev, portEl);
    const nodeEl = target.closest('.af-node');
    const node = nodeEl ? findNode(nodeEl.dataset.nodeId) : null;
    if (node && !spaceHeld) {
      ev.preventDefault();
      if (viewport.focus) viewport.focus({ preventScroll: true });
      select(node.id, ev.shiftKey);
      startNodeDrag(ev, node, nodeEl);
      return;
    }
    if (!ev.shiftKey) select(null, false);
    startPan(ev);
  }
  function onWheel(ev) {
    ev.preventDefault();
    const rect = viewport.getBoundingClientRect();
    zoomAround(ev.clientX - rect.left, ev.clientY - rect.top, view.zoom * Math.exp(-ev.deltaY * 0.0015));
  }
  function onDoubleClick(ev) {
    if (typeof options.onNodeDoubleClick !== 'function') return;
    const nodeEl = ev.target.closest ? ev.target.closest('.af-node') : null;
    if (nodeEl && nodeEl.dataset.nodeId) options.onNodeDoubleClick(nodeEl.dataset.nodeId);
  }
  function deleteSelection() {
    let changed = false;
    for (const id of Array.from(selection)) {
      if (!findNode(id)) continue;
      removeNode(graph, id);
      changed = true;
    }
    selection.clear();
    lastSelected = null;
    render();
    if (changed) emitGraphChange();
  }
  function onKeyDown(ev) {
    if (!live || isEditable(ev.target)) return;
    if (ev.target !== document.body && !viewport.contains(ev.target)) return;
    if (ev.key === ' ') spaceHeld = true;
    if (ev.key === 'Escape') return select(null, false);
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && selection.size) {
      ev.preventDefault();
      deleteSelection();
    }
  }
  function onKeyUp(ev) {
    if (ev.key === ' ') spaceHeld = false;
  }
  function fit() {
    const rect = viewport.getBoundingClientRect();
    const entries = Object.values(layout);
    if (!entries.length || !rect.width || !rect.height) {
      Object.assign(view, { zoom: 1, panX: 24, panY: 24 });
      applyTransform();
      return;
    }
    const minX = Math.min(...entries.map((entry) => entry.x));
    const minY = Math.min(...entries.map((entry) => entry.y));
    const width = Math.max(Math.max(...entries.map((entry) => entry.x + entry.w)) - minX, 1);
    const height = Math.max(Math.max(...entries.map((entry) => entry.y + entry.h)) - minY, 1);
    view.zoom = clamp(Math.min(
      (rect.width - FIT_PADDING * 2) / width,
      (rect.height - FIT_PADDING * 2) / height,
    ), MIN_ZOOM, MAX_ZOOM);
    view.panX = (rect.width - width * view.zoom) / 2 - minX * view.zoom;
    view.panY = (rect.height - height * view.zoom) / 2 - minY * view.zoom;
    applyTransform();
  }
  function focusNode(id) {
    const node = findNode(id);
    if (!node) return;
    if (!nodeElOf(id)) render();
    const entry = layout[id];
    const rect = viewport.getBoundingClientRect();
    const width = entry ? entry.w : DEFAULT_W, height = entry ? entry.h : DEFAULT_H;
    view.panX = rect.width / 2 - ((node.x || 0) + width / 2) * view.zoom;
    view.panY = rect.height / 2 - ((node.y || 0) + height / 2) * view.zoom;
    applyTransform();
    select(id, false);
  }
  function hudButton(label, text, handler) {
    const attrs = { class: 'af-graph__hud-btn', type: 'button', 'aria-label': label, title: label, on: { click: handler } };
    return el('button', attrs, text);
  }
  function zoomCentre(factor) {
    const rect = viewport.getBoundingClientRect();
    zoomAround(rect.width / 2, rect.height / 2, view.zoom * factor);
  }
  hud.appendChild(hudButton('Zoom in', '+', () => zoomCentre(ZOOM_STEP)));
  hud.appendChild(hudButton('Zoom out', '−', () => zoomCentre(1 / ZOOM_STEP)));
  hud.appendChild(hudButton('Fit graph', 'Fit', () => fit()));
  viewport.addEventListener('pointerdown', onPointerDown);
  viewport.addEventListener('wheel', onWheel, { passive: false });
  viewport.addEventListener('dblclick', onDoubleClick);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  applyTransform();
  render();
  return {
    unmount() {
      if (!live) return;
      live = false;
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('dblclick', onDoubleClick);
      clear(layerEl);
      nodeEls.clear();
      selection.clear();
      if (viewport.parentNode) viewport.parentNode.removeChild(viewport);
    },
    setGraph(next) {
      graph = normalize(next);
      selection.clear();
      lastSelected = null;
      render();
      emitSelection();
    },
    getGraph: () => graph,
    render,
    fit,
    focusNode,
    getView: () => ({ zoom: view.zoom, panX: view.panX, panY: view.panY }),
  };
}
