/* Render toolbar: start/cancel, delivery target chip, queue summary and a
   copyable API call. The toolbar holds no render state of its own; it emits
   intent on the bus and lets the stage perform the work. */

import { API_BASE } from '../core/api.js';
import { bus } from '../core/bus.js';
import { el as h, clear } from '../core/dom.js';
import { fmtNum } from '../core/format.js';
import { icon } from '../core/icons.js';
import { install } from '../core/keys.js';
import { getState } from '../core/store.js';
import { mount as mountMenu } from '../ui/menu.js';
import { attach as attachTip, detach as detachTip } from '../ui/tooltip.js';
import { isLocal } from './mode.js';

const MENU_GAP = 4;
const START_HINT = 'Render the current scene (Ctrl/Cmd + Enter)';
const CANCEL_HINT = 'Cancel the running render';
const ACTIONS_HINT = 'Render request actions';
const RENDER_PATH = '/render';

const DONE_STATUSES = new Set(['done', 'error', 'cancelled']);

function titleCase(value) {
  const text = String(value == null ? '' : value).replace(/[_-]+/g, ' ').trim();
  if (!text) return 'Unknown';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function targetLabel(server, id) {
  const list = server && Array.isArray(server.delivery) ? server.delivery : [];
  const match = list.find((entry) => entry && entry.id === id);
  if (match && typeof match.label === 'string' && match.label) return match.label;
  return titleCase(id || 'web');
}

function jobKey(job) {
  if (!job || typeof job !== 'object') return null;
  if (job.id != null) return String(job.id);
  if (job.job_id != null) return String(job.job_id);
  return null;
}

function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function baseUrl() {
  if (API_BASE) return String(API_BASE).replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location && window.location.origin) {
    return window.location.origin;
  }
  return '';
}

/* The stage owns the scene, so the copied call is the closest standalone
   equivalent: the live scene plus the settings currently on screen. */
function buildRequest() {
  const state = getState() || {};
  const settings = state.render && typeof state.render === 'object' ? state.render : {};
  const body = {};
  if (state.scene && typeof state.scene === 'object') body.scene = state.scene;
  else body.scene_path = 'scene.json';

  const quality = settings.preset;
  if (quality != null && quality !== '') body.quality = quality;
  for (const key of ['backend', 'format', 'out']) {
    const value = settings[key];
    if (typeof value === 'string' && value !== '') body[key] = value;
  }
  for (const key of ['scale', 'mb', 'crf', 'fps', 'jobs']) {
    const value = settings[key];
    if (typeof value === 'number' && Number.isFinite(value)) body[key] = value;
  }

  const url = baseUrl() + RENDER_PATH;
  const json = JSON.stringify(body);
  const curl = [
    'curl -X POST ' + shellQuote(url),
    "-H 'Content-Type: application/json'",
    '--data ' + shellQuote(json),
  ].join(' \\\n  ');

  return { url, body, curl, target: settings.target || 'web' };
}

