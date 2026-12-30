/* Live render progress readout: a determinate bar when the job reports a
   percentage and an indeterminate animation otherwise. Elapsed time ticks once a
   second so a long render never looks frozen. */

import { el } from '../core/dom.js';
import { clamp, fmtBytes, fmtDuration, fmtNum, fmtPercent } from '../core/format.js';
import { downloadBlob } from './report.js';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const STATUS_TEXT = {
  queued: 'Queued',
  running: 'Rendering',
  done: 'Done',
  error: 'Failed',
  cancelled: 'Cancelled',
};

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function percentOf(job) {
  if (!job) return null;
  const percent = num(job.percent);
  if (percent != null) return clamp(percent, 0, 100);

  const progress = num(job.progress);
  if (progress != null) {
    // 0..1 is a fraction, larger values are already percentages.
    return clamp(progress <= 1 ? progress * 100 : progress, 0, 100);
  }

  const done = num(job.done) ?? num(job.frame) ?? num(job.framesDone);
  const total = num(job.totalFrames) ?? num(job.total) ?? num(job.frames) ?? num(job.frameCount);
  if (done != null && total != null && total > 0) return clamp((done / total) * 100, 0, 100);
  return null;
}

/* Only a Blob the engine produced is a file; anything else stays unofferable. */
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

function settingsSummary(settings) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const parts = [];
  const quality = source.quality ?? source.preset;
  if (quality) parts.push(String(quality));
  if (source.format) parts.push(String(source.format).toUpperCase());

  const scale = num(source.scale);
  if (scale != null) parts.push(fmtNum(scale, 2) + 'x');
  const fps = num(source.fps);
  if (fps != null) parts.push(fmtNum(fps) + ' fps');
  const crf = num(source.crf);
  if (crf != null) parts.push('crf ' + fmtNum(crf));
  const mb = num(source.mb);
  if (mb != null) parts.push('max ' + fmtNum(mb, 1) + ' MB');
  const jobs = num(source.jobs);
  if (jobs != null && jobs > 1) parts.push(fmtNum(jobs) + ' jobs');
  const backend = source.backend;
  if (backend && backend !== 'auto') parts.push(String(backend));

  return parts.join(' · ');
}

function elapsedText(start, end) {
  if (!start) return '0 ms';
  return fmtDuration(Math.max(0, ((end ?? Date.now()) - start) / 1000));
}

