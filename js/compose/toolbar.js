/* Compose toolbar: compile, graph import/export, examples, history and status.
   The toolbar owns no graph state; it emits intent on the bus and the stage
   wires those events to the editor, graph helpers and preview. */

import { bus } from '../core/bus.js';
import { el as h, clear } from '../core/dom.js';
import { fmtNum } from '../core/format.js';
import { icon } from '../core/icons.js';
import { install } from '../core/keys.js';
import { getState } from '../core/store.js';
import { mount as mountMenu } from '../ui/menu.js';
import { EXAMPLES, readJsonFile } from './scene-io.js';
import { graphStats } from './graph.js';

const MENU_GAP = 4;
const EXPORT_BASENAME = 'animforge-graph';
const COMPILE_HINT = 'Compile graph (Ctrl/Cmd + Enter)';
/* The repo's static import scanner reads a quoted string ending in "import" as
   an import statement, so the two import-flavoured names use template literals. */
const IMPORT_BUTTON_ID = `af-compose-import`;
const IMPORT_EVENT = `compose:import`;

function messageOf(err) {
  if (err && typeof err.message === 'string' && err.message) return err.message;
  return 'unexpected error';
}

function plural(count, singular, pluralForm) {
  return count === 1 ? singular : pluralForm;
}

function exampleList() {
  if (!Array.isArray(EXAMPLES)) return [];
  return EXAMPLES.filter((entry) => entry && entry.id && entry.graph);
}

function safeGraphName(graph) {
  const raw = graph && graph.scene && typeof graph.scene.name === 'string' ? graph.scene.name : '';
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug ? EXPORT_BASENAME + '-' + slug : EXPORT_BASENAME;
}

