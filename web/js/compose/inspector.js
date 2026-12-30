/* Property inspector for the selected block node (contract §8.1).
 *
 * The panel is driven entirely by the node catalogue in node-types.js: one
 * section per parameter group, one field per parameter. Edits mutate the node's
 * params on the live graph object and announce it with `graph:change` — the graph
 * helpers mutate in place, so keeping the same reference is what lets the canvas
 * and the compiler see the change without a full rebuild.
 *
 * Numeric edits deliberately never re-render the panel. Rebuilding fields on each
 * commit would throw the focused input away mid-typing, so the only thing that
 * follows an edit is the header summary line.
 */

import { el, clear, on } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { select, setPath } from '../core/store.js';
import { fmtNum } from '../core/format.js';
import { icon } from '../core/icons.js';
import { mount as mountField } from '../ui/field.js';
import { attach as attachTooltip, detach as detachTooltip } from '../ui/tooltip.js';
import { mount as mountEmpty } from '../ui/empty.js';
import { NODE_TYPES } from './node-types.js';
import { getNode, removeNode } from './graph.js';

/* Sections are rendered in this order; empty groups are skipped. `general` holds
   whatever a node exposes that is not geometry, transform, style or timing —
   today that is only the layer name. */
const GROUPS = [
  { id: 'general', label: 'General' },
  { id: 'transform', label: 'Transform' },
  { id: 'geometry', label: 'Geometry' },
  { id: 'style', label: 'Style' },
  { id: 'timing', label: 'Timing' },
];

const GROUP_MEMBERS = {
  general: ['name'],
  transform: ['x', 'y', 'rotation', 'scale', 'origin'],
  geometry: ['w', 'h', 'height', 'radius', 'rx', 'ry', 'points', 'x1', 'y1', 'x2', 'y2'],
  // `width` is stroke width on shape.line, so it belongs with the paint params.
  style: ['color', 'fill', 'stroke', 'opacity', 'z', 'width'],
  timing: ['property', 't', 'value', 'easing', 'duration', 'delay', 'time'],
};

const GROUP_OF = (() => {
  const lookup = new Map();
  for (const group of GROUPS) {
    for (const key of GROUP_MEMBERS[group.id]) lookup.set(key, group.id);
  }
  return lookup;
})();

const SUMMARY_LIMIT = 3;

function groupOf(key) {
  return GROUP_OF.get(key) || 'general';
}

/* Param value with the catalogue default as fallback, so a node built by an older
   graph still shows something sensible. */
function paramValue(node, key, spec) {
  const params = node && node.params ? node.params : {};
  if (Object.prototype.hasOwnProperty.call(params, key) && params[key] !== undefined) {
    return params[key];
  }
  return spec && spec.default !== undefined ? spec.default : null;
}

function fieldKind(spec) {
  switch (spec.type) {
    case 'number':
      return 'number';
    case 'int':
      return 'int';
    case 'color':
      return 'color';
    case 'enum':
      return 'select';
    case 'bool':
      return 'checkbox';
    case 'text':
      return 'textarea';
    default:
      return 'text';
  }
}

function formatScalar(spec, value) {
  if (value == null || value === '') return '';
  if (spec.type === 'number' || spec.type === 'int') {
    const num = Number(value);
    if (!Number.isFinite(num)) return '';
    const step = Number(spec.step);
    const digits = Number.isFinite(step) && step > 0 && step < 1 ? 2 : 0;
    return fmtNum(num, digits);
  }
  if (spec.type === 'bool') return value ? 'on' : 'off';
  return String(value);
}

/* One-line digest of the node's leading params; the only thing that updates while
   a field is being edited. */
function summarise(def, node) {
  const parts = [];
  for (const key of Object.keys(def.params)) {
    if (parts.length >= SUMMARY_LIMIT) break;
    const spec = def.params[key];
    if (spec.type === 'points') continue;
    const shown = formatScalar(spec, paramValue(node, key, spec));
    if (!shown) continue;
    parts.push((spec.label || key) + ' ' + shown);
  }
  return parts.length ? parts.join(' · ') : 'No values yet';
}