export function mount(el_, opts = {}) {
  const root = el_;
  const onCancel = typeof opts.onCancel === 'function' ? opts.onCancel : null;

  const container = el('div', { class: 'af-progress' });
  const bar = el('div', {
    class: 'af-progress__bar',
    role: 'progressbar',
    'aria-label': 'Render progress',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
  });
  const fill = el('div', { class: 'af-progress__fill' });
  bar.appendChild(fill);

  const meta = el('div', { class: 'af-progress__meta' });
  const labelEl = el('span', { class: 'af-progress__label' });
  const statusEl = el('span', { class: 'af-progress__status' });
  const settingsEl = el('span', { class: 'af-progress__settings' });
  const elapsedEl = el('span', { class: 'af-progress__elapsed af-mono' });
  const resultEl = el('span', { class: 'af-progress__result' });
  const downloadBtn = el('button', {
    class: 'af-progress__download af-btn af-btn--sm af-btn--ghost',
    type: 'button',
    hidden: true,
  }, 'Download');
  const cancelBtn = el('button', {
    class: 'af-progress__cancel',
    type: 'button',
    'aria-label': 'Cancel render',
    hidden: true,
  }, 'Cancel');
  meta.append(labelEl, statusEl, settingsEl, elapsedEl, resultEl, downloadBtn, cancelBtn);
  container.append(bar, meta);
  if (root) root.appendChild(container);

  let job = null;
  let startedAt = 0;
  let timer = null;
  let reduced = readReducedMotion();
  let cleanupMotion = null;

  function readReducedMotion() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  }

  function stopTimer() {
    if (timer == null) return;
    clearInterval(timer);
    timer = null;
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(tick, 1000);
  }

  function tick() {
    if (!job) return;
    const start = num(job.startedAt) || startedAt;
    if (!start) return;
    elapsedEl.textContent = elapsedText(start, num(job.endedAt));
  }

  function resultSummary() {
    if (!job) return '';
    if (job.status === 'error') return job.error ? String(job.error) : 'Render failed';
    if (job.status === 'cancelled') return 'Render cancelled';
    if (job.status !== 'done') return '';

    const result = job.result && typeof job.result === 'object' ? job.result : {};
    const path = result.path || result.out || result.output || '';
    const bytes = num(result.bytes) ?? num(result.size_bytes) ?? num(result.size);
    const parts = [];
    if (path) parts.push(String(path));
    if (bytes != null) parts.push(fmtBytes(bytes));
    return parts.length ? parts.join(' · ') : 'Render finished';
  }

  function paint() {
    const status = job ? job.status || 'running' : 'idle';
    const percent = percentOf(job);
    const determinate = percent != null;

    container.classList.toggle('af-progress--idle', status === 'idle');
    container.classList.toggle('af-progress--running', status === 'running');
    container.classList.toggle('af-progress--done', status === 'done');
    container.classList.toggle('af-progress--error', status === 'error' || status === 'cancelled');
    container.classList.toggle('af-progress--indeterminate', status === 'running' && !determinate);
    container.classList.toggle('af-progress--reduced-motion', reduced);
    container.setAttribute('aria-busy', status === 'running' ? 'true' : 'false');

    if (determinate) {
      fill.style.width = percent.toFixed(1) + '%';
      bar.setAttribute('aria-valuenow', String(Math.round(percent)));
      bar.setAttribute('aria-valuetext', fmtPercent(percent / 100));
    } else {
      fill.style.removeProperty('width');
      bar.removeAttribute('aria-valuenow');
      bar.removeAttribute('aria-valuetext');
    }

    labelEl.textContent = job ? job.label || 'Render' : 'No render yet';
    statusEl.textContent = STATUS_TEXT[status] || '';
    // Stages differ on whether they nest settings or spread them onto the job.
    const conf = job ? { ...job, ...(job.settings && typeof job.settings === 'object' ? job.settings : {}) } : null;
    settingsEl.textContent = conf ? settingsSummary(conf) : '';
    resultEl.textContent = resultSummary();
    resultEl.classList.toggle('af-progress__result--error', status === 'error');

    const start = job ? num(job.startedAt) || startedAt : 0;
    elapsedEl.textContent = job && start ? elapsedText(start, num(job.endedAt)) : '';
    // A cancel control with nothing behind it would be a dead button.
    cancelBtn.hidden = !onCancel || !(status === 'running' || status === 'queued');

    const blob = status === 'done' ? blobOf(job) : null;
    downloadBtn.hidden = !blob;
    if (blob) downloadBtn.setAttribute('aria-label', 'Download ' + (job.label || 'render'));
  }

  function adopt(next) {
    if (next) {
      job = next;
      if (!startedAt) startedAt = num(next.startedAt) || 0;
    }
    return job;
  }

  function handleCancel() {
    if (!onCancel) return;
    onCancel(job);
  }

  function handleDownload() {
    const blob = job ? blobOf(job) : null;
    if (!blob) return;
    downloadBlob(blob, fileNameOf(job));
  }

  /* An engine reporting frames sends only counts, not a job. Merging them into
     the job in flight keeps one readout instead of replacing it with a blank. */
  function mergeCounters(next) {
    if (!job || !next || typeof next !== 'object') return false;
    if (next.status != null) return false;
    let merged = false;
    for (const key of ['frame', 'total', 'percent', 'progress']) {
      const value = num(next[key]);
      if (value == null) continue;
      job[key] = value;
      merged = true;
    }
    return merged;
  }

  cancelBtn.addEventListener('click', handleCancel);
  downloadBtn.addEventListener('click', handleDownload);

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const media = window.matchMedia(REDUCED_MOTION_QUERY);
    const onMotionChange = () => {
      reduced = media.matches;
      paint();
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onMotionChange);
      cleanupMotion = () => media.removeEventListener('change', onMotionChange);
    }
  }

  paint();

  return {
    unmount() {
      stopTimer();
      if (cleanupMotion) cleanupMotion();
      cleanupMotion = null;
      cancelBtn.removeEventListener('click', handleCancel);
      downloadBtn.removeEventListener('click', handleDownload);
      if (container.parentNode) container.remove();
    },
    begin(next) {
      job = adopt(next);
      startedAt = job ? num(job.startedAt) || Date.now() : 0;
      paint();
      startTimer();
    },
    update(next) {
      if (mergeCounters(next)) {
        paint();
        return;
      }
      adopt(next);
      paint();
    },
    finish(next) {
      adopt(next);
      stopTimer();
      paint();
    },
    fail(next) {
      adopt(next);
      stopTimer();
      paint();
    },
  };
}
