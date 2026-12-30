/* Render stage: owns the layout shell, the render queue and the request loop.
   Submodules draw into the containers here; this module wires them up. */

import { bus } from '../core/bus.js';
import { getState, setState, subscribe } from '../core/store.js';
import { el, clear } from '../core/dom.js';
import { fmtBytes, fmtDuration, fmtNum } from '../core/format.js';
import { api } from '../core/api.js';
import { mount as mountToolbar } from './toolbar.js';
import { mount as mountSettings } from './settings.js';
import { mount as mountEstimate } from './estimate.js';
import { mount as mountProgress } from './progress.js';
import { createQueue } from './queue.js';
import { mount as mountOptimize } from './optimize.js';
import { mount as mountFormats } from './formats.js';
import { mount as mountTargets } from './targets.js';
import { mount as mountHistory } from './history.js';
import { downloadBlob } from './report.js';
import { currentMode, isLocal, looksOffline } from './mode.js';
import { mount as mountLive } from '../preview/live.js';
import { mount as mountReview } from '../review/panel.js';

const CONTAINERS = ['toolbar', 'settings', 'main', 'side', 'history'];
const SETTING_KEYS = ['preset', 'format', 'backend', 'scale', 'mb', 'crf', 'fps', 'jobs', 'out', 'target'];
const STATUSES = ['queued', 'running', 'done', 'error', 'cancelled'];
const REFRESH_DELAY = 260;
const QUEUE_VISIBLE = 6;

const num = (value, fallback = null) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const messageOf = (err) => (!err ? 'Unknown error' : (err.message ? String(err.message) : String(err)));
const toast = (kind, message) => bus.emit('toast', { kind, message });
const offlineHint = (err) => (looksOffline(err) && !isLocal()
  ? ' The AnimForge API is offline; start it with: animforge web.' : '');

/* A finished render only has a file to hand over when the engine produced one. */
function blobOf(job) {
  if (!job || typeof Blob === 'undefined') return null;
  const result = job.result && typeof job.result === 'object' ? job.result : null;
  const candidate = (result && result.blob) || job.blob || null;
  return candidate instanceof Blob ? candidate : null;
}

function fileNameOf(job) {
  const result = job && job.result && typeof job.result === 'object' ? job.result : {};
  const name = result.out || result.output || result.path || '';
  if (name) return String(name);
  return 'animforge-render.' + String((job && job.format) || 'bin');
}

/* Formats this page can export itself, taken from the encoder catalogue the
   browser engine reports. */
function formatNames(payload) {
  const list = Array.isArray(payload)
    ? payload
    : payload && Array.isArray(payload.encoders) ? payload.encoders : [];
  const names = [];
  for (const row of list) {
    if (!row || row.format == null) continue;
    if (row.available === false) continue;
    const name = String(row.format).toUpperCase();
    if (names.indexOf(name) === -1) names.push(name);
  }
  return names;
}

/* One submodule failing must not take the stage down; the rest stays usable. */
function call(handle, name, ...args) {
  if (!handle || typeof handle[name] !== 'function') return undefined;
  try { return handle[name](...args); } catch (err) {
    console.warn('render: ' + name + ' failed', err);
    return undefined;
  }
}

function safeMount(fn, host) {
  try { return (typeof fn === 'function' ? fn(host) : null) || {}; } catch (err) {
    console.warn('render: panel failed to mount', err);
    return {};
  }
}
const stat = (label, value) => el('div', { class: 'af-estimate__stat' },
  el('span', { class: 'af-estimate__label', text: label }),
  el('span', { class: 'af-estimate__value', text: value }));
function panel(title, body, actions) {
  const header = el('div', { class: 'af-panel__header' }, el('h2', { class: 'af-panel__title', text: title }));
  if (actions) header.appendChild(el('div', { class: 'af-panel__actions' }, actions));
  return el('section', { class: 'af-panel', 'aria-label': title }, header, el('div', { class: 'af-panel__body' }, body));
}

