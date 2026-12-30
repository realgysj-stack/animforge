/* Code stage (contract §8.2, §13).
 *
 * Owns the .af-code grid, the language sidebar and the editor/output surfaces.
 * Submodules (toolbar, editor, json-editor) mount inside the containers built
 * here; everything the stage writes to the store goes through the code slice so
 * a remount restores the user's language and mode.
 */

import { API_BASE } from '../core/api.js';
import { bus } from '../core/bus.js';
import { clear, el, on, qs } from '../core/dom.js';
import { fmtNum } from '../core/format.js';
import { icon } from '../core/icons.js';
import { getState, setPath, setState, subscribe } from '../core/store.js';
import { mount as mountEmpty } from '../ui/empty.js';
import { mount as mountToast } from '../ui/toast.js';
import { LANGUAGES, loadLanguage } from './registry.js';
import { mount as mountToolbar } from './toolbar.js';
import { mount as mountEditor } from './editor.js';
import { format as formatJson, mount as mountJsonEditor } from './json-editor.js';

const MODES = ['client', 'snippet', 'scene'];
const MODE_LABELS = { client: 'REST client', snippet: 'Snippet', scene: 'Scene JSON' };
const VALIDATE_DELAY = 160;

function messageOf(err) {
  if (err && err.message) return String(err.message);
  return String(err);
}

function countErrors(n) {
  return n === 1 ? '1 error' : n + ' errors';
}

