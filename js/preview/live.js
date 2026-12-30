/* Live animation preview panel for the render stage.
 *
 * Every pixel comes from `compose/preview.js`: this module mounts that renderer
 * into its own viewport and drives the clock by calling its `seek()`. There is
 * no second drawing path, so the preview cannot drift from what the compose
 * stage shows. Playback timing, looping and speed live here because the shared
 * renderer only knows how to run free at wall-clock rate.
 */

import { el, clear, on } from '../core/dom.js';
import { clamp, fmtNum } from '../core/format.js';
import { mount as mountPreview } from '../compose/preview.js';

const DEFAULT_FPS = 30;
const SPEEDS = [0.5, 1, 2];
const SCRUB_STEP = 0.001;

const DEFAULT_LABELS = {
  play: 'Play',
  pause: 'Pause',
  stepBack: 'Previous frame',
  stepForward: 'Next frame',
  loop: 'Loop',
  speed: 'Playback speed',
  timeline: 'Timeline position',
  saveFrame: 'Save frame',
  empty: 'No compiled scene to preview',
};

const scheduleFrame = typeof requestAnimationFrame === 'function'
  ? (fn) => requestAnimationFrame(fn)
  : (fn) => setTimeout(() => fn(Date.now()), 16);
const cancelFrame = typeof cancelAnimationFrame === 'function'
  ? (id) => cancelAnimationFrame(id)
  : (id) => clearTimeout(id);

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function text(value, fallback) {
  return typeof value === 'string' && value ? value : fallback;
}

/* Blob conversion keeps the download working for frames larger than a data URL
   anchor can carry in some browsers. */