export function mount(el, opts = {}) {
  if (!el) throw new Error('render toolbar needs a host element');
  const options = opts && typeof opts === 'object' ? opts : {};

  let busy = false;
  let disposed = false;

  const root = h('div', {
    class: 'af-toolbar',
    role: 'toolbar',
    'aria-label': 'Render actions',
  });

  /* --- Start ------------------------------------------------------------ */

  const spinner = h('span', { class: 'af-toolbar__spinner', 'aria-hidden': 'true', hidden: true });
  const startIcon = h('span', { class: 'af-btn__icon' }, icon('film', 14));
  const startLabel = h('span', { class: 'af-btn__label', text: 'Render' });

  const startBtn = h('button', {
    id: 'af-render-start',
    class: 'af-btn af-btn--primary',
    type: 'button',
    title: START_HINT,
    'aria-keyshortcuts': 'Control+Enter Meta+Enter',
    on: { click: () => { start('button'); } },
  }, spinner, startIcon, startLabel);

  /* --- Cancel ----------------------------------------------------------- */

  const cancelBtn = h('button', {
    id: 'af-render-cancel',
    class: 'af-btn af-btn--ghost af-btn--icon',
    type: 'button',
    'aria-label': 'Cancel render',
    disabled: true,
    on: {
      click: () => {
        if (!busy) return;
        bus.emit('render:cancel', { source: 'button' });
      },
    },
  }, icon('stop', 16));

  /* --- Target chip ------------------------------------------------------ */

  const targetBadge = h('span', {
    class: 'af-badge af-badge--info',
    role: 'status',
    'aria-live': 'polite',
  });
  const targetGroup = h('div', { class: 'af-toolbar__group' }, targetBadge);

  /* Where the work happens. A busy spinner on its own could read as a server job,
     so local mode says plainly that the browser is doing the rendering. */
  const modeBadge = h('span', {
    class: 'af-badge af-badge--ok',
    role: 'status',
    'aria-live': 'polite',
  });
  const modeGroup = h('div', { class: 'af-toolbar__group', hidden: true }, modeBadge);

  function updateMode() {
    const local = isLocal();
    // Hiding the whole group keeps the toolbar spacing unchanged in server mode.
    modeGroup.hidden = !local;
    if (!local) return;
    modeBadge.textContent = 'In this browser';
    modeBadge.title = 'This render runs in your browser; nothing is sent to a server.';
    modeBadge.setAttribute('aria-label', 'Renders run in this browser');
  }

  let shownTarget = null;

  function updateTarget() {
    const state = getState() || {};
    const render = state.render && typeof state.render === 'object' ? state.render : {};
    const id = render.target || 'web';
    const label = targetLabel(state.server, id);
    if (label === shownTarget) return;
    shownTarget = label;
    clear(targetBadge);
    targetBadge.appendChild(h('span', { class: 'af-render__target-label', text: 'Target' }));
    targetBadge.appendChild(h('span', { text: label }));
    targetBadge.setAttribute('aria-label', 'Delivery target: ' + label);
    targetBadge.setAttribute('title', 'Deliver for ' + label);
  }

  /* --- Queue summary ---------------------------------------------------- */

  const queueBadge = h('span', {
    class: 'af-badge',
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });

  const jobs = new Map();

  function queueCounts() {
    let queued = 0;
    let running = 0;
    for (const status of jobs.values()) {
      if (status === 'queued') queued += 1;
      else if (status !== 'done' && status !== 'error' && status !== 'cancelled') running += 1;
    }
    return { queued, running };
  }

  function updateQueue() {
    const { queued, running } = queueCounts();
    clear(queueBadge);
    const parts = [];
    if (queued > 0) parts.push(fmtNum(queued) + ' queued');
    if (running > 0) parts.push(fmtNum(running) + ' running');
    if (parts.length === 0) parts.push('Queue empty');
    const empty = queued === 0 && running === 0;
    queueBadge.className = 'af-badge' + (empty ? '' : ' af-badge--info');
    queueBadge.appendChild(h('span', { text: parts.join(' \u00b7 ') }));
    queueBadge.setAttribute(
      'aria-label',
      empty
        ? 'Render queue is empty'
        : 'Render queue: ' + (queued ? fmtNum(queued) + ' queued, ' : '') + fmtNum(running) + ' running'
    );
  }

  function trackJob(job, fallbackStatus) {
    const key = jobKey(job);
    if (key == null) return;
    const status = job && typeof job.status === 'string' ? job.status : fallbackStatus;
    jobs.set(key, status);
    if (DONE_STATUSES.has(status)) jobs.delete(key);
    updateQueue();
  }

  /* --- Actions menu ----------------------------------------------------- */

  const menuHost = h('div', { class: 'af-render__menu' });

  const actionsBtn = h('button', {
    id: 'af-render-actions',
    class: 'af-btn af-btn--ghost af-btn--icon',
    type: 'button',
    'aria-label': 'Render request actions',
    'aria-haspopup': 'menu',
    on: { click: () => { openActions(); } },
  }, icon('copy', 16));

  const actionsMenu = mountMenu(menuHost, {
    items: [
      { id: 'copy-request', label: 'Copy API call', icon: 'copy' },
    ],
    onSelect: (item) => {
      if (!item || item.id !== 'copy-request') return;
      copyRequest();
    },
  });

  function openActions() {
    if (actionsBtn.disabled) return;
    const rect = actionsBtn.getBoundingClientRect();
    actionsMenu.open(Math.round(rect.left), Math.round(rect.bottom + MENU_GAP));
  }

  function copyRequest() {
    const request = buildRequest();
    if (typeof options.onCopyRequest === 'function') {
      try {
        options.onCopyRequest(request);
      } catch (err) {
        console.warn('render toolbar copy callback failed', err);
      }
    }
    bus.emit('render:copy-request', request);
  }

  /* --- Wiring ----------------------------------------------------------- */

  root.appendChild(h('div', { class: 'af-toolbar__group' }, startBtn, cancelBtn));
  root.appendChild(targetGroup);
  root.appendChild(modeGroup);
  root.appendChild(h('div', { class: 'af-toolbar__spacer' }));
  root.appendChild(h('div', { class: 'af-toolbar__group' }, queueBadge, actionsBtn));
  root.appendChild(menuHost);
  el.appendChild(root);

  attachTip(cancelBtn, CANCEL_HINT);
  attachTip(actionsBtn, ACTIONS_HINT);

  updateTarget();
  updateMode();
  updateQueue();
  renderBusy();

  function start(source) {
    if (busy || disposed) return false;
    bus.emit('render:start', { source });
    return false;
  }

  function renderBusy() {
    startBtn.disabled = busy;
    if (busy) startBtn.setAttribute('aria-busy', 'true');
    else startBtn.removeAttribute('aria-busy');
    startBtn.classList.toggle('af-btn--busy', busy);
    spinner.hidden = !busy;
    startIcon.hidden = busy;
    startLabel.textContent = busy ? 'Rendering' : 'Render';
    cancelBtn.disabled = !busy;
  }

  const offs = [
    bus.on('state:change', (detail) => {
      const patch = detail && detail.patch ? detail.patch : null;
      if (!patch) {
        updateTarget();
        updateMode();
        return;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'render')) updateTarget();
      if (Object.prototype.hasOwnProperty.call(patch, 'server')) {
        updateTarget();
        updateMode();
      }
    }),
    bus.on('server:status', () => { updateTarget(); updateMode(); }),
    bus.on('render:queued', (job) => trackJob(job, 'queued')),
    bus.on('render:progress', (job) => trackJob(job, 'running')),
    bus.on('render:done', (job) => trackJob(job, 'done')),
    bus.on('render:error', (job) => trackJob(job, 'error')),
  ];

  const keys = install(
    {
      'mod+enter': () => start('keyboard'),
    },
    { allowInInputs: true }
  );

  function setBusy(value) {
    if (disposed) return;
    busy = value === true;
    renderBusy();
  }

  function unmount() {
    if (disposed) return;
    disposed = true;
    for (const off of offs) off();
    keys.uninstall();
    detachTip(cancelBtn);
    detachTip(actionsBtn);
    actionsMenu.unmount();
    root.remove();
  }

  return { unmount, setBusy };
}