export function mount(root) {
  if (!root) throw new Error('code stage mount needs a root element');

  const initial = getState();
  const initialCode = initial && initial.code ? initial.code : {};
  const langById = new Map(LANGUAGES.map((entry) => [String(entry.id), entry]));

  let lang = typeof initialCode.lang === 'string' && initialCode.lang ? initialCode.lang : 'python';
  if (!langById.has(lang) && LANGUAGES.length) lang = String(LANGUAGES[0].id);
  let mode = MODES.includes(initialCode.mode) ? initialCode.mode : 'client';

  let destroyed = false;
  let langModule = null;
  let loadSeq = 0;
  let surface = null;
  let lastSource = '';
  let lastSceneJson = '';
  let lastParseOk = true;
  let filterText = '';
  let inputTimer = 0;
  let toolbarHandle = null;
  let toastHandle = null;
  const revokeTimers = new Set();

  /* ---------- layout ---------- */

  const toolbarEl = el('div', { class: 'af-code__toolbar' });
  const sidebarEl = el('div', { class: 'af-code__sidebar' });
  const editorEl = el('div', { class: 'af-code__editor' });
  const outputEl = el('div', { class: 'af-code__output' });
  const statusEl = el('div', { class: 'af-code__status' });

  const filterInput = el('input', {
    class: 'af-input af-code__filter',
    type: 'search',
    placeholder: 'Filter languages',
    'aria-label': 'Filter languages',
  });
  const listEl = el('div', { class: 'af-code__langs' });
  sidebarEl.append(
    el('div', { class: 'af-code__sidebar-head' },
      el('label', { class: 'af-field__label', for: 'af-code-filter', text: 'Languages' }),
      filterInput),
    listEl);
  filterInput.id = 'af-code-filter';

  const statusBadge = el('span', { class: 'af-badge', text: 'Idle' });
  const statusText = el('span', { class: 'af-hint' });
  statusEl.append(statusBadge, statusText);

  const outputBody = el('div', { class: 'af-panel__body' });
  outputEl.append(
    el('div', { class: 'af-panel__header' },
      el('h2', { class: 'af-panel__title', text: 'Output' })),
    outputBody);

  const shell = el('div', { class: 'af-code' },
    toolbarEl, sidebarEl, editorEl, outputEl, statusEl);
  root.append(shell);

  /* ---------- notifications ---------- */

  function notify(kind, message) {
    if (toastHandle) {
      toastHandle.show({ kind, message });
      return;
    }
    bus.emit('toast', { kind, message });
  }

  const toastRoot = qs('#toast-root');
  if (toastRoot) {
    try {
      toastHandle = mountToast(toastRoot);
    } catch (err) {
      console.warn('code stage: toast unavailable', err);
    }
  }

  /* ---------- status + output ---------- */

  function setStatus(label, detail, kind) {
    statusBadge.textContent = label;
    statusBadge.className = 'af-badge' + (kind ? ' af-badge--' + kind : '');
    statusText.textContent = detail || '';
  }

  function renderErrors(title, rows) {
    clear(outputBody);
    outputBody.append(el('p', { class: 'af-code__output-title', text: title }));
    if (!rows.length) {
      outputBody.append(el('p', { class: 'af-hint', text: 'No problems found.' }));
      return;
    }
    const list = el('div', { class: 'af-code__errors' });
    for (const row of rows) {
      list.append(el('div', { class: 'af-code__error' },
        el('span', { class: 'af-code__error-label', text: row.label }),
        el('span', { class: 'af-code__error-msg', text: row.message })));
    }
    outputBody.append(list);
  }

  function renderSourceSummary(source) {
    const entry = langById.get(lang);
    const label = entry ? String(entry.label) : lang;
    const ext = entry && entry.ext ? String(entry.ext) : 'txt';
    clear(outputBody);
    outputBody.append(
      el('p', { class: 'af-code__meta', text: MODE_LABELS[mode] + ' for ' + label + ' (.' + ext + ')' }),
      el('p', { class: 'af-code__meta', text: fmtNum(source ? source.split('\n').length : 0) + ' lines, ' + fmtNum(source ? source.length : 0) + ' characters' }));
  }

  /* ---------- language sidebar ---------- */

  const langButtons = [];
  const groupNodes = [];
  const families = new Map();
  for (const entry of LANGUAGES) {
    const family = entry.family ? String(entry.family) : 'other';
    if (!families.has(family)) families.set(family, []);
    families.get(family).push(entry);
  }

  function applyFilter() {
    const needle = filterText.trim().toLowerCase();
    for (const item of langButtons) {
      const hay = (String(item.entry.label) + ' ' + String(item.entry.id) + ' ' + String(item.entry.family || '')).toLowerCase();
      item.button.hidden = Boolean(needle) && !hay.includes(needle);
    }
    for (const group of groupNodes) {
      const visible = langButtons.some((item) => item.group === group.node && !item.button.hidden);
      group.node.hidden = !visible;
    }
  }

  function syncActiveLang() {
    for (const item of langButtons) {
      const active = String(item.entry.id) === lang;
      item.button.classList.toggle('af-code__lang--active', active);
      item.button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function buildLanguageList() {
    clear(listEl);
    langButtons.length = 0;
    groupNodes.length = 0;
    for (const [family, entries] of families) {
      const groupNode = el('div', { class: 'af-code__group', dataset: { family } },
        el('div', { class: 'af-code__family', text: family }));
      groupNodes.push({ family, node: groupNode });
      for (const entry of entries) {
        const button = el('button', {
          class: 'af-code__lang',
          type: 'button',
          'aria-pressed': 'false',
          dataset: { lang: String(entry.id) },
          on: { click: () => selectLanguage(String(entry.id)) },
        },
        el('span', { class: 'af-code__lang-name', text: String(entry.label) }),
        el('span', { class: 'af-code__lang-ext', text: '.' + String(entry.ext) }));
        langButtons.push({ entry, button, group: groupNode });
        groupNode.append(button);
      }
      listEl.append(groupNode);
    }
    applyFilter();
    syncActiveLang();
  }

  /* ---------- surfaces (editor, json editor, empty state) ---------- */

  function disposeSurface() {
    if (!surface) {
      clear(editorEl);
      return;
    }
    const current = surface;
    surface = null;
    try {
      current.handle.unmount();
    } catch (err) {
      console.warn('code stage: surface unmount failed', err);
    }
    clear(editorEl);
  }

  function showNotice(kind, title, message) {
    disposeSurface();
    const handle = mountEmpty(editorEl, {
      icon: icon(kind === 'danger' ? 'alert' : 'code', 24),
      title,
      message,
    });
    surface = { kind: 'empty', handle };
  }

  function ensureEditor() {
    if (surface && surface.kind === 'editor') return surface.handle;
    disposeSurface();
    const handle = mountEditor(editorEl);
    surface = { kind: 'editor', handle };
    return handle;
  }

  function ensureJsonEditor() {
    if (surface && surface.kind === 'json') return surface.handle;
    disposeSurface();
    const handle = mountJsonEditor(editorEl, { onValidate: handleSceneValidation });
    surface = { kind: 'json', handle };
    const scene = getState().scene;
    if (scene && typeof scene === 'object') {
      try {
        handle.setValue(scene);
        lastSceneJson = JSON.stringify(scene);
        lastParseOk = true;
      } catch (err) {
        console.warn('code stage: could not load the scene', err);
      }
    }
    return handle;
  }

  /* The editor's own onValidate pass reports parsed documents; this earlier pass
     catches syntax errors, which that callback can never see. */
  function onEditorInput() {
    if (destroyed || mode !== 'scene') return;
    if (!surface || surface.kind !== 'json') return;
    /* Pessimistic until the editor's debounced parse agrees: the format action
       must never rewrite a half-typed document from a stale value. */
    lastParseOk = false;
    scheduleValidation();
  }

  function scheduleValidation() {
    if (inputTimer) clearTimeout(inputTimer);
    inputTimer = setTimeout(() => {
      inputTimer = 0;
      evaluateScene();
    }, VALIDATE_DELAY);
  }

  function readScene(handle) {
    const raw = handle.getValue();
    if (raw == null) return null;
    if (typeof raw === 'string') {
      const text = raw.trim();
      if (!text) return null;
      return JSON.parse(text);
    }
    if (typeof raw === 'object') return raw;
    return null;
  }

  function commitScene(scene) {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return false;
    lastSceneJson = JSON.stringify(scene);
    setState({ scene });
    bus.emit('scene:change', scene);
    return true;
  }

  /* json-editor debounces the full validate.js pass and hands the result here.
     It only fires for text that parsed, so this is the "valid JSON" moment the
     store and the other stages should hear about, problems or not. */
  function handleSceneValidation(result) {
    if (destroyed || mode !== 'scene') return;
    if (!surface || surface.kind !== 'json') return;
    lastParseOk = true;
    const errors = result && Array.isArray(result.errors) ? result.errors : [];
    let scene = null;
    try {
      scene = readScene(surface.handle);
    } catch (err) {
      scene = null;
    }
    commitScene(scene);
    if (result && result.ok !== false && errors.length === 0) {
      setStatus('Valid', 'Scene JSON is valid', 'ok');
      renderErrors('Scene validation', []);
      return;
    }
    setStatus(errors.length ? countErrors(errors.length) : 'Invalid', 'Scene JSON saved with problems to fix', 'warn');
    renderErrors('Scene validation', errors.map((item) => ({
      label: item && item.path ? String(item.path) : 'scene',
      message: item && item.message ? String(item.message) : 'Invalid value',
    })));
  }

  function evaluateScene() {
    if (destroyed || mode !== 'scene') return;
    if (!surface || surface.kind !== 'json') return;
    const handle = surface.handle;

    /* A pristine editor returns no value; that is a starting point rather than
       a validation failure. Once anything has parsed, a blank document is a
       real error and falls through to validate(). */
    let pristine = false;
    try {
      pristine = handle.getValue() == null;
    } catch (err) {
      pristine = false;
    }
    if (pristine) {
      setStatus('Empty', 'Write or paste scene JSON to validate it', 'info');
      renderErrors('Scene validation', []);
      return;
    }

    let report = null;
    try {
      report = handle.validate();
    } catch (err) {
      report = { ok: false, errors: [{ line: 1, message: messageOf(err) }] };
    }
    const errors = report && Array.isArray(report.errors) ? report.errors : [];

    if (report && report.ok && errors.length === 0) {
      let scene = null;
      try {
        scene = readScene(handle);
      } catch (err) {
        scene = null;
      }
      if (scene === null || typeof scene !== 'object' || Array.isArray(scene)) {
        setStatus('Invalid', 'The editor must contain a JSON object', 'danger');
        renderErrors('Scene shape', [{ label: 'Scene', message: 'Expected a JSON object describing the scene' }]);
        return;
      }
      commitScene(scene);
      setStatus('Valid', 'Scene JSON is valid', 'ok');
      renderErrors('Scene validation', []);
      return;
    }

    /* Syntax errors surface immediately; scene problems briefly show here until
       the editor's own debounced pass refines them into path-labelled rows. */
    setStatus(errors.length ? countErrors(errors.length) : 'Invalid', 'Fix the listed problems in the scene JSON', 'danger');
    renderErrors('Scene validation', errors.map((item) => ({
      label: item && item.line ? 'Line ' + String(item.line) : 'Scene',
      message: item && item.message ? String(item.message) : 'Invalid scene JSON',
    })));
  }

  /* ---------- generated source ---------- */

  function clientOpts() {
    const state = getState();
    const render = state && state.render ? state.render : {};
    return {
      baseUrl: API_BASE,
      scenePath: 'scene.json',
      format: render.format || 'mp4',
      quality: render.preset || 'standard',
      out: render.out || '',
    };
  }

  async function ensureLanguage() {
    if (langModule) return langModule;
    const requested = lang;
    const entry = langById.get(requested);
    const label = entry ? String(entry.label) : requested;
    const seq = ++loadSeq;

    showNotice('info', 'Loading ' + label, 'Fetching the ' + label + ' ' + MODE_LABELS[mode].toLowerCase() + ' template.');
    setStatus('Loading', 'Loading ' + label + '…', 'info');
    clear(outputBody);
    outputBody.append(el('p', { class: 'af-hint', text: 'The generated source appears once the language module loads.' }));

    try {
      const loaded = await loadLanguage(requested);
      if (destroyed || seq !== loadSeq) return null;
      const resolved = loaded && loaded.default ? loaded.default : loaded;
      if (!resolved || typeof resolved.client !== 'function') {
        throw new Error('The ' + label + ' module does not export a client()');
      }
      langModule = resolved;
      return langModule;
    } catch (err) {
      if (destroyed || seq !== loadSeq) return null;
      langModule = null;
      const message = messageOf(err);
      showNotice('danger', 'Could not load ' + label, message + '. Pick another language or reload the stage.');
      setStatus('Load failed', label + ' could not be loaded', 'danger');
      renderErrors('Language load', [{ label: label, message }]);
      notify('danger', 'Could not load ' + label + ': ' + message);
      return null;
    }
  }

  function renderGenerated() {
    if (mode === 'scene' || !langModule) return;
    const entry = langById.get(lang);
    const label = entry ? String(entry.label) : lang;
    const build = mode === 'snippet' ? langModule.snippet : langModule.client;

    if (typeof build !== 'function') {
      showNotice('danger', 'Nothing to show', 'The ' + label + ' module has no ' + mode + '() builder.');
      setStatus('Unavailable', label + ' has no ' + mode + ' template', 'danger');
      return;
    }

    let source = '';
    try {
      source = String(build.call(langModule, clientOpts()) || '');
    } catch (err) {
      showNotice('danger', 'Could not build ' + label, messageOf(err));
      setStatus('Failed', label + ' template failed to build', 'danger');
      renderErrors('Template', [{ label: label, message: messageOf(err) }]);
      return;
    }

    lastSource = source;
    let editor = null;
    try {
      editor = ensureEditor();
    } catch (err) {
      showNotice('danger', 'Editor unavailable', messageOf(err));
      setStatus('Failed', 'The source editor could not start', 'danger');
      return;
    }
    try {
      editor.setValue(source);
      editor.setLanguage(lang);
    } catch (err) {
      console.warn('code stage: editor rejected the source', err);
    }

    setPath('code.source', source);
    bus.emit('code:change', { lang, source });
    renderSourceSummary(source);
    setStatus('Ready', MODE_LABELS[mode] + ' · ' + label, 'info');
  }

  /* ---------- mode + language ---------- */

  function syncToolbar() {
    if (!toolbarHandle) return;
    try {
      toolbarHandle.setLang(lang);
      toolbarHandle.setMode(mode);
    } catch (err) {
      console.warn('code stage: toolbar sync failed', err);
    }
  }

  async function refreshSurface() {
    if (destroyed) return;
    if (mode === 'scene') {
      loadSeq += 1;
      try {
        ensureJsonEditor();
      } catch (err) {
        showNotice('danger', 'Scene editor unavailable', messageOf(err));
        setStatus('Failed', 'The scene editor could not start', 'danger');
        return;
      }
      evaluateScene();
      return;
    }
    if (langModule) {
      renderGenerated();
      return;
    }
    const loaded = await ensureLanguage();
    if (!loaded || destroyed) return;
    renderGenerated();
  }

  function selectLanguage(id) {
    if (destroyed) return;
    const next = langById.has(id) ? id : lang;
    if (next !== lang) {
      lang = next;
      langModule = null;
    }
    syncActiveLang();
    setPath('code.lang', lang);
    syncToolbar();
    /* Picking a language is a request for generated code, so leaving scene mode
       keeps the choice meaningful instead of silently storing it. */
    if (mode === 'scene') {
      setMode('client');
      return;
    }
    refreshSurface();
  }

  function setMode(next) {
    if (destroyed) return;
    const value = MODES.includes(next) ? next : mode;
    if (value === mode && surface) {
      /* Repeat notifications (the toolbar echoing the current mode) must not
         rebuild the source, which would discard edits made in the editor. */
      syncToolbar();
      return;
    }
    if (value !== mode) {
      mode = value;
      setPath('code.mode', mode);
    }
    syncToolbar();
    refreshSurface();
  }

  /* ---------- copy + download ---------- */

  function currentText() {
    if (mode === 'scene') {
      if (surface && surface.kind === 'json') {
        try {
          const scene = readScene(surface.handle);
          if (scene && typeof scene === 'object') return JSON.stringify(scene, null, 2);
        } catch (err) {
          return '';
        }
        return '';
      }
      const scene = getState().scene;
      return scene && typeof scene === 'object' ? JSON.stringify(scene, null, 2) : '';
    }
    if (surface && surface.kind === 'editor') {
      try {
        const value = surface.handle.getValue();
        if (typeof value === 'string' && value) return value;
      } catch (err) {
        return lastSource;
      }
    }
    return lastSource;
  }

  function trailingName() {
    if (mode === 'scene') return 'scene.json';
    const entry = langById.get(lang);
    const ext = entry && entry.ext ? String(entry.ext) : 'txt';
    const base = mode === 'snippet' ? 'animforge-snippet' : 'animforge-client';
    return base + '.' + ext;
  }

  function selectEditorText() {
    if (!surface || surface.kind !== 'editor') return;
    const field = editorEl.querySelector('textarea');
    if (!field) return;
    try {
      field.focus();
      field.select();
    } catch (err) {
      console.warn('code stage: could not select the source', err);
    }
  }

  async function copySource() {
    const text = currentText();
    if (!text) {
      notify('warn', 'There is nothing to copy yet');
      return;
    }
    try {
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        throw new Error('The clipboard API is unavailable');
      }
      await clipboard.writeText(text);
      notify('ok', 'Copied ' + fmtNum(text.length) + ' characters');
    } catch (err) {
      /* Clipboard access can be denied; selecting the source keeps the user one
         shortcut away instead of failing silently. */
      selectEditorText();
      notify('warn', 'Copy was blocked, so the source is selected: press your copy shortcut');
    }
  }

  function downloadSource() {
    const text = currentText();
    if (!text) {
      notify('warn', 'There is nothing to download yet');
      return;
    }
    const name = trailingName();
    let url = '';
    try {
      const type = mode === 'scene' ? 'application/json' : 'text/plain';
      url = URL.createObjectURL(new Blob([text], { type: type }));
      const link = el('a', { href: url, download: name });
      document.body.append(link);
      link.click();
      link.remove();
      notify('ok', 'Downloaded ' + name);
    } catch (err) {
      notify('danger', 'Download failed: ' + messageOf(err));
      return;
    }
    const timer = setTimeout(() => {
      revokeTimers.delete(timer);
      URL.revokeObjectURL(url);
    }, 1000);
    revokeTimers.add(timer);
  }

  /* ---------- store wiring ---------- */

  const offState = subscribe((state, patch) => {
    if (destroyed) return;
    const path = patch && typeof patch.path === 'string' ? patch.path : '';
    const touchesCode = Boolean((patch && patch.code) || path === 'code' || path.startsWith('code.'));
    const touchesScene = Boolean((patch && patch.scene) || path === 'scene');

    if (touchesCode) {
      const code = state && state.code ? state.code : {};
      const nextLang = typeof code.lang === 'string' && langById.has(code.lang) ? code.lang : lang;
      const nextMode = MODES.includes(code.mode) ? code.mode : mode;
      let changed = false;
      if (nextLang !== lang) {
        lang = nextLang;
        langModule = null;
        changed = true;
      }
      if (nextMode !== mode) {
        mode = nextMode;
        changed = true;
      }
      if (changed) {
        syncActiveLang();
        syncToolbar();
        refreshSurface();
      }
    }

    if (touchesScene && mode === 'scene' && surface && surface.kind === 'json') {
      const scene = state ? state.scene : null;
      if (scene && typeof scene === 'object') {
        const json = JSON.stringify(scene);
        if (json !== lastSceneJson) {
          lastSceneJson = json;
          try {
            surface.handle.setValue(scene);
            scheduleValidation();
          } catch (err) {
            console.warn('code stage: could not sync an external scene', err);
          }
        }
      }
    }
  });

  /* The toolbar owns its buttons and reports intent through the bus rather than
     callbacks, so the stage is the only place that touches the clipboard or the
     filesystem. */
  function formatScene() {
    if (destroyed || mode !== 'scene') return;
    if (!surface || surface.kind !== 'json') return;
    if (!lastParseOk) {
      notify('warn', 'Fix the JSON syntax before formatting');
      return;
    }
    let scene = null;
    try {
      scene = readScene(surface.handle);
    } catch (err) {
      scene = null;
    }
    if (!scene || typeof scene !== 'object') {
      notify('warn', 'There is no scene JSON to format yet');
      return;
    }
    try {
      surface.handle.setValue(formatJson(scene));
    } catch (err) {
      notify('danger', 'Formatting failed: ' + messageOf(err));
      return;
    }
    scheduleValidation();
  }

  const offBus = [
    bus.on('code:mode', (detail) => { if (detail && detail.mode) setMode(String(detail.mode)); }),
    bus.on('code:lang', (detail) => { if (detail && detail.id != null) selectLanguage(String(detail.id)); }),
    bus.on('code:copy', () => { copySource(); }),
    bus.on('code:download', () => { downloadSource(); }),
    bus.on('code:format', () => { formatScene(); }),
  ];

  const offInput = on(editorEl, 'input', onEditorInput);
  const offFilter = on(filterInput, 'input', () => {
    filterText = filterInput.value || '';
    applyFilter();
  });

  /* ---------- boot ---------- */

  buildLanguageList();

  try {
    toolbarHandle = mountToolbar(toolbarEl);
  } catch (err) {
    console.warn('code stage: toolbar failed to mount', err);
  }
  syncToolbar();

  refreshSurface();

  return {
    unmount() {
      if (destroyed) return;
      destroyed = true;
      loadSeq += 1;
      offState();
      offInput();
      offFilter();
      for (const off of offBus) off();
      offBus.length = 0;
      if (inputTimer) clearTimeout(inputTimer);
      inputTimer = 0;
      for (const timer of revokeTimers) clearTimeout(timer);
      revokeTimers.clear();
      disposeSurface();
      if (toolbarHandle) {
        try {
          toolbarHandle.unmount();
        } catch (err) {
          console.warn('code stage: toolbar unmount failed', err);
        }
        toolbarHandle = null;
      }
      if (toastHandle) {
        try {
          toastHandle.unmount();
        } catch (err) {
          console.warn('code stage: toast unmount failed', err);
        }
        toastHandle = null;
      }
      shell.remove();
    },
  };
}
