/* Compose stage: owns the layout shell, the graph document and the compile loop.
   Submodules render into the containers built here; this module only wires them
   together through callbacks and the shared bus. */

import { bus } from '../core/bus.js';
import { getState, setState } from '../core/store.js';
import { el, clear } from '../core/dom.js';
import { fmtDuration, fmtNum } from '../core/format.js';
import { install as installKeys } from '../core/keys.js';
import { mount as mountToolbar } from './toolbar.js';
import { mount as mountPalette } from './palette.js';
import { mount as mountEditor } from './editor.js';
import { mount as mountInspector } from './inspector.js';
import { mount as mountPreview } from './preview.js';
import { mount as mountTimeline } from './timeline.js';
import { compileGraph } from './compile.js';
import { createHistory } from './history.js';
import { addNode, cloneGraph, parseGraph } from './graph.js';
import { downloadJson, EXAMPLES, graphFromScene } from './scene-io.js';
import { TEMPLATES, applyTemplate } from './templates.js';
import * as modal from '../ui/modal.js';

const COMPILE_DELAY = 150;
const HISTORY_LIMIT = 120;
const ADD_GUARD_MS = 40;
const CONTAINERS = ['toolbar', 'palette', 'graph', 'inspector', 'timeline', 'preview'];

function defaultScene() {
  return { name: 'untitled', width: 1280, height: 720, fps: 30, duration: 3, background: '#0b0f14', layers: [] };
}

function errorMessage(err) {
  return err && err.message ? String(err.message) : String(err || 'Unknown error');
}

/* Submodule calls are guarded so one broken panel cannot halt the compile loop. */
function call(handle, name, ...args) {
  if (!handle || typeof handle[name] !== 'function') return undefined;
  try {
    return handle[name](...args);
  } catch (err) {
    console.warn('compose: ' + name + ' failed', err);
    return undefined;
  }
}

function buildShell() {
  const shell = el('div', { class: 'af-compose' });
  const parts = {};
  for (const name of CONTAINERS) {
    parts[name] = el('div', { class: 'af-compose__' + name });
    shell.appendChild(parts[name]);
  }
  return { shell, parts };
}