export function mount(root) {
  const shell = el('div', { class: 'af-render' });
  const parts = {};
  for (const name of CONTAINERS) {
    parts[name] = el('div', { class: 'af-render__' + name });
    shell.appendChild(parts[name]);
  }
  root.appendChild(shell);

  const summaryBody = el('div');
  const summary = panel('Scene', summaryBody, el('span', { class: 'af-hint', text: 'read-only' }));
  const queueList = el('ul', { class: 'af-queue', 'aria-label': 'Render queue' });
  const clearBtn = el('button', { type: 'button', class: 'af-btn af-btn--ghost af-btn--sm', text: 'Clear', on: { click: () => clearQueue() } });
  const notice = el('div', { class: 'af-render__notice' });
  const progressSlot = el('div'); const estimateSlot = el('div');
  /* Live preview sits above the queue so the scene being rendered is visible
     while settings are chosen; the review panel sits under it so a note can be
     pinned on the exact frame that looks wrong. */
  const liveSlot = el('div');
  const reviewSlot = el('div');
  parts.main.append(liveSlot, summary, notice, progressSlot, estimateSlot,
    panel('Queue', queueList, clearBtn), reviewSlot);

  const optimizeSlot = el('div'); const formatsSlot = el('div'); const targetsSlot = el('div');
  parts.side.append(optimizeSlot, formatsSlot, targetsSlot);

  const toolbar = safeMount(mountToolbar, parts.toolbar);
  const settings = safeMount(mountSettings, parts.settings);
  const estimate = safeMount(mountEstimate, estimateSlot);
  const progress = safeMount(mountProgress, progressSlot);
  const optimize = safeMount(mountOptimize, optimizeSlot);
  const formats = safeMount(mountFormats, formatsSlot);
  const targets = safeMount(mountTargets, targetsSlot);
  const history = safeMount(mountHistory, parts.history);
  const live = safeMount(mountLive, liveSlot);
  /* The review overlay draws onto the live preview's own canvas host so mark
     regions line up with the frame the user is looking at. Without a canvas
     host the panel still mounts and records notes by timecode. */
  const review = safeMount((host) => mountReview(host, {
    canvasHost: live.canvasHost,
    onSeek: (time) => call(live, 'seek', time),
  }), reviewSlot);

  const disposers = [];
  const listen = (type, fn) => disposers.push(bus.on(type, fn));
  const jobs = [];
  let queue = null;
  let controller = null;
  let activeJob = null;
  let busy = false;
  let refreshTimer = 0;
  let lastScene;
  let lastRender;
  let lastSelection;
  let lastServer;
  let lastMode = currentMode();

  /* Formats the browser engine reports, resolved once for the notice. */
  let localFormats = null;
  let localFormatsPending = null;
  let noticeFormats = null;

  try {
    queue = createQueue({ onChange: () => renderQueue() });
  } catch (err) {
    console.warn('render: queue unavailable', err);
    queue = null;
  }
  const currentTarget = () => {
    const chosen = call(targets, 'getSelected');
    return typeof chosen === 'string' && chosen
      ? chosen : ((getState().render && getState().render.target) || 'web');
  };

  function renderSummary(scene) {
    clear(summaryBody);
    if (!scene || typeof scene !== 'object') {
      summaryBody.append(
        el('p', { class: 'af-hint', text: 'No scene yet. Build one in Compose, then render it here.' }),
        el('button', {
          type: 'button', class: 'af-btn af-btn--primary af-btn--sm', text: 'Go to Compose',
          on: { click: () => setState({ route: 'compose' }) },
        }));
      return;
    }
    const layers = Array.isArray(scene.layers) ? scene.layers.length : 0;
    summaryBody.appendChild(el('div', { class: 'af-estimate__grid' },
      stat('Name', scene.name ? String(scene.name) : 'untitled'),
      stat('Size', fmtNum(num(scene.width, 0)) + ' × ' + fmtNum(num(scene.height, 0))),
      stat('Layers', fmtNum(layers)),
      stat('Duration', fmtDuration(num(scene.duration, 0)))));
  }

  function paintNoticeFormats() {
    if (!noticeFormats) return;
    if (localFormats === null) {
      noticeFormats.textContent = 'Checking which formats this browser can export…';
      return;
    }
    noticeFormats.textContent = localFormats.length
      ? 'Formats this browser exports: ' + localFormats.join(', ') + '.'
      : 'This browser did not report an export format; see Export formats for details.';
  }

  function loadLocalFormats() {
    if (localFormats !== null || localFormatsPending) return;
    localFormatsPending = (async () => {
      try {
        const payload = await api.encoders();
        localFormats = formatNames(payload);
      } catch (err) {
        console.warn('render: in-browser format probe failed', err);
        localFormats = [];
      } finally {
        localFormatsPending = null;
      }
      paintNoticeFormats();
    })();
  }

  /* Local mode is not a failure: the browser engine renders and the file is
     downloaded here, so the notice explains that instead of naming an error. */
  function paintLocalNotice() {
    noticeFormats = el('p', { class: 'af-hint', text: 'Checking which formats this browser can export…' });
    notice.append(
      el('span', { text: 'This page runs without the AnimForge API, so renders run in this browser and nothing is queued on a server. Finished renders download straight to your machine.' }),
      noticeFormats);
    paintNoticeFormats();
    loadLocalFormats();
  }

  function syncNotice(server) {
    clear(notice);
    noticeFormats = null;
    const mode = currentMode();
    if (mode === 'server' || (server && server.online)) return;
    if (mode === 'local') { paintLocalNotice(); return; }
    if (mode === 'probing') {
      notice.append(el('span', { class: 'af-hint', text: 'Checking whether the AnimForge API is available…' }));
      return;
    }
    notice.append(
      el('span', { text: 'The AnimForge API is offline, so estimates and renders are unavailable. Start it with' }),
      el('code', { class: 'af-mono', text: 'animforge web' }),
      el('span', { text: 'and reload; settings, formats and the queue stay usable.' }));
  }

  function renderQueue() {
    clear(queueList);
    if (jobs.length === 0) {
      queueList.appendChild(el('li', { class: 'af-queue__row' }, el('span', { class: 'af-hint', text: 'No renders queued yet.' })));
      return;
    }
    for (const job of jobs.slice(0, QUEUE_VISIBLE)) {
      const raw = String(job.status || 'queued');
      const status = STATUSES.indexOf(raw) === -1 ? 'queued' : raw;
      const meta = [job.format, job.quality, job.size == null ? '' : fmtBytes(job.size)].filter(Boolean);
      const row = el('li', { class: 'af-queue__row' },
        el('span', { class: 'af-queue__status af-queue__status--' + status, text: status }),
        el('span', { class: 'af-mono', text: job.label || 'scene' }),
        el('span', { class: 'af-hint', text: meta.join(' · ') || '—' }));
      if (status === 'queued' || status === 'running') {
        row.appendChild(el('button', {
          type: 'button', class: 'af-btn af-btn--ghost af-btn--sm', text: 'Cancel',
          'aria-label': 'Cancel render of ' + (job.label || 'scene'),
          on: { click: () => cancelJob(job) },
        }));
      }
      const blob = status === 'done' ? blobOf(job) : null;
      if (blob) {
        row.appendChild(el('button', {
          type: 'button', class: 'af-btn af-btn--ghost af-btn--sm', text: 'Download',
          'aria-label': 'Download ' + (job.label || 'render'),
          on: { click: () => saveRender(job, blob) },
        }));
      }
      queueList.appendChild(row);
    }
  }

  /* The file only exists when the engine handed one back; never fake a save. */
  function saveRender(job, blob) {
    const saved = downloadBlob(blob, fileNameOf(job));
    if (saved) toast('ok', 'Saved ' + saved);
    else toast('warn', 'This browser cannot save the render from here.');
  }

  function scheduleRefresh() {
    if (refreshTimer) window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      refreshTimer = 0;
      const scene = getState().scene;
      call(estimate, 'setScene', scene); call(estimate, 'refresh');
      call(optimize, 'setScene', scene); call(optimize, 'refresh', currentTarget());
    }, REFRESH_DELAY);
  }

  function onState(state) {
    let touched = false;
    if (state.scene !== lastScene) {
      lastScene = state.scene;
      renderSummary(lastScene);
      call(live, 'setScene', lastScene);
      call(review, 'setScene', lastScene);
      touched = true;
    }
    if (state.render !== lastRender) { lastRender = state.render; touched = true; }
    if (state.selection !== lastSelection) { lastSelection = state.selection; touched = true; }
    if (state.server !== lastServer) { lastServer = state.server; syncNotice(lastServer); }
    // The probe can settle without the server slice changing, so the notice follows it too.
    const mode = currentMode();
    if (mode !== lastMode) { lastMode = mode; syncNotice(lastServer); }
    if (touched) scheduleRefresh();
  }

  async function startRender() {
    if (busy) { toast('info', 'A render is already running.'); return; }
    const state = getState();
    if (!state.scene) { toast('warn', 'Nothing to render yet. Compose a scene first.'); return; }
    const verdict = call(settings, 'validate');
    if (verdict === false || (verdict && verdict.ok === false)) {
      const first = verdict && Array.isArray(verdict.errors) ? verdict.errors[0] : null;
      const detail = first ? (first.message ? String(first.message) : String(first)) : 'check the values';
      toast('danger', 'Render settings need attention: ' + detail);
      return;
    }
    const drawn = call(settings, 'getSettings');
    const conf = drawn && typeof drawn === 'object' ? { ...(state.render || {}), ...drawn } : { ...(state.render || {}) };
    const body = {
      scene: state.scene, quality: conf.preset || conf.quality || 'standard',
      format: conf.format || 'mp4', backend: conf.backend || 'auto',
      fps: num(conf.fps), crf: num(conf.crf), scale: num(conf.scale), mb: num(conf.mb),
      jobs: Math.max(1, Math.round(num(conf.jobs, 1))),
      out: typeof conf.out === 'string' ? conf.out : '',
    };
    const job = {
      id: 'r' + Date.now().toString(36), createdAt: Date.now(), status: 'queued',
      label: state.scene.name ? String(state.scene.name) : 'untitled',
      quality: body.quality, format: body.format, backend: body.backend,
      request: { quality: body.quality, format: body.format, backend: body.backend, fps: body.fps, crf: body.crf, scale: body.scale, mb: body.mb, jobs: body.jobs, out: body.out },
    };
    jobs.unshift(job);
    if (queue) call(queue, 'add', job);
    bus.emit('render:queued', job);
    renderQueue();
    /* The request is in flight from here on, so the job is running even though a
       synchronous API has no job id to poll; the progress panel says so. */
    job.status = 'running';
    job.startedAt = Date.now();
    renderQueue();
    call(progress, 'begin', job);
    bus.emit('render:progress', job);
    call(toolbar, 'setBusy', true);
    busy = true;
    activeJob = job;
    controller = new AbortController();
    /* api.render accepts no signal, so the controller marks intent: a cancelled
       job ignores whatever the request eventually returns. */
    try {
      const result = await api.render(body);
      if (job.cancelled) return;
      /* The browser engine reports "I cannot do this" as a resolved {ok:false}
         answer rather than a thrown error, so a refusal must not be recorded as a
         finished render. */
      if (result && result.ok === false) {
        const refusal = result.error && (result.error.message || result.error.code);
        throw new Error(refusal ? String(refusal) : 'The renderer refused this job.');
      }
      job.status = 'done';
      job.result = result || null;
      job.size = num(result && result.bytes);
      job.endedAt = Date.now();
      call(progress, 'finish', job);
      call(history, 'add', job);
      bus.emit('render:done', job);
      const out = result && (result.out || result.output || result.path);
      const blob = blobOf(job);
      if (blob) {
        toast('ok', 'Render finished' + (out ? ': ' + String(out) : '')
          + '. Use Download to save it.');
      } else {
        toast('ok', out ? 'Render finished: ' + String(out) : 'Render finished.');
      }
    } catch (err) {
      if (job.cancelled) return;
      job.status = 'error';
      job.error = messageOf(err);
      job.endedAt = Date.now();
      call(progress, 'fail', job);
      call(history, 'add', job);
      bus.emit('render:error', job);
      toast('danger', 'Render failed: ' + job.error + offlineHint(err));
    } finally {
      if (activeJob === job) {
        busy = false; activeJob = null; controller = null;
        call(toolbar, 'setBusy', false);
        renderQueue();
      }
    }
  }

  function cancelRender() {
    if (!controller || !activeJob) { toast('info', 'Nothing is rendering.'); return; }
    const job = activeJob;
    job.cancelled = true;
    job.status = 'cancelled';
    controller.abort();
    if (queue) call(queue, 'cancel', job.id);
    call(progress, 'finish', job);
    controller = null; activeJob = null; busy = false;
    call(toolbar, 'setBusy', false);
    toast('info', 'Render cancelled.');
    renderQueue();
  }

  function cancelJob(job) {
    if (activeJob === job) { cancelRender(); return; }
    job.status = 'cancelled';
    if (queue) call(queue, 'cancel', job.id);
    renderQueue();
  }
  function clearQueue() {
    for (const job of jobs.filter((item) => item.status !== 'running')) jobs.splice(jobs.indexOf(job), 1);
    if (queue) call(queue, 'clear');
    renderQueue();
  }

  function applyPatch(payload) {
    if (!payload || typeof payload !== 'object') return;
    const patch = {};
    for (const key of SETTING_KEYS) if (payload[key] !== undefined) patch[key] = payload[key];
    if (Object.keys(patch).length === 0) return;
    call(settings, 'setSettings', patch);
    setState({ render: { ...(getState().render || {}), ...patch } });
    toast('info', 'Applied the recommended settings.');
  }
  /* Bus payloads arrive as a bare id string or as an object carrying id/key. */
  const pick = (payload, key) => {
    if (typeof payload === 'string') return payload || null;
    if (!payload || typeof payload !== 'object') return null;
    return String(payload[key] != null ? payload[key] : (payload.id != null ? payload.id : '')) || null;
  };
  const setFormat = (payload) => {
    const format = pick(payload, 'format');
    if (!format) return;
    call(settings, 'setSettings', { format });
    setState({ render: { ...(getState().render || {}), format } });
  };
  const setTarget = (payload) => {
    const target = pick(payload, 'target');
    if (!target) return;
    setState({ render: { ...(getState().render || {}), target } });
    call(optimize, 'refresh', target);
  };

  listen('render:start', () => { void startRender(); });
  listen('render:cancel', cancelRender);
  listen('render:apply', applyPatch);
  listen('render:format', setFormat);
  listen('render:target', setTarget);
  /* A browser engine reports frame counts while it works. Only counters are read:
     a payload for another job, or one without numbers, changes nothing. */
  listen('render:progress', (payload) => {
    if (!activeJob || !payload || typeof payload !== 'object') return;
    if (payload.id != null && String(payload.id) !== String(activeJob.id)) return;
    let counted = false;
    for (const key of ['frame', 'total', 'percent', 'progress']) {
      const value = payload[key];
      if (typeof value === 'number' && Number.isFinite(value)) {
        activeJob[key] = value;
        counted = true;
      }
    }
    if (counted) call(progress, 'update', activeJob);
  });
  disposers.push(subscribe(onState));

  lastScene = getState().scene; lastRender = getState().render;
  lastSelection = getState().selection; lastServer = getState().server;
  syncNotice(lastServer);
  renderSummary(lastScene);
  renderQueue();
  call(toolbar, 'setBusy', false);
  call(estimate, 'setScene', lastScene); call(estimate, 'refresh');
  call(optimize, 'setScene', lastScene); call(optimize, 'refresh', currentTarget());
  call(formats, 'refresh');
  call(live, 'setScene', lastScene);
  call(review, 'setScene', lastScene);

  function unmount() {
    if (refreshTimer) window.clearTimeout(refreshTimer);
    refreshTimer = 0;
    if (activeJob) { activeJob.cancelled = true; activeJob.status = 'cancelled'; }
    if (controller) {
      try { controller.abort(); } catch (err) { console.warn('render: abort failed', err); }
      controller = null;
    }
    for (const off of disposers.splice(0)) {
      try { off(); } catch (err) { console.warn('render: unsubscribe failed', err); }
    }
    if (queue) call(queue, 'stop');
    for (const item of [review, live, history, targets, formats, optimize, progress, estimate, settings, toolbar]) call(item, 'unmount');
    if (shell.parentNode) shell.parentNode.removeChild(shell);
    activeJob = null; queue = null; jobs.length = 0;
  }

  return { unmount };
}
