/* Export advisor: asks the API which encode plan best fits a delivery target and any
   size/time limits, shows the trade-offs, and hands the chosen plan to the render
   settings when the user applies it. */

import { el, clear, on } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { getState } from '../core/store.js';
import { api, ApiError } from '../core/api.js';
import { fmtDuration, fmtNum } from '../core/format.js';
import { mount as mountField } from '../ui/field.js';
import { mount as mountTable } from '../ui/table.js';
import { mount as mountEmpty } from '../ui/empty.js';
import { currentMode, looksOffline } from './mode.js';

const DEBOUNCE_MS = 300;
// decimal megabytes, the unit optimize.py uses for max_mb and plan.mb
const MB_BYTES = 1000 * 1000;

// Labels for the six known targets, used only until GET /delivery answers so the
// select stays usable while the API is still being reached.
const FALLBACK_TARGETS = [
  { id: 'archive', label: 'Archive' },
  { id: 'broadcast', label: 'Broadcast master' },
  { id: 'email', label: 'Email' },
  { id: 'mobile', label: 'Mobile app' },
  { id: 'social', label: 'Social feed' },
  { id: 'web', label: 'Web player' },
];

function fmtValue(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return fmtNum(num, Number.isInteger(num) ? 0 : 2);
}

function fmtScale(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return fmtValue(num) + '×';
}

// Plan sizes arrive in decimal megabytes, so the display keeps the same scale
// instead of re-basing to binary units: 1.4 MB stays 1.4 MB.
function fmtMegabytes(mb) {
  const num = Number(mb);
  if (!Number.isFinite(num) || num < 0) return '—';
  if (num >= 1000) return fmtValue(num / 1000) + ' GB';
  return fmtValue(num) + ' MB';
}

function normaliseTargets(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const entry of list) {
    if (!entry || entry.id == null) continue;
    const id = String(entry.id);
    if (!id || out.some((item) => item.id === id)) continue;
    out.push({ id, label: entry.label == null ? id : String(entry.label) });
  }
  return out;
}

function errorMessage(error) {
  if (error && error.message) return String(error.message);
  return 'The export advisor failed without saying why.';
}