export function mount(root) {
  const { shell, parts } = buildShell();
  root.appendChild(shell);

  const disposers = [];
  const listen = (type, fn) => disposers.push(bus.on(type, fn));

  const statusEl = el('div', { class: 'af-compose__hint af-hint', role: 'status', 'aria-live': 'polite' });
  const errorList = el('ul');
  const errorEl = el('div', { class: 'af-compose__hint af-hint', role: 'alert' }, errorList);
  errorEl.hidden = true;

  let graph = null;
  let compileTimer = 0;
  let lastSignature = null;
  let applying = false;
  let addCount = 0;
  let lastAdd = { type: '', at: 0 };

  /* The preview may redraw its children, so hints are re-attached after each draw. */
  function ensureOverlays() {
    for (const node of [statusEl, errorEl]) if (node.parentNode !== parts.preview) parts.preview.appendChild(node);
  }

  function setStatus(text, kind) {
    statusEl.textContent = text || '';
    if (kind) statusEl.dataset.kind = kind; else delete statusEl.dataset.kind;
  }

  function showErrors(errors) {
    clear(errorList);
    const items = errors.length > 0 ? errors : [{ message: 'Compile failed' }];
    for (const item of items) {
      const node = item && item.node ? String(item.node) + ': ' : '';
      errorList.appendChild(el('li', { text: node + String((item && item.message) || 'Compile failed') }));
    }
    errorEl.hidden = false;
    ensureOverlays();
  }

  const signatureOf = (value) => { try { return JSON.stringify(value); } catch (err) { return null; } };
  const cloneSnapshot = (value) => { try { return cloneGraph(value); } catch (err) { return value; } };

  function runCompile() {
    if (compileTimer) window.clearTimeout(compileTimer);
    compileTimer = 0;
    let result;
    try {
      result = compileGraph(graph);
    } catch (err) {
      result = { ok: false, scene: null, errors: [{ message: errorMessage(err) }], warnings: [] };
    }
    const errors = Array.isArray(result && result.errors) ? result.errors : [];
    const warnings = Array.isArray(result && result.warnings) ? result.warnings : [];
    const ok = !!(result && result.ok && result.scene);
    const compiled = ok ? result.scene : null;
    if (compiled) {
      setState({ scene: compiled });
      clear(errorList);
      errorEl.hidden = true;
      call(preview, 'setScene', compiled);
      call(timeline, 'setScene', compiled);
      ensureOverlays();
      const layers = Array.isArray(compiled.layers) ? compiled.layers.length : 0;
      let summary = 'Compiled · ' + fmtNum(layers, 0) + ' layer' + (layers === 1 ? '' : 's')
        + ' · ' + fmtDuration(compiled.duration || 0);
      if (warnings.length > 0) summary += ' · ' + warnings.length + ' warning' + (warnings.length === 1 ? '' : 's');
      setStatus(summary, 'ok');
    } else {
      setStatus('Compile failed · ' + errors.length + ' error' + (errors.length === 1 ? '' : 's'), 'danger');
      showErrors(errors);
    }
    bus.emit('compile:done', { ok: !!compiled, scene: compiled, errors, warnings });
  }

  function scheduleCompile() {
    if (compileTimer) window.clearTimeout(compileTimer);
    compileTimer = window.setTimeout(() => {
      compileTimer = 0;
      runCompile();
    }, COMPILE_DELAY);
  }

  function commit(next, opts) {
    const options = opts || {};
    if (!next || !Array.isArray(next.nodes)) return;
    const record = options.record !== false;
    const signature = signatureOf(next);
    if (record && signature !== null && signature === lastSignature) return;
    lastSignature = signature;
    graph = next;
    if (record) call(history, 'push', cloneSnapshot(next));
    if (!options.fromEditor) {
      applying = true;
      call(editor, 'setGraph', next);
      applying = false;
    }
    setState({ graph: next });
    scheduleCompile();
  }

  function stepHistory(direction) {
    if (!call(history, direction === 'undo' ? 'canUndo' : 'canRedo')) return;
    commit(call(history, direction), { record: false });
  }

  function nextSpot() {
    const index = addCount++;
    return { x: 80 + (index % 4) * 220, y: 60 + (Math.floor(index / 4) % 4) * 150 };
  }

  function addFromPalette(payload) {
    const type = typeof payload === 'string' ? payload : payload && payload.type;
    if (!type) return;
    const now = Date.now();
    /* The palette may report a pick through onAdd, the bus, or both. */
    if (type === lastAdd.type && now - lastAdd.at < ADD_GUARD_MS) return;
    lastAdd = { type, at: now };
    const spot = nextSpot();
    try {
      const next = addNode(graph, type, spot.x, spot.y);
      commit(next && Array.isArray(next.nodes) ? next : graph);
    } catch (err) {
      setStatus('Could not add ' + type + ': ' + errorMessage(err), 'danger');
    }
  }

  async function payloadOf(payload) {
    if (payload == null) return null;
    if (typeof payload === 'string') return payload;
    if (typeof payload.text === 'function') return payload.text();
    if (payload.file && typeof payload.file.text === 'function') return payload.file.text();
    return payload.json != null ? payload.json : payload;
  }

  function coerceGraph(raw) {
    if (raw == null) return null;
    const text = typeof raw === 'string' ? raw.trim() : JSON.stringify(raw);
    if (!text) return null;
    try {
      const candidate = parseGraph(text);
      if (candidate && Array.isArray(candidate.nodes)) return candidate;
    } catch (err) {
      /* Not a block graph; a scene document is tried below. */
    }
    try {
      const data = JSON.parse(text);
      return data && Array.isArray(data.layers) ? graphFromScene(data) : null;
    } catch (err) {
      return null;
    }
  }

  function applyDocument(next, label) {
    const copy = cloneSnapshot(next);
    call(history, 'reset', cloneSnapshot(copy));
    commit(copy, { record: false });
    call(editor, 'fit');
    setStatus(label, 'info');
  }

  async function handleImport(payload) {
    try {
      const next = coerceGraph(await payloadOf(payload));
      if (!next) {
        setStatus('Import failed: expected a block graph or a scene', 'danger');
        return;
      }
      applyDocument(next, 'Imported graph');
    } catch (err) {
      setStatus('Import failed: ' + errorMessage(err), 'danger');
    }
  }

  function handleExport() {
    if (!graph || !Array.isArray(graph.nodes)) {
      setStatus('Nothing to export yet', 'danger');
      return;
    }
    try {
      downloadJson('animforge-graph.json', cloneSnapshot(graph));
      setStatus('Exported animforge-graph.json', 'ok');
    } catch (err) {
      setStatus('Export failed: ' + errorMessage(err), 'danger');
    }
  }

  /* --- Template picker --------------------------------------------------- */

  let picker = null;

  function openTemplates() {
    const host = document.getElementById('modal-root');
    if (!host) {
      setStatus('Template picker unavailable: modal root is missing', 'danger');
      return;
    }
    if (!picker) picker = modal.mount(host);
    const grid = el('ul', { class: 'af-templates__grid' });
    const list = Array.isArray(TEMPLATES) ? TEMPLATES : [];
    if (list.length === 0) {
      grid.appendChild(el('li', { class: 'af-templates__empty', text: 'No templates are bundled with this build.' }));
    }
    for (const entry of list) {
      if (!entry || !entry.id) continue;
      const facts = [
        entry.settings ? fmtNum(entry.settings.width, 0) + ' x ' + fmtNum(entry.settings.height, 0) : '',
        entry.settings ? fmtDuration(entry.settings.duration || 0) : '',
      ].filter(Boolean);
      const card = el('button', {
        type: 'button',
        class: 'af-templates__card',
        'data-template': entry.id,
        on: { click: () => { useTemplate(entry.id); } },
      },
      el('span', { class: 'af-templates__name', text: String(entry.name || entry.id) }),
      el('span', { class: 'af-templates__desc', text: String(entry.description || '') }),
      Array.isArray(entry.tags) && entry.tags.length
        ? el('span', { class: 'af-templates__tags' },
            entry.tags.map((tag) => el('span', { class: 'af-templates__tag', text: String(tag) })))
        : null,
      el('span', { class: 'af-templates__meta' },
        facts.map((fact) => el('span', { text: fact }))));
      grid.appendChild(el('li', {}, card));
    }
    picker.open({
      title: 'Project templates',
      body: el('div', { class: 'af-templates' },
        el('p', { class: 'af-hint', text: 'Each template is a working block graph. Applying one replaces the current graph.' }),
        grid),
    });
  }

  function useTemplate(id) {
    const result = applyTemplate(id);
    if (!result || !result.ok || !result.graph) {
      const message = result && result.error && result.error.message
        ? result.error.message : 'Could not apply that template';
      setStatus(message, 'danger');
      return;
    }
    const entry = getTemplateName(id);
    applyDocument(result.graph, 'Loaded template' + (entry ? ': ' + entry : ''));
    if (picker) picker.close();
  }

  function getTemplateName(id) {
    const found = Array.isArray(TEMPLATES) ? TEMPLATES.find((item) => item && item.id === id) : null;
    return found && found.name ? String(found.name) : '';
  }

  function handleExample(payload) {
    const list = Array.isArray(EXAMPLES) ? EXAMPLES : [];
    const wanted = typeof payload === 'string' ? payload : (payload && (payload.id || payload.example)) || null;
    let entry = wanted ? list.find((item) => item && item.id === wanted) : null;
    if (!entry && payload && payload.graph) entry = { graph: payload.graph };
    if (!entry) entry = list[0] || null;
    if (!entry || !entry.graph) {
      setStatus('No example graph is available', 'danger');
      return;
    }
    applyDocument(entry.graph, 'Loaded example' + (entry.label ? ': ' + entry.label : ''));
  }

  const toolbar = mountToolbar(parts.toolbar) || {};
  const palette = mountPalette(parts.palette, { onAdd: addFromPalette }) || {};
  // Declared before the editor mounts: the editor may report a selection during
  // its own mount, and that callback reaches for the inspector handle.
  let inspector = null;
  const editor = mountEditor(parts.graph, {
    onGraphChange(next) {
      if (!applying) commit(next, { fromEditor: true });
    },
    onSelect(id) {
      const nodeId = id == null ? null : String(id);
      setState({ selection: { nodeId, layerName: null } });
      call(inspector, 'setSelection', nodeId);
    },
  }) || {};
  inspector = mountInspector(parts.inspector, { getGraph: () => getState().graph }) || {};
  const preview = mountPreview(parts.preview) || {};
  const timeline = mountTimeline(parts.timeline) || {};

  const history = createHistory(HISTORY_LIMIT);

  listen('palette:add', addFromPalette);
  listen('graph:change', (payload) => {
    if (applying) return;
    commit(payload && payload.nodes ? payload : payload && payload.graph);
  });
  listen('playhead:change', (payload) => {
    if (payload && typeof payload.time === 'number') call(preview, 'seek', payload.time);
  });
  listen('compose:compile', () => runCompile());
  listen('compose:import', (payload) => { void handleImport(payload); });
  listen('compose:export', handleExport);
  listen('compose:example', handleExample);
  listen('compose:templates', openTemplates);

  const keymap = installKeys({
    'mod+z': () => { stepHistory('undo'); return false; },
    'mod+shift+z': () => { stepHistory('redo'); return false; },
  }, { scope: shell });
  disposers.push(() => keymap.uninstall());

  // The editor reports an empty graph while it mounts, so "has a graph" is not
  // enough: seed whenever the stored graph has no nodes yet.
  const current = getState().graph;
  const currentHasNodes = !!(current && Array.isArray(current.nodes) && current.nodes.length);
  const example = Array.isArray(EXAMPLES) && EXAMPLES[0] && EXAMPLES[0].graph;
  const seeded = currentHasNodes
    ? current
    : (example ? cloneGraph(example) : graphFromScene(defaultScene()));
  lastSignature = signatureOf(seeded);
  graph = seeded;
  call(editor, 'setGraph', seeded);
  call(history, 'reset', cloneSnapshot(seeded));
  setState({ graph: seeded });
  runCompile();
  ensureOverlays();

  function unmount() {
    if (compileTimer) window.clearTimeout(compileTimer);
    compileTimer = 0;
    for (const off of disposers.splice(0)) {
      try {
        off();
      } catch (err) {
        console.warn('compose: cleanup failed', err);
      }
    }
    for (const handle of [timeline, preview, inspector, editor, palette, toolbar]) {
      call(handle, 'unmount');
    }
    if (shell.parentNode) shell.parentNode.removeChild(shell);
    graph = null;
  }

  return { unmount };
}