function parsePoints(raw) {
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const points = [];
  for (const point of parsed) {
    if (!Array.isArray(point) || point.length < 2) return null;
    const x = Number(point[0]);
    const y = Number(point[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push([x, y]);
  }
  return points;
}

export function mount(host, opts = {}) {
  if (!host) throw new Error('inspector.mount needs an element');
  const options = opts || {};

  const panel = el('div', { class: 'af-inspector' });
  host.appendChild(panel);

  let selectionId = null;
  let summaryNode = null;
  let emptyHandle = null;
  const fields = [];
  const tooltips = [];
  const swatches = [];

  function readGraph() {
    if (typeof options.getGraph === 'function') return options.getGraph();
    const graph = select('graph');
    return graph || null;
  }

  function commit(graph) {
    if (!graph) return;
    if (typeof options.onChange === 'function') options.onChange(graph);
    // With no owner callback the store is the graph of record, so keep it in step
    // or the next read would hand back the pre-edit object.
    else if (select('graph')) setPath('graph', graph);
    bus.emit('graph:change', graph);
  }

  function teardown() {
    for (const field of fields) field.unmount();
    fields.length = 0;
    for (const target of tooltips) detachTooltip(target);
    tooltips.length = 0;
    swatches.length = 0;
    if (emptyHandle) {
      emptyHandle.unmount();
      emptyHandle = null;
    }
    summaryNode = null;
    clear(panel);
  }

  function showEmpty(title, message, iconName) {
    teardown();
    emptyHandle = mountEmpty(panel, {
      icon: icon(iconName),
      title,
      message,
    });
  }

  function refreshSummary(node) {
    if (!summaryNode) return;
    const def = NODE_TYPES[node.type];
    if (!def) return;
    summaryNode.textContent = summarise(def, node);
  }

  function refreshSwatch(key, value) {
    for (const entry of swatches) {
      if (entry.key === key) entry.node.style.backgroundColor = String(value);
    }
  }

  function writeParam(nodeId, key, value) {
    const graph = readGraph();
    if (!graph) return;
    // Re-resolve the node: an import or undo may have swapped the graph since the
    // field was built, which would leave a stale node reference behind.
    const node = getNode(graph, nodeId);
    if (!node) return;
    if (!node.params || typeof node.params !== 'object') node.params = {};
    node.params[key] = value;
    commit(graph);
    refreshSummary(node);
    const spec = NODE_TYPES[node.type] && NODE_TYPES[node.type].params[key];
    if (spec && spec.type === 'color') refreshSwatch(key, value);
  }

  function buildPointsField(node, key, spec) {
    const label = spec.label || key;
    const current = paramValue(node, key, spec);
    const wrap = el('div', { class: 'af-inspector__field' });
    const control = mountField(wrap, {
      label,
      type: 'textarea',
      value: JSON.stringify(current == null ? [] : current),
      onChange(raw) {
        const points = parsePoints(raw);
        if (!points) {
          console.warn('inspector: "' + key + '" needs JSON like [[x, y], ...]');
          return;
        }
        writeParam(node.id, key, points);
      },
    });
    fields.push(control);
    return wrap;
  }

  function buildField(node, key, spec) {
    if (spec.type === 'points') return buildPointsField(node, key, spec);

    const label = spec.label || key;
    const wrap = el('div', { class: 'af-inspector__field' });
    const kind = fieldKind(spec);
    const control = mountField(wrap, {
      label,
      type: kind,
      value: paramValue(node, key, spec),
      min: spec.min != null ? spec.min : null,
      max: spec.max != null ? spec.max : null,
      step: spec.step != null ? spec.step : null,
      options: Array.isArray(spec.options) ? spec.options : [],
      onChange(value) {
        writeParam(node.id, key, value);
      },
    });
    fields.push(control);

    if (spec.type === 'color') {
      const swatch = el('span', {
        class: 'af-inspector__swatch',
        'aria-hidden': 'true',
        style: { backgroundColor: String(paramValue(node, key, spec) || '#000000') },
      });
      swatches.push({ key, node: swatch });
      wrap.appendChild(swatch);
    }

    if (spec.help) {
      // The help button sits outside the field's <label> so pressing it never
      // forwards a click to the input.
      const help = el('button', {
        class: 'af-inspector__help',
        type: 'button',
        'aria-label': label + ' help',
        text: '?',
      });
      attachTooltip(help, spec.help);
      tooltips.push(help);
      wrap.appendChild(help);
    }

    return wrap;
  }

  function buildHeader(node, def) {
    const header = el('header', { class: 'af-inspector__header' });

    header.appendChild(
      el(
        'div',
        { class: 'af-inspector__heading' },
        el('h2', { class: 'af-inspector__name', text: def.label || node.type }),
        el('span', { class: 'af-inspector__id af-mono', text: node.id }),
      ),
    );

    if (def.description) {
      header.appendChild(el('p', { class: 'af-inspector__desc', text: def.description }));
    }

    summaryNode = el('p', { class: 'af-inspector__summary', text: summarise(def, node) });
    header.appendChild(summaryNode);

    const remove = el(
      'button',
      {
        class: 'af-inspector__delete',
        type: 'button',
        'aria-label': 'Delete node ' + node.id,
      },
      icon('trash', 16),
      el('span', { text: 'Delete node' }),
    );
    on(remove, 'click', () => deleteNode(node.id));
    header.appendChild(remove);

    return header;
  }

  function deleteNode(nodeId) {
    const graph = readGraph();
    if (!graph) return;
    removeNode(graph, nodeId);
    commit(graph);
    selectionId = null;
    render();
    // The selection pointed at something that no longer exists, so tell the rest of
    // the stage before anyone tries to use it.
    bus.emit('selection:change', { nodeId: null, layerName: null });
  }

  function buildSections(node, def) {
    const fragment = document.createDocumentFragment();
    const keys = Object.keys(def.params);

    if (keys.length === 0) {
      fragment.appendChild(
        el('p', { class: 'af-inspector__note', text: 'This node has no editable parameters.' }),
      );
      return fragment;
    }

    for (const group of GROUPS) {
      const members = keys.filter((key) => groupOf(key) === group.id);
      if (members.length === 0) continue;
      const section = el('section', { class: 'af-inspector__section' });
      section.appendChild(el('h3', { class: 'af-inspector__title', text: group.label }));
      for (const key of members) section.appendChild(buildField(node, key, def.params[key]));
      fragment.appendChild(section);
    }

    return fragment;
  }

  function render() {
    const graph = readGraph();
    const node = selectionId == null || !graph ? null : getNode(graph, selectionId);

    if (!node) {
      showEmpty(
        'Select a node',
        'Choose a node on the canvas to edit its parameters.',
        'blocks',
      );
      return;
    }

    const def = NODE_TYPES[node.type];
    if (!def) {
      showEmpty(
        'Unknown node type',
        'No inspector is available for "' + node.type + '".',
        'alert',
      );
      return;
    }

    teardown();
    panel.appendChild(buildHeader(node, def));
    panel.appendChild(buildSections(node, def));
  }

  function setSelection(nodeId) {
    selectionId = nodeId == null || nodeId === '' ? null : String(nodeId);
    render();
  }

  const offSelection = bus.on('selection:change', (detail) => {
    if (!detail || typeof detail !== 'object') return;
    const next = detail.nodeId == null ? null : String(detail.nodeId);
    if (next === selectionId) return;
    selectionId = next;
    render();
  });

  // A node can disappear from the graph without the inspector being told (undo,
  // import, delete on the canvas). Only that case forces a rebuild; ordinary
  // `graph:change` traffic must leave the fields — and the caret — alone.
  const offGraph = bus.on('graph:change', () => {
    if (selectionId == null) return;
    // Judge against the graph we would render from, not the event payload: a stage
    // that has not stored the new graph yet would otherwise force a rebuild that
    // throws away the focused field for no gain.
    const graph = readGraph();
    const stillThere = Boolean(graph) && Array.isArray(graph.nodes)
      && graph.nodes.some((entry) => entry && entry.id === selectionId);
    if (!stillThere) render();
  });

  function unmount() {
    offSelection();
    offGraph();
    teardown();
    clear(panel);
    if (panel.parentNode) panel.parentNode.removeChild(panel);
  }

  setSelection(options.selection ? options.selection.nodeId : null);

  return { unmount, setSelection };
}
