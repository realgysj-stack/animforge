/* Export settings panel. One writer for `store.render` and a form that always
   mirrors it: every control change goes through `apply`, and every store change
   repaints the controls, so other panels can drive the same slice safely. */

import { el, qs } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { getState, setPath, subscribe } from '../core/store.js';
import { mount as mountField } from '../ui/field.js';
import { mount as mountSlider } from '../ui/slider.js';
import { isLocal, currentMode } from './mode.js';
import { onModeChange } from '../core/api.js';
import { capabilities as localCapabilities } from '../core/local/engine.js';

/* Mirrors QUALITY_PRESETS in src/animforge/quality.py; `crf` mirrors
   CRF_BY_PRESET in src/animforge/exporters.py so a cleared CRF override can
   still show the value the encoder would use. */
const PRESETS = {
  draft: { scale: 0.5, aa: false, mb: 1, crf: 28, desc: 'Half-res, hard edges. Fast blocking pass.' },
  preview: { scale: 0.75, aa: true, mb: 1, crf: 24, desc: 'Three-quarter res with clean edges.' },
  standard: { scale: 1, aa: true, mb: 2, crf: 20, desc: 'Full res, AA, light motion blur. Default.' },
  high: { scale: 1, aa: true, mb: 4, crf: 17, desc: 'Full res, AA, smooth motion blur.' },
  ultra: { scale: 2, aa: true, mb: 8, crf: 14, desc: '2x supersampled, heavy motion blur. Slow, archival.' },
};
const PRESET_IDS = ['draft', 'preview', 'standard', 'high', 'ultra'];

const FORMAT_LABELS = {
  mp4: 'MP4',
  webm: 'WebM',
  mov: 'MOV (ProRes)',
  gif: 'GIF',
  apng: 'APNG',
  png: 'PNG sequence',
};
const FORMAT_IDS = ['mp4', 'webm', 'mov', 'gif', 'apng', 'png'];

const BACKEND_IDS = ['auto', 'cpu', 'gpu'];
const BACKEND_LABELS = { auto: 'Auto', cpu: 'CPU', gpu: 'GPU' };

/* `presetKey` ties an override to the preset field it shadows; fps and jobs are
   not part of the quality preset, so they fall back to the scene or the server. */
const OVERRIDES = [
  {
    key: 'scale', label: 'Scale', presetKey: 'scale', min: 0.1, max: 4, step: 0.05,
    fallback: 1, format: (value) => String(value) + '×',
    follow: 'Following the preset scale.', active: 'Overrides the preset scale.',
  },
  {
    key: 'mb', label: 'Motion blur samples', presetKey: 'mb', min: 1, max: 16, step: 1,
    fallback: 1, follow: 'Following the preset motion blur.',
    active: 'Overrides the preset motion blur.',
  },
  {
    key: 'crf', label: 'CRF', presetKey: 'crf', min: 0, max: 63, step: 1,
    fallback: 20, follow: 'Following the preset CRF.', active: 'Overrides the preset CRF.',
  },
  {
    key: 'fps', label: 'Frame rate', min: 1, max: 240, step: 1, fallback: 30, unit: 'fps',
    follow: 'Following the scene frame rate.', active: 'Overrides the scene frame rate.',
  },
  {
    key: 'jobs', label: 'Jobs', min: 1, max: 64, step: 1, fallback: 1, unit: 'jobs',
    follow: 'Following the server default.', active: 'Overrides the server default.',
  },
];

/* The full render slice, so `getSettings()` and the `render:settings` payload are
   interchangeable with the store and `target` survives a round trip. */
const SETTING_KEYS = ['preset', 'format', 'backend', 'scale', 'mb', 'crf', 'fps', 'jobs', 'out', 'target'];

function presetLabel(id) {
  return id ? id.charAt(0).toUpperCase() + id.slice(1) : 'Standard';
}