function dataUrlToBlob(dataUrl) {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const header = dataUrl.slice('data:'.length, comma);
  const isBase64 = /;base64$/i.test(header);
  const mime = header.split(';')[0] || 'image/png';
  let binary = null;
  try {
    binary = isBase64 ? atob(dataUrl.slice(comma + 1)) : null;
  } catch (err) {
    return null;
  }
  if (binary === null) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function canvasError(err) {
  if (err && err.name === 'SecurityError') {
    return 'the preview canvas is tainted by cross-origin content';
  }
  if (err && typeof err.message === 'string' && err.message) return err.message;
  return 'the browser refused to export the canvas';
}

export function mount(host, opts = {}) {
  if (!host || typeof host.appendChild !== 'function') {
    throw new Error('preview/live.mount needs a host element');
  }
  const options = opts && typeof opts === 'object' ? opts : {};
  const given = options.labels && typeof options.labels === 'object' ? options.labels : {};
  const labels = {};
  for (const key of Object.keys(DEFAULT_LABELS)) {
    labels[key] = text(given[key], DEFAULT_LABELS[key]);
  }

  const fpsOpt = num(options.fps, 0);
  const fps = fpsOpt > 0 ? fpsOpt : DEFAULT_FPS;

  let sceneObj = null;
  let time = 0;
  let playing = false;
  let looping = true;
  let speed = 1;
  let frame = 0;
  let lastStamp = null;
  let saveTimer = 0;
  let disposed = false;

  /* ------------------------------------------------------------ structure */

  const previewHost = el('div', { class: 'af-live__canvas' });
  const emptyNode = el('p', { class: 'af-live__empty', text: labels.empty });
  const viewport = el(
    'div',
    { class: 'af-live__viewport' },
    previewHost,
    emptyNode
  );

  const playBtn = el('button', {
    type: 'button',
    class: 'af-live__btn af-live__btn--play',
    'aria-label': labels.play,
    text: labels.play,
  });
  const stepBackBtn = el('button', {
    type: 'button',
    class: 'af-live__btn',
    'aria-label': labels.stepBack,
    title: labels.stepBack,
    text: '\u2039',
  });
  const stepForwardBtn = el('button', {
    type: 'button',
    class: 'af-live__btn',
    'aria-label': labels.stepForward,
    title: labels.stepForward,
    text: '\u203a',
  });
  const loopBtn = el('button', {
    type: 'button',
    class: 'af-live__btn',
    'aria-label': labels.loop,
    'aria-pressed': 'true',
    text: labels.loop,
  });

  const speedSelect = el('select', {
    class: 'af-live__select',
    'aria-label': labels.speed,
  }, ...SPEEDS.map((value) => el(
    'option',
    { value: String(value), text: value + '\u00d7' }
  )));
  speedSelect.value = '1';

  const transport = el(
    'div',
    { class: 'af-live__transport' },
    playBtn,
    stepBackBtn,
    stepForwardBtn,
    loopBtn,
    speedSelect
  );

  const range = el('input', {
    type: 'range',
    class: 'af-live__range',
    min: '0',
    max: '0',
    step: String(SCRUB_STEP),
    value: '0',
    'aria-label': labels.timeline,
  });

  const scrub = el('div', { class: 'af-live__scrub' }, range);

  const readout = el('span', { class: 'af-live__time', text: '0.00 s / 0.00 s' });

  const saveBtn = el('button', {
    type: 'button',
    class: 'af-live__btn af-live__btn--save',
    'aria-label': labels.saveFrame,
    text: labels.saveFrame,
  });

  const note = el('span', { class: 'af-live__note', role: 'status', 'aria-live': 'polite' });

  const meta = el(
    'div',
    { class: 'af-live__meta' },
    readout,
    saveBtn,
    note
  );

  const controls = el(
    'div',
    { class: 'af-live__controls' },
    transport,
    scrub,
    meta
  );

  const root = el('div', { class: 'af-live' }, viewport, controls);

  clear(host);
  host.appendChild(root);

  const preview = mountPreview(previewHost, {});

  /* ---------------------------------------------------------------- state */

  function duration() {
    const d = sceneObj ? num(sceneObj.duration, 0) : 0;
    return d > 0 ? d : 0;
  }

  function notify() {
    if (typeof options.onTime !== 'function') return;
    try {
      options.onTime(time, duration());
    } catch (err) {
      // A broken readout callback must not stop playback.
    }
  }

  function syncUi() {
    const present = !!sceneObj;
    const d = duration();
    const canPlay = present && d > 0;

    playBtn.textContent = playing ? labels.pause : labels.play;
    playBtn.setAttribute('aria-label', playing ? labels.pause : labels.play);
    playBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
    playBtn.disabled = !canPlay;
    stepBackBtn.disabled = !present;
    stepForwardBtn.disabled = !present;
    range.disabled = !present;
    saveBtn.disabled = !present;

    const max = String(d);
    if (range.max !== max) range.max = max;
    if (range.value !== String(time)) range.value = String(time);

    const label = fmtNum(time, 2) + ' s / ' + fmtNum(d, 2) + ' s';
    readout.textContent = label;
    range.setAttribute('aria-valuetext', label);
    emptyNode.hidden = present;
  }

  function setTime(value) {
    if (disposed) return;
    const d = duration();
    let t = num(value, 0);
    if (t < 0) t = 0;
    if (d > 0 && t > d) t = d;
    time = t;
    preview.seek(time);
    syncUi();
    notify();
  }

  /* ------------------------------------------------------------- playback */

  function pause() {
    if (!playing && !frame) {
      syncUi();
      return;
    }
    playing = false;
    lastStamp = null;
    if (frame) {
      cancelFrame(frame);
      frame = 0;
    }
    syncUi();
  }

  function advance(seconds) {
    const d = duration();
    if (!(d > 0)) {
      setTime(0);
      pause();
      return;
    }
    let t = time + seconds;
    if (t >= d) {
      if (looping) {
        t %= d;
      } else {
        setTime(d);
        pause();
        return;
      }
    }
    setTime(t);
  }

  function tick(stamp) {
    frame = 0;
    if (!playing || disposed) return;
    const now = num(stamp, 0);
    if (lastStamp === null) lastStamp = now;
    let dt = (now - lastStamp) / 1000;
    lastStamp = now;
    // A long gap (tab in background) should not fast-forward the animation.
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    if (dt > 0.25) dt = 0.25;
    advance(dt * speed);
    if (playing && !frame && !disposed) frame = scheduleFrame(tick);
  }

  function play() {
    if (disposed || playing) return;
    if (!sceneObj || !(duration() > 0)) return;
    if (time >= duration()) setTime(0);
    playing = true;
    lastStamp = null;
    syncUi();
    if (!frame) frame = scheduleFrame(tick);
  }

  function isPlaying() {
    return playing;
  }

  /* ----------------------------------------------------------------- api */

  function setScene(next) {
    if (disposed) return;
    const usable = next && typeof next === 'object' ? next : null;
    sceneObj = usable;
    preview.setScene(usable);
    const d = duration();
    time = clamp(time, 0, d);
    if (!usable) time = 0;
    if (playing && !(d > 0)) pause();
    preview.seek(time);
    range.max = String(d);
    syncUi();
    notify();
  }

  function refresh() {
    if (disposed) return;
    if (sceneObj) preview.setScene(sceneObj);
    const d = duration();
    time = clamp(time, 0, d);
    range.max = String(d);
    preview.seek(time);
    syncUi();
    notify();
  }

  function seek(value) {
    setTime(value);
  }

  function stepFrame(delta) {
    if (disposed) return time;
    pause();
    setTime(time + num(delta, 0) / fps);
    return time;
  }

  function getTime() {
    return time;
  }

  function getDuration() {
    return duration();
  }

  /* Reads the canvas the shared renderer created inside this host. Failure is
     reported instead of substituted with a synthesised image. */
  function capture() {
    return new Promise((resolve) => {
      const canvas = host && typeof host.querySelector === 'function'
        ? host.querySelector('canvas')
        : null;
      if (!canvas) {
        resolve({ ok: false, error: 'no preview canvas is mounted yet' });
        return;
      }
      if (!canvas.width || !canvas.height) {
        resolve({ ok: false, error: 'the preview canvas has no pixel buffer to read' });
        return;
      }
      let dataUrl = '';
      try {
        dataUrl = canvas.toDataURL('image/png');
      } catch (err) {
        resolve({ ok: false, error: canvasError(err) });
        return;
      }
      if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/png') !== 0) {
        resolve({ ok: false, error: 'the preview canvas returned no PNG data' });
        return;
      }
      resolve({
        ok: true,
        dataUrl,
        time,
        width: canvas.width,
        height: canvas.height,
      });
    });
  }

  function saveFrame() {
    note.textContent = '';
    saveBtn.disabled = true;
    capture().then((result) => {
      if (disposed) return;
      saveBtn.disabled = !sceneObj;
      if (!result.ok) {
        note.textContent = 'Frame not saved: ' + result.error;
        return;
      }
      const blob = dataUrlToBlob(result.dataUrl);
      if (!blob) {
        note.textContent = 'Frame not saved: the PNG data could not be decoded';
        return;
      }
      const url = URL.createObjectURL(blob);
      const filename = 'animforge-frame-' + result.time.toFixed(3).replace('.', '-') + 's.png';
      const link = el('a', { href: url, download: filename });
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = 0;
        URL.revokeObjectURL(url);
      }, 1000);
      note.textContent = 'Saved frame at ' + fmtNum(result.time, 2) + ' s';
    });
  }

  /* -------------------------------------------------------------- events */

  const disposers = [
    on(playBtn, 'click', () => {
      if (playing) pause();
      else play();
    }),
    on(stepBackBtn, 'click', () => {
      stepFrame(-1);
    }),
    on(stepForwardBtn, 'click', () => {
      stepFrame(1);
    }),
    on(loopBtn, 'click', () => {
      looping = !looping;
      loopBtn.setAttribute('aria-pressed', looping ? 'true' : 'false');
      loopBtn.classList.toggle('af-live__btn--on', looping);
    }),
    on(speedSelect, 'change', () => {
      const next = num(speedSelect.value, 1);
      speed = next > 0 ? next : 1;
    }),
    on(range, 'input', () => {
      setTime(num(range.value, 0));
    }),
    on(saveBtn, 'click', saveFrame),
  ];

  loopBtn.classList.add('af-live__btn--on');
  syncUi();

  function unmount() {
    if (disposed) return;
    disposed = true;
    playing = false;
    if (frame) {
      cancelFrame(frame);
      frame = 0;
    }
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = 0;
    }
    for (const dispose of disposers) dispose();
    disposers.length = 0;
    preview.unmount();
    if (root.parentNode) root.parentNode.removeChild(root);
    sceneObj = null;
  }

  if (options.scene) setScene(options.scene);

  return {
    unmount,
    setScene,
    refresh,
    play,
    pause,
    isPlaying,
    seek,
    getTime,
    getDuration,
    stepFrame,
    capture,
    // Exposed so a sibling panel (the review overlay) can position itself over
    // exactly the drawn frame rather than the whole panel including controls.
    canvasHost: previewHost,
  };
}