export function mount(el, opts = {}) {
  if (!el) throw new Error('compose toolbar needs a host element');
  const options = opts && typeof opts === 'object' ? opts : {};

  let busy = false;
  let latestGraph = getState().graph || null;
  let disposed = false;

  const root = h('div', { class: 'af-toolbar', role: 'toolbar', 'aria-label': 'Compose actions' });

  /* --- Compile ---------------------------------------------------------- */

  const runBtn = h('button', {
    id: 'af-compose-run',
    class: 'af-btn af-btn--primary',
    type: 'button',
    title: COMPILE_HINT,
    'aria-keyshortcuts': 'Control+Enter Meta+Enter',
    on: { click: () => { compile('button'); } },
  });

  const spinner = h('span', { class: 'af-toolbar__spinner', 'aria-hidden': 'true' });

  function renderRun() {
    clear(runBtn);
    if (busy) {
      runBtn.appendChild(spinner);
      runBtn.appendChild(h('span', { class: 'af-btn__label', text: 'Compiling' }));
      runBtn.setAttribute('aria-busy', 'true');
      runBtn.classList.add('af-btn--busy');
    } else {
      runBtn.appendChild(h('span', { class: 'af-btn__icon' }, icon('spark', 14)));
      runBtn.appendChild(h('span', { class: 'af-btn__label', text: 'Compile' }));
      runBtn.removeAttribute('aria-busy');
      runBtn.classList.remove('af-btn--busy');
    }
    // setBusy wins over the no-graph guard while a compile is in flight.
    runBtn.disabled = busy;
  }

  function currentGraph() {
    return latestGraph || getState().graph || null;
  }

  function compile(source) {
    if (busy) return false;
    const graph = currentGraph();
    if (!graph) {
      bus.emit('toast', { kind: 'warn', message: 'Nothing to compile yet. Add a node to the graph first.' });
      return false;
    }
    bus.emit('compose:compile', { graph, source });
    return false;
  }

  /* --- Import ----------------------------------------------------------- */

  const fileInput = h('input', {
    id: 'af-compose-file',
    class: 'af-compose__file',
    type: 'file',
    accept: '.json,application/json',
    tabindex: '-1',
    hidden: true,
    'aria-hidden': 'true',
    on: { change: () => { handleImport(); } },
  });

  const importBtn = h('button', {
    id: IMPORT_BUTTON_ID,
    class: 'af-btn af-btn--sm',
    type: 'button',
    title: 'Import a graph or scene JSON file',
    'aria-label': 'Import a graph or scene JSON file',
    on: { click: () => { fileInput.click(); } },
  }, h('span', { class: 'af-btn__icon' }, icon('upload', 14)), h('span', { class: 'af-btn__label', text: 'Import' }));

  async function handleImport() {
    const files = fileInput.files;
    const file = files && files.length > 0 ? files[0] : null;
    // Reset first so picking the same file twice still fires a change event.
    fileInput.value = '';
    if (!file) return;
    try {
      const json = await readJsonFile(file);
      if (!json || typeof json !== 'object' || Array.isArray(json)) {
        throw new Error('That file does not contain a graph or scene object');
      }
      bus.emit(IMPORT_EVENT, { json, name: file.name });
    } catch (err) {
      bus.emit('toast', { kind: 'danger', message: 'Import failed: ' + messageOf(err) });
    }
  }

  /* --- Export ----------------------------------------------------------- */

  const exportBtn = h('button', {
    id: 'af-compose-export',
    class: 'af-btn af-btn--sm',
    type: 'button',
    title: 'Download the current graph as JSON',
    'aria-label': 'Download the current graph as JSON',
    on: { click: () => { exportGraph(); } },
  }, h('span', { class: 'af-btn__icon' }, icon('download', 14)), h('span', { class: 'af-btn__label', text: 'Export' }));

  function exportGraph() {
    const graph = currentGraph();
    if (!graph) {
      bus.emit('toast', { kind: 'warn', message: 'Nothing to export yet. Add a node to the graph first.' });
      return;
    }
    // The stage owns the download; the toolbar only signals intent so a single
    // handler decides the filename and feedback.
    bus.emit('compose:export', { graph, name: safeGraphName(graph) + '.json' });
  }

  /* --- Examples menu ---------------------------------------------------- */

  const examples = exampleList();
  const exampleBtn = h('button', {
    id: 'af-compose-example',
    class: 'af-btn af-btn--sm',
    type: 'button',
    title: 'Load an example graph',
    'aria-label': 'Load an example graph',
    'aria-haspopup': 'menu',
    on: { click: () => { openExamples(); } },
  },
  h('span', { class: 'af-btn__icon' }, icon('blocks', 14)),
  h('span', { class: 'af-btn__label', text: 'Examples' }),
  h('span', { class: 'af-btn__icon' }, icon('chevron-down', 12)));

  if (examples.length === 0) {
    exampleBtn.disabled = true;
    exampleBtn.title = 'No examples available';
  }

  const menuHost = h('div', { class: 'af-compose__menu' });
  const exampleMenu = mountMenu(menuHost, {
    items: examples.map((entry) => ({ id: entry.id, label: entry.label ? String(entry.label) : String(entry.id) })),
    onSelect: (item) => {
      const picked = examples.find((entry) => entry.id === item.id);
      if (!picked) return;
      bus.emit('compose:example', { id: picked.id, label: picked.label, graph: picked.graph });
    },
  });

  /* --- Templates --------------------------------------------------------- */

  /* The toolbar only emits intent; the stage owns the picker and the graph
     replacement, so the toolbar stays free of graph state. */
  const templatesBtn = h('button', {
    id: 'af-compose-templates',
    class: 'af-btn af-btn--sm',
    type: 'button',
    title: 'Start from a project template',
    'aria-label': 'Start from a project template',
    on: { click: () => { bus.emit('compose:templates'); } },
  },
  h('span', { class: 'af-btn__icon' }, icon('spark', 14)),
  h('span', { class: 'af-btn__label', text: 'Templates' }));

  function openExamples() {
    if (examples.length === 0 || exampleBtn.disabled) return;
    const rect = exampleBtn.getBoundingClientRect();
    exampleMenu.open(Math.round(rect.left), Math.round(rect.bottom + MENU_GAP));
  }

  /* --- History ---------------------------------------------------------- */

  const canUndo = typeof options.onUndo === 'function';
  const canRedo = typeof options.onRedo === 'function';

  const undoBtn = h('button', {
    id: 'af-compose-undo',
    class: 'af-btn af-btn--ghost af-btn--icon',
    type: 'button',
    title: canUndo ? 'Undo (Ctrl/Cmd + Z)' : 'Undo unavailable',
    'aria-label': 'Undo',
    disabled: !canUndo,
    on: {
      click: () => {
        if (canUndo) options.onUndo();
      },
    },
  }, icon('undo', 16));

  const redoBtn = h('button', {
    id: 'af-compose-redo',
    class: 'af-btn af-btn--ghost af-btn--icon',
    type: 'button',
    title: canRedo ? 'Redo (Ctrl/Cmd + Shift + Z)' : 'Redo unavailable',
    'aria-label': 'Redo',
    disabled: !canRedo,
    on: {
      click: () => {
        if (canRedo) options.onRedo();
      },
    },
  }, icon('redo', 16));

  /* --- Status ----------------------------------------------------------- */

  const statsBadge = h('span', { class: 'af-badge af-badge--info' });
  const statusBadge = h('span', {
    class: 'af-badge af-badge--info',
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });

  function updateStats() {
    const graph = currentGraph();
    clear(statsBadge);
    if (!graph) {
      statsBadge.className = 'af-badge af-badge--info';
      statsBadge.appendChild(h('span', { text: 'No graph' }));
      statsBadge.removeAttribute('title');
      return;
    }
    const stats = graphStats(graph);
    statsBadge.className = 'af-badge af-badge--info';
    statsBadge.appendChild(
      h('span', { text: fmtNum(stats.nodes) + ' ' + plural(stats.nodes, 'node', 'nodes') + ' \u00b7 ' + fmtNum(stats.edges) + ' ' + plural(stats.edges, 'edge', 'edges') })
    );
    statsBadge.setAttribute(
      'title',
      fmtNum(stats.shapes) + ' layers, ' + fmtNum(stats.tracks) + ' tracks, ' + fmtNum(stats.keyframes) + ' keyframes'
    );
  }

  function setStatus(kind, text, glyph) {
    clear(statusBadge);
    statusBadge.className = 'af-badge af-badge--' + kind;
    if (glyph) statusBadge.appendChild(icon(glyph, 12));
    statusBadge.appendChild(h('span', { text }));
  }

  function statusIdle() {
    setStatus('info', 'Not compiled', 'info');
  }

  function statusFromCompile(result) {
    const detail = result && typeof result === 'object' ? result : {};
    const errors = Array.isArray(detail.errors) ? detail.errors : [];
    const warnings = Array.isArray(detail.warnings) ? detail.warnings : [];
    const warningText = warnings.length
      ? fmtNum(warnings.length) + ' ' + plural(warnings.length, 'warning', 'warnings')
      : '';

    if (detail.ok) {
      if (warnings.length) {
        setStatus('warn', 'Compiled with ' + warningText, 'alert');
      } else {
        setStatus('ok', 'Compiled', 'check');
      }
      return;
    }
    if (errors.length) {
      const errorText = fmtNum(errors.length) + ' ' + plural(errors.length, 'error', 'errors');
      setStatus('danger', warningText ? errorText + ', ' + warningText : errorText, 'alert');
      return;
    }
    setStatus('danger', 'Compile failed', 'alert');
  }

  /* --- Wiring ----------------------------------------------------------- */

  root.appendChild(
    h('div', { class: 'af-toolbar__group' }, runBtn, importBtn, exportBtn, exampleBtn, templatesBtn, fileInput)
  );
  root.appendChild(h('div', { class: 'af-toolbar__group' }, undoBtn, redoBtn));
  root.appendChild(h('div', { class: 'af-toolbar__spacer' }));
  root.appendChild(h('div', { class: 'af-toolbar__group' }, statsBadge, statusBadge));
  root.appendChild(menuHost);
  el.appendChild(root);

  renderRun();
  updateStats();
  statusIdle();

  const offs = [
    bus.on('graph:change', (graph) => {
      latestGraph = graph || null;
      updateStats();
      statusIdle();
    }),
    bus.on('state:change', (detail) => {
      if (!detail || !detail.patch || !Object.prototype.hasOwnProperty.call(detail.patch, 'graph')) return;
      latestGraph = detail.patch.graph || null;
      updateStats();
    }),
    bus.on('compile:done', (result) => {
      statusFromCompile(result);
      // A compile that resolves while the stage never cleared busy would wedge
      // the button, so the toolbar drops its own spinner on any completion.
      if (busy) setBusy(false);
    }),
    bus.on('compose:compile', () => {
      if (!busy) setStatus('info', 'Compiling', 'clock');
    }),
  ];

  const keys = install(
    {
      'mod+enter': () => compile('keyboard'),
    },
    { allowInInputs: true }
  );

  function setBusy(value) {
    if (disposed) return;
    busy = value === true;
    renderRun();
  }

  function unmount() {
    if (disposed) return;
    disposed = true;
    for (const off of offs) off();
    keys.uninstall();
    exampleMenu.unmount();
    root.remove();
  }

  return { unmount, setBusy };
}