export function mount(target, opts = {}) {
  if (!target) throw new Error('optimize.mount needs an element');
  const host = target;
  const options = opts || {};
  const applyHandler = typeof options.onApply === 'function' ? options.onApply : null;

  const state = getState();
  const initialRender = state && state.render ? state.render : {};

  let scene = state ? state.scene || null : null;
  let targetsLoaded = false;
  let targets = normaliseTargets(state && state.server ? state.server.delivery : null);
  if (targets.length) targetsLoaded = true;
  else targets = FALLBACK_TARGETS.map((entry) => ({ ...entry }));

  let currentTarget = initialRender.target ? String(initialRender.target) : 'web';
  let presets = state && state.server && Array.isArray(state.server.presets)
    ? state.server.presets.slice()
    : [];
  let presetsAsked = false;

  let targetSignature = '';
  let targetField = null;
  let constraintFields = [];
  let tableHandle = null;
  let emptyHandle = null;

  let timer = 0;
  let request = 0;
  let disposed = false;
  const disposers = [];
  // Per-render handlers live only as long as the nodes they belong to.
  let statusDisposers = [];
  let resultDisposers = [];

  const refreshButton = el('button', {
    class: 'af-btn af-btn--ghost af-btn--sm',
    type: 'button',
    text: 'Refresh',
  });

  const root = el('div', { class: 'af-panel af-optimize' },
    el('div', { class: 'af-panel__header' },
      el('h2', { class: 'af-panel__title', text: 'Export advisor' }),
      el('div', { class: 'af-panel__actions' }, refreshButton)),
  );

  const body = el('div', { class: 'af-panel__body' });
  const form = el('div', { class: 'af-optimize__form' });
  const targetSlot = el('div', { class: 'af-optimize__target' });
  const constraintSlot = el('div', { class: 'af-optimize__constraints' });
  const statusSlot = el('div', { class: 'af-optimize__status' });
  const resultSlot = el('div', { class: 'af-optimize__result' });

  form.append(targetSlot, constraintSlot);
  body.append(form, statusSlot, resultSlot);
  root.append(body);

  disposers.push(on(refreshButton, 'click', () => {
    // A manual refresh retries immediately; the debounce is for rapid edits.
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    void load();
  }));

  function syncTargetField() {
    if (!targets.length) return;
    if (!targets.some((item) => item.id === currentTarget)) currentTarget = targets[0].id;
    const signature = targets.map((item) => item.id + ':' + item.label).join('|');
    if (signature === targetSignature && targetField) {
      targetField.setValue(currentTarget);
      return;
    }
    targetSignature = signature;
    if (targetField) {
      targetField.unmount();
      targetField = null;
    }
    targetField = mountField(targetSlot, {
      label: 'Delivery target',
      type: 'select',
      value: currentTarget,
      options: targets.map((item) => ({ value: item.id, label: item.label })),
      help: 'Where the export is going; it sets the format and the size caps.',
      onChange(value) {
        currentTarget = String(value);
        schedule();
      },
    });
  }

  function buildConstraints() {
    const specs = [
      {
        key: 'max_mb',
        label: 'Max file size (MB)',
        help: 'Blank means no size limit.',
        step: 0.5,
        min: 0.1,
      },
      {
        key: 'max_seconds',
        label: 'Max render time (s)',
        help: 'Blank means no time limit.',
        step: 1,
        min: 1,
      },
      {
        key: 'max_width',
        label: 'Max width (px)',
        help: 'Blank uses the target width.',
        step: 1,
        min: 8,
      },
    ];
    constraintFields = specs.map((spec) => mountField(constraintSlot, {
      label: spec.label,
      type: 'number',
      value: null,
      min: spec.min,
      step: spec.step,
      help: spec.help,
      onChange() {
        schedule();
      },
    }));
  }

  function readConstraints() {
    const keys = ['max_mb', 'max_seconds', 'max_width'];
    const body_ = {};
    for (let i = 0; i < constraintFields.length && i < keys.length; i += 1) {
      const value = constraintFields[i].getValue();
      const num = Number(value);
      if (value != null && Number.isFinite(num) && num > 0) body_[keys[i]] = num;
    }
    return body_;
  }

  async function ensureTargets() {
    if (targetsLoaded) return targets;
    const live = normaliseTargets(getState().server ? getState().server.delivery : null);
    if (live.length) {
      targets = live;
    } else {
      const payload = await api.deliveryTargets();
      const fetched = normaliseTargets(payload ? payload.targets : null);
      if (!fetched.length) throw new ApiError('The API returned no delivery targets.', 0, null);
      targets = fetched;
    }
    targetsLoaded = true;
    syncTargetField();
    return targets;
  }

  async function ensurePresets() {
    if (presets.length || presetsAsked) return presets;
    presetsAsked = true;
    try {
      const payload = await api.presets();
      presets = payload && Array.isArray(payload.presets) ? payload.presets : [];
    } catch {
      // Motion-blur samples are a detail; failing to read presets must not sink the plan.
      presets = [];
    }
    return presets;
  }

  function motionBlurText(quality) {
    const preset = presets.find((entry) => entry && entry.name === quality);
    if (!preset) return '—';
    const samples = Number(preset.mb);
    if (!Number.isFinite(samples) || samples <= 0) return '—';
    if (samples <= 1) return 'Off';
    const shutter = Number(preset.shutter);
    const suffix = Number.isFinite(shutter) ? ' (shutter ' + fmtValue(shutter) + ')' : '';
    return fmtNum(samples) + ' samples' + suffix;
  }

  function targetLabel(id) {
    const match = targets.find((item) => item.id === id);
    return match ? match.label : String(id || 'export');
  }

  function dropHandlers(list) {
    for (const dispose of list) dispose();
    list.length = 0;
  }

  function clearStatus() {
    if (emptyHandle) {
      emptyHandle.unmount();
      emptyHandle = null;
    }
    dropHandlers(statusDisposers);
    statusDisposers = [];
    clear(statusSlot);
  }

  function clearResult() {
    if (tableHandle) {
      tableHandle.unmount();
      tableHandle = null;
    }
    dropHandlers(resultDisposers);
    resultDisposers = [];
    clear(resultSlot);
  }

  function showLoading() {
    clearStatus();
    clearResult();
    statusSlot.append(el('p', {
      class: 'af-optimize__loading af-hint',
      role: 'status',
      text: 'Choosing a plan…',
    }));
  }

  function showEmpty() {
    clearResult();
    clearStatus();
    emptyHandle = mountEmpty(statusSlot, {
      title: 'No scene yet',
      message: 'Compile a graph in Compose or open a saved scene, then come back for '
        + 'export advice.',
    });
  }

  /* One status block serves both a failed request and a refusal; only the words and
     the live-region politeness differ. */
  function statusBlock(title, role, fill) {
    const text = el('p', { class: 'af-optimize__error-msg' });
    fill(text);
    const retry = el('button', { class: 'af-btn af-btn--sm', type: 'button', text: 'Retry' });
    statusDisposers.push(on(retry, 'click', () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      // An offline panel has to re-ask for the target list as well as the plan.
      void load();
    }));
    statusSlot.append(el('div', { class: 'af-optimize__error', role },
      el('p', { class: 'af-optimize__error-title', text: title }),
      text,
      el('div', { class: 'af-optimize__error-actions' }, retry)));
  }

  function showBlocked(message) {
    clearStatus();
    clearResult();
    statusBlock('Export advice needs the server', 'status', (text) => {
      text.textContent = message;
    });
  }

  function showError(error) {
    clearStatus();
    clearResult();
    const mode = currentMode();
    /* A real API answer keeps its own message; an unreachable or static-hosted
       service is explained, because its 404 text says nothing about exporting. */
    const offline = looksOffline(error) && mode !== 'server';
    const title = offline ? 'Export advisor offline' : 'Could not load export advice';
    statusBlock(title, 'alert', (text) => {
      if (offline && mode === 'local') {
        text.textContent = 'The in-browser engine could not work out an export plan for this '
          + 'scene. Rendering and downloading still work from the settings.';
      } else if (offline) {
        text.append(
          'The AnimForge API is not reachable, so no recommendation can be calculated. '
            + 'Start it with ',
          el('code', { class: 'af-mono', text: 'animforge web' }),
          ', then retry.',
        );
      } else {
        text.textContent = errorMessage(error);
      }
    });
  }

  function factList(rows) {
    const list = el('dl', {
      class: 'af-optimize__facts',
      style: {
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        gap: 'var(--af-space-1) var(--af-space-3)',
        margin: '0',
      },
    });
    for (const row of rows) {
      list.append(
        el('dt', {
          class: 'af-hint',
          text: row[0],
          style: { margin: '0' },
        }),
        el('dd', {
          class: 'af-mono af-optimize__fact',
          text: row[1],
          style: { margin: '0', minWidth: '0', overflowWrap: 'anywhere' },
        }),
      );
    }
    return list;
  }

  function sectionHeading(text) {
    return el('h3', {
      class: 'af-optimize__heading',
      text,
      style: {
        margin: '0',
        color: 'var(--af-text-dim)',
        fontSize: 'var(--af-text-xs)',
        fontWeight: '600',
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
      },
    });
  }

  function applyPlan(plan, targetId) {
    const patch = {
      preset: plan.quality,
      format: plan.format,
      scale: plan.scale,
      fps: plan.fps,
      crf: plan.crf,
      target: targetId,
    };
    // plan.mb is the estimated file size, not the motion-blur sample count that
    // settings.mb holds, so it must never be copied across.
    bus.emit('render:apply', patch);
    if (applyHandler) applyHandler(patch);
  }

  function renderPayload(payload) {
    clearStatus();
    clearResult();
    const plan = payload.recommended || {};
    const estimate = payload.estimate || null;
    const targetId = payload.target ? String(payload.target) : currentTarget;

    const block = el('div', { class: 'af-recommend' },
      el('span', { class: 'af-recommend__badge', text: 'Recommended' }),
      el('p', {
        class: 'af-optimize__plan-target',
        text: targetLabel(targetId) + ' plan',
      }),
      factList([
        ['Quality', plan.quality == null ? '—' : String(plan.quality)],
        ['Format', plan.format == null ? '—' : String(plan.format).toUpperCase()],
        ['Scale', fmtScale(plan.scale)],
        ['Frame rate', fmtValue(plan.fps) + ' fps'],
        ['CRF', plan.crf == null ? '—' : fmtValue(plan.crf)],
        ['Motion blur', motionBlurText(plan.quality)],
      ]),
    );
    resultSlot.append(block);

    if (estimate) {
      const parts = [
        fmtNum(Number(estimate.frames) || 0) + ' frames',
        fmtNum(Number(estimate.width) || 0) + '×' + fmtNum(Number(estimate.height) || 0),
        fmtMegabytes(Number(estimate.estimated_bytes) / MB_BYTES),
        fmtDuration(estimate.estimated_seconds) + ' of render time',
      ];
      resultSlot.append(el('p', {
        class: 'af-optimize__estimate',
        text: 'Estimate: ' + parts.join(' · ') + '.',
      }));
    }

    const alternatives = Array.isArray(payload.alternatives) ? payload.alternatives : [];
    resultSlot.append(sectionHeading('Alternatives'));
    const scroll = el('div', {
      class: 'af-optimize__table',
      style: { overflowX: 'auto', minWidth: '0' },
    });
    resultSlot.append(scroll);
    tableHandle = mountTable(scroll, {
      columns: [
        { key: 'label', label: 'Plan' },
        { key: 'quality', label: 'Quality' },
        {
          key: 'format',
          label: 'Format',
          render: (value) => (value == null ? '—' : String(value).toUpperCase()),
        },
        { key: 'scale', label: 'Scale', render: (value) => fmtScale(value) },
        { key: 'fps', label: 'Frame rate', render: (value) => fmtValue(value) + ' fps' },
        { key: 'crf', label: 'CRF', render: (value) => (value == null ? '—' : fmtValue(value)) },
        { key: 'mb', label: 'Size', render: (value) => fmtMegabytes(value) },
        { key: 'note', label: 'Trade-off', className: 'af-optimize__note' },
      ],
      rows: alternatives,
      empty: 'No alternative plans for this target.',
    });

    const notes = Array.isArray(payload.notes) ? payload.notes : [];
    if (notes.length) {
      resultSlot.append(sectionHeading('Why this plan'));
      const list = el('ul', {
        class: 'af-optimize__notes',
        style: {
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--af-space-1)',
          margin: '0',
          paddingInlineStart: 'var(--af-space-4)',
        },
      });
      for (const note of notes) {
        list.append(el('li', { text: String(note) }));
      }
      resultSlot.append(list);
    }

    const apply = el('button', {
      class: 'af-btn af-btn--primary',
      type: 'button',
      text: 'Apply settings',
    });
    resultDisposers.push(on(apply, 'click', () => applyPlan(plan, targetId)));
    resultSlot.append(el('div', { class: 'af-optimize__actions' }, apply));
  }

  async function load() {
    if (disposed) return;
    if (!scene) {
      showEmpty();
      return;
    }
    const ticket = request + 1;
    request = ticket;
    showLoading();

    try {
      await ensureTargets();
      if (disposed || request !== ticket) return;
      const body_ = { scene, target: currentTarget };
      Object.assign(body_, readConstraints());
      const payload = await api.optimize(body_);
      await ensurePresets();
      if (disposed || request !== ticket) return;
      /* The browser engine reports "no optimiser here" as a resolved refusal with a
         reason; show that reason instead of pretending the request failed. */
      if (payload && payload.ok === false) {
        const refusal = payload.error && (payload.error.message || payload.error.code);
        showBlocked(refusal ? String(refusal)
          : 'The in-browser engine has no export optimiser.');
        return;
      }
      if (!payload || !payload.recommended || typeof payload.recommended !== 'object') {
        throw new ApiError('The advisor returned no recommended plan.', 0, null);
      }
      renderPayload(payload);
    } catch (error) {
      if (disposed || request !== ticket) return;
      // A failed attempt should not lock the motion-blur lookup out of a later retry.
      presetsAsked = false;
      showError(error);
    }
  }

  function schedule() {
    if (disposed) return;
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = 0;
      void load();
    }, DEBOUNCE_MS);
  }

  function setScene(next) {
    scene = next || null;
    if (!scene) {
      request += 1;
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      showEmpty();
      return;
    }
    schedule();
  }

  function refresh(nextTarget) {
    if (nextTarget != null && String(nextTarget) !== '') {
      currentTarget = String(nextTarget);
      syncTargetField();
    }
    schedule();
  }

  syncTargetField();
  buildConstraints();
  host.append(root);
  schedule();

  return {
    unmount() {
      disposed = true;
      request += 1;
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      for (const dispose of disposers) dispose();
      disposers.length = 0;
      dropHandlers(statusDisposers);
      statusDisposers = [];
      dropHandlers(resultDisposers);
      resultDisposers = [];
      if (targetField) targetField.unmount();
      targetField = null;
      for (const fieldHandle of constraintFields) fieldHandle.unmount();
      constraintFields = [];
      if (tableHandle) tableHandle.unmount();
      tableHandle = null;
      if (emptyHandle) emptyHandle.unmount();
      emptyHandle = null;
      clear(root);
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    setScene,
    refresh,
  };
}