function numberOrNull(value) {
  if (value == null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function mount(host) {
  const disposers = [];
  const panel = el('div', { class: 'af-panel' });
  const header = el('div', { class: 'af-panel__header' },
    el('h2', { class: 'af-panel__title', text: 'Export settings' }));
  const body = el('div', { class: 'af-panel__body' });
  panel.appendChild(header);
  panel.appendChild(body);
  host.appendChild(panel);

  const render = () => getState().render;

  function getSettings() {
    const current = render();
    const out = {};
    for (const key of SETTING_KEYS) out[key] = current[key];
    return out;
  }

  function emitSettings() {
    bus.emit('render:settings', getSettings());
  }

  function apply(patch) {
    let touched = false;
    for (const key of SETTING_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
      setPath('render.' + key, patch[key]);
      touched = true;
    }
    if (touched) emitSettings();
    return getSettings();
  }

  /* ---------- preset ---------- */
  const presetHost = el('div', { class: 'af-settings__field' });
  const presetDesc = el('div', { class: 'af-hint', text: PRESETS.standard.desc });
  body.appendChild(presetHost);
  body.appendChild(presetDesc);

  const presetField = mountField(presetHost, {
    label: 'Quality preset',
    type: 'select',
    value: render().preset,
    options: PRESET_IDS.map((id) => ({ value: id, label: presetLabel(id) })),
    help: 'Sets resolution scale, anti-aliasing and motion blur defaults.',
    onChange: (value) => {
      apply({ preset: value });
      updatePresetDesc();
      showPresetHint();
    },
  });
  disposers.push(() => presetField.unmount());
  updatePresetDesc();

  function updatePresetDesc() {
    const preset = PRESETS[render().preset] || PRESETS.standard;
    presetDesc.textContent = preset.desc;
  }

  /* ---------- preset conflict hint ---------- */
  const conflictText = el('span', { class: 'af-settings__hint-text' });
  const conflictClear = el('button', {
    class: 'af-btn af-btn--ghost af-btn--sm', type: 'button', text: 'Clear overrides',
    'aria-label': 'Clear overrides that conflict with the new preset',
  });
  const conflictKeep = el('button', {
    class: 'af-btn af-btn--ghost af-btn--sm', type: 'button', text: 'Keep overrides',
    'aria-label': 'Keep overrides that conflict with the new preset',
  });
  const conflictNote = el('div', { class: 'af-hint af-settings__conflict' },
    conflictText, conflictClear, conflictKeep);
  conflictNote.hidden = true;
  body.appendChild(conflictNote);

  function conflictingKeys() {
    const current = render();
    const preset = PRESETS[current.preset] || PRESETS.standard;
    return OVERRIDES
      .filter((def) => def.presetKey && current[def.key] != null && current[def.key] !== preset[def.presetKey])
      .map((def) => def.key);
  }

  function showPresetHint() {
    const keys = conflictingKeys();
    if (keys.length === 0) {
      conflictNote.hidden = true;
      return;
    }
    const noun = keys.length === 1 ? 'override still differs from' : 'overrides still differ from';
    conflictText.textContent = presetLabel(render().preset) + ' preset selected. '
      + String(keys.length) + ' ' + noun + ' it.';
    conflictNote.hidden = false;
  }

  conflictClear.addEventListener('click', () => {
    const patch = {};
    for (const key of conflictingKeys()) patch[key] = null;
    conflictNote.hidden = true;
    apply(patch);
  });
  conflictKeep.addEventListener('click', () => {
    conflictNote.hidden = true;
  });

  body.appendChild(el('hr', { class: 'af-divider' }));

  /* ---------- format ---------- */
  const formatHost = el('div', { class: 'af-settings__field' });
  const formatNote = el('div', { class: 'af-hint' });
  formatNote.hidden = true;
  body.appendChild(formatHost);
  body.appendChild(formatNote);

  const formatField = mountField(formatHost, {
    label: 'Format',
    type: 'select',
    value: render().format,
    options: FORMAT_IDS.map((id) => ({ value: id, label: FORMAT_LABELS[id] })),
    help: 'Availability follows the encoder probe for this studio; formats it cannot export are disabled.',
    onChange: (value) => apply({ format: value }),
  });
  disposers.push(() => formatField.unmount());

  /* In the browser the renderer writes WebM and PNG only; the rest need the
     server. Offer that honestly instead of letting a supported-looking format
     fail at render time. */
  function browserFormats() {
    if (!isLocal()) return null;
    const list = localCapabilities && Array.isArray(localCapabilities.formats)
      ? localCapabilities.formats : null;
    return list ? new Set(list.map((item) => String(item).toLowerCase())) : null;
  }

  function refreshFormatOptions() {
    const select = qs('select.af-select', formatHost);
    if (!select) return;
    const localSet = browserFormats();
    const encoders = getState().server.encoders || [];
    const byFormat = new Map();
    for (const row of encoders) {
      if (row && row.format) byFormat.set(String(row.format).toLowerCase(), row);
    }
    const selected = render().format;
    let blocked = null;
    for (const option of Array.from(select.querySelectorAll('option'))) {
      const row = byFormat.get(String(option.value).toLowerCase());
      const base = FORMAT_LABELS[option.value] || option.value.toUpperCase();
      if (localSet && !localSet.has(String(option.value).toLowerCase())) {
        option.textContent = base + ' — needs the server';
        option.disabled = true;
        if (option.value === selected) {
          blocked = { base, row: { detail: 'the browser renderer only writes WebM and PNG' } };
        }
        continue;
      }
      if (row && row.available === false) {
        option.textContent = base + ' — unavailable';
        option.disabled = true;
        if (option.value === selected) blocked = { base, row };
      } else {
        option.textContent = base;
        option.disabled = false;
      }
    }
    if (blocked) {
      formatNote.textContent = blocked.base + ' cannot be exported here: '
        + (blocked.row.detail || 'no matching encoder');
      formatNote.hidden = false;
      // Move off a format that cannot work, so the next Render is not a dead end.
      const fallback = Array.from(select.querySelectorAll('option'))
        .find((option) => !option.disabled);
      if (localSet && fallback && !Object.is(fallback.value, selected)) {
        apply({ format: fallback.value });
      }
    } else if (localSet) {
      formatNote.textContent = 'This browser writes WebM and PNG; every other format needs the AnimForge server.';
      formatNote.hidden = false;
    } else {
      formatNote.hidden = true;
    }
  }

  /* ---------- backend ---------- */
  const backendHost = el('div', { class: 'af-settings__field' });
  const backendNote = el('div', { class: 'af-hint' });
  backendNote.hidden = true;
  body.appendChild(backendHost);
  body.appendChild(backendNote);

  const backendField = mountField(backendHost, {
    label: 'Backend',
    type: 'select',
    value: render().backend,
    options: BACKEND_IDS.map((id) => ({ value: id, label: BACKEND_LABELS[id] })),
    help: 'Auto picks the GPU when one is usable, otherwise the CPU.',
    onChange: (value) => apply({ backend: value }),
  });
  disposers.push(() => backendField.unmount());

  function refreshBackendNote() {
    const backends = getState().server.backends || [];
    const gpu = backends.find((entry) => entry && entry.name === 'gpu');
    if (gpu && gpu.available === false) {
      backendNote.textContent = 'GPU is unavailable on this server: '
        + (gpu.detail || 'no compatible device') + '. Auto falls back to the CPU.';
      backendNote.hidden = false;
    } else {
      backendNote.hidden = true;
    }
  }

  /* ---------- output path ---------- */
  const outHost = el('div', { class: 'af-settings__field' });
  body.appendChild(outHost);

  const outField = mountField(outHost, {
    label: 'Output path',
    type: 'text',
    value: render().out,
    help: 'File or directory the export is written to. Optional for PNG sequences.',
    onChange: (value) => apply({ out: value }),
  });
  disposers.push(() => outField.unmount());

  body.appendChild(el('hr', { class: 'af-divider' }));

  /* ---------- overrides ---------- */
  body.appendChild(el('div', {
    class: 'af-hint',
    text: 'Overrides beat the preset: a value set here replaces the preset value for this '
      + 'export, and only the fields left on “follow” use the preset.',
  }));

  const entries = [];

  function effectiveValue(def) {
    const current = render();
    if (def.presetKey) {
      const preset = PRESETS[current.preset] || PRESETS.standard;
      return preset[def.presetKey];
    }
    if (def.key === 'fps') {
      const scene = getState().scene;
      const fps = scene ? Number(scene.fps) : NaN;
      return Number.isFinite(fps) && fps > 0 ? fps : def.fallback;
    }
    return def.fallback;
  }

  function paintOverride(entry) {
    const current = render();
    const active = current[entry.def.key] != null;
    entry.slider.setValue(active ? current[entry.def.key] : effectiveValue(entry.def));
    entry.input.disabled = !active;
    entry.row.classList.toggle('af-settings__override--preset', !active);
    entry.state.textContent = active ? entry.def.active : entry.def.follow;
    entry.button.textContent = active ? 'Reset to preset' : 'Override';
    entry.button.setAttribute(
      'aria-label',
      (active ? 'Reset ' : 'Override ') + entry.def.label.toLowerCase(),
    );
  }

  for (const def of OVERRIDES) {
    const row = el('div', { class: 'af-settings__override' });
    const sliderHost = el('div', { class: 'af-settings__control' });
    const footer = el('div', { class: 'af-settings__footer' });
    const stateNode = el('div', { class: 'af-hint' });
    const button = el('button', {
      class: 'af-btn af-btn--ghost af-btn--sm',
      type: 'button',
      text: 'Override',
      'aria-label': 'Override ' + def.label.toLowerCase(),
    });
    footer.appendChild(stateNode);
    footer.appendChild(button);
    row.appendChild(sliderHost);
    row.appendChild(footer);
    body.appendChild(row);

    const slider = mountSlider(sliderHost, {
      label: def.label,
      min: def.min,
      max: def.max,
      step: def.step,
      value: render()[def.key] != null ? render()[def.key] : effectiveValue(def),
      unit: def.unit || '',
      format: def.format || null,
      onChange: (value) => apply({ [def.key]: value }),
    });
    const input = qs('input.af-range', sliderHost);
    const entry = { def, row, slider, input, state: stateNode, button };
    entries.push(entry);
    disposers.push(() => slider.unmount());

    button.addEventListener('click', () => {
      const active = render()[def.key] != null;
      if (active) apply({ [def.key]: null });
      else apply({ [def.key]: effectiveValue(def) });
    });
    paintOverride(entry);
  }

  /* ---------- store mirroring ---------- */
  const last = { ...render() };
  let lastEncoders = getState().server.encoders;
  let lastMode = currentMode();
  let lastBackends = getState().server.backends;
  let lastScene = getState().scene;

  function sync() {
    const current = render();
    if (!Object.is(current.preset, last.preset)) {
      presetField.setValue(current.preset);
      updatePresetDesc();
    }
    if (!Object.is(current.format, last.format)) formatField.setValue(current.format);
    if (!Object.is(current.backend, last.backend)) backendField.setValue(current.backend);
    // Text inputs commit on blur, so repainting them mid-typing would eat keystrokes.
    if (!Object.is(current.out, last.out)) outField.setValue(current.out);

    const presetChanged = !Object.is(current.preset, last.preset);
    const formatChanged = !Object.is(current.format, last.format);
    for (const entry of entries) {
      if (presetChanged || !Object.is(current[entry.def.key], last[entry.def.key])) {
        paintOverride(entry);
      }
    }
    for (const key of SETTING_KEYS) last[key] = current[key];

    if (!conflictNote.hidden) showPresetHint();
    if (formatChanged) refreshFormatOptions();

    // An fps override that follows the scene has to track edits to the scene fps.
    const scene = getState().scene;
    if (!Object.is(scene, lastScene)) {
      lastScene = scene;
      const fpsEntry = entries.find((entry) => entry.def.key === 'fps');
      if (fpsEntry && getState().render.fps == null) paintOverride(fpsEntry);
    }

    /* The API probe settles asynchronously, so the format menu has to notice
       when the studio turns local rather than only when its state changes. */
    const mode = currentMode();
    if (!Object.is(mode, lastMode)) {
      lastMode = mode;
      refreshFormatOptions();
    }

    const server = getState().server;
    if (!Object.is(server.encoders, lastEncoders)) {
      lastEncoders = server.encoders;
      refreshFormatOptions();
    }
    if (!Object.is(server.backends, lastBackends)) {
      lastBackends = server.backends;
      refreshBackendNote();
    }
  }

  disposers.push(subscribe(sync));
  // The probe can settle between renders, so follow it directly as well.
  const offMode = onModeChange(() => refreshFormatOptions());
  if (typeof offMode === 'function') disposers.push(offMode);

  refreshFormatOptions();
  refreshBackendNote();

  /* ---------- validation ---------- */
  function validate() {
    const settings = getSettings();
    const errors = [];
    const scale = numberOrNull(settings.scale);
    if (settings.scale != null && (scale === null || scale <= 0)) {
      errors.push({ field: 'scale', message: 'Scale must be greater than 0.' });
    }
    const mb = numberOrNull(settings.mb);
    if (settings.mb != null && (mb === null || mb < 1)) {
      errors.push({ field: 'mb', message: 'Motion blur samples must be at least 1.' });
    }
    const crf = numberOrNull(settings.crf);
    if (settings.crf != null && (crf === null || crf < 0 || crf > 63)) {
      errors.push({ field: 'crf', message: 'CRF must be between 0 and 63.' });
    }
    const fps = numberOrNull(settings.fps);
    if (settings.fps != null && (fps === null || fps < 1 || fps > 240)) {
      errors.push({ field: 'fps', message: 'Frame rate must be between 1 and 240.' });
    }
    const jobs = numberOrNull(settings.jobs);
    if (settings.jobs != null && (jobs === null || jobs < 1 || jobs > 64)) {
      errors.push({ field: 'jobs', message: 'Jobs must be between 1 and 64.' });
    }
    const out = typeof settings.out === 'string' ? settings.out.trim() : '';
    /* A browser render downloads to the user's machine and writes no server path,
       so requiring one there would block a render that can work. */
    if (settings.format !== 'png' && out === '' && !isLocal()) {
      errors.push({
        field: 'out',
        message: 'Output path is required for ' + (FORMAT_LABELS[settings.format] || settings.format) + ' exports.',
      });
    }
    return { ok: errors.length === 0, errors };
  }

  function setSettings(patch) {
    if (!patch || typeof patch !== 'object') return getSettings();
    const clean = {};
    for (const key of SETTING_KEYS) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) clean[key] = patch[key];
    }
    return apply(clean);
  }

  function unmount() {
    for (const dispose of disposers) dispose();
    disposers.length = 0;
    if (panel.parentNode) panel.parentNode.removeChild(panel);
  }

  return { unmount, getSettings, setSettings, validate };
}
