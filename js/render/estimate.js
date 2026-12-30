/* Render cost estimate panel. Figures come from the server's heuristic
   (/estimate); when that endpoint cannot be reached the same arithmetic runs
   locally so the panel keeps working offline and says which it used. */

import { api, ApiError } from '../core/api.js';
import { clear, el } from '../core/dom.js';
import { fmtBytes, fmtDuration, fmtNum } from '../core/format.js';
import { select, subscribe } from '../core/store.js';
import { mount as mountEmpty } from '../ui/empty.js';

const DEBOUNCE_MS = 300;
const STAT_LABELS = ['Frames', 'Output size', 'Megapixels', 'Blur samples', 'Est. time', 'Est. size'];

// Mirrors QUALITY_PRESETS in src/animforge/quality.py and the constants in
// src/animforge/optimize.py. Duplicated deliberately: the offline path must not
// depend on the server it stands in for, so the numbers are kept in step by hand.
const QUALITY = {
  draft: { scale: 0.5, mb: 1, shutter: 0.5 },
  preview: { scale: 0.75, mb: 1, shutter: 0.5 },
  standard: { scale: 1, mb: 2, shutter: 0.5 },
  high: { scale: 1, mb: 4, shutter: 0.5 },
  ultra: { scale: 2, mb: 8, shutter: 0.5 },
};
const SECONDS_PER_WORK_UNIT = 0.02;
const LAYER_COST = 0.1;
const BYTES_PER_PIXEL_FRAME = {
  gif: 0.32,
  mp4: 0.025,
  webm: 0.02,
  mov: 0.45,
  png: 1.1,
  apng: 1.1,
  jpg: 0.045,
  jpeg: 0.045,
};
const DEFAULT_BYTES_PER_PIXEL_FRAME = 0.03;

function numOrNull(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function presetFor(name) {
  const key = String(name == null ? '' : name).toLowerCase();
  return Object.prototype.hasOwnProperty.call(QUALITY, key) ? QUALITY[key] : QUALITY.standard;
}

function formatName(format) {
  return String(format == null || format === '' ? 'mp4' : format).toLowerCase().replace(/^\./, '');
}

/* Effective blur subframe samples for the resolved preset and its mb override,
   the same 1 + (mb - 1) * shutter the server uses. */
function resolveSamples(settings) {
  const preset = presetFor(settings.preset);
  const mb = numOrNull(settings.mb);
  const samples = 1 + (Math.max(1, Math.round(mb == null ? preset.mb : mb)) - 1) * preset.shutter;
  return samples;
}

function localEstimate(scene, settings) {
  const width = numOrNull(scene.width);
  const height = numOrNull(scene.height);
  const sourceFps = numOrNull(scene.fps);
  const duration = numOrNull(scene.duration);
  if (!(width > 0 && height > 0 && sourceFps > 0 && duration > 0)) {
    throw new Error('scene needs numeric width, height, fps and duration');
  }

  const preset = presetFor(settings.preset);
  const scaleValue = numOrNull(settings.scale);
  const scale = scaleValue != null && scaleValue > 0 ? scaleValue : preset.scale;
  const fpsValue = numOrNull(settings.fps);
  const fps = Math.min(240, Math.max(1, fpsValue == null ? sourceFps : fpsValue));

  const outWidth = Math.max(1, Math.floor(width * scale));
  const outHeight = Math.max(1, Math.floor(height * scale));
  const pixels = outWidth * outHeight;
  const frames = Math.max(1, Math.round(duration * fps));

  const layers = Array.isArray(scene.layers) ? scene.layers.length : 0;
  const layerFactor = 1 + LAYER_COST * layers;
  const workUnits = frames * resolveSamples(settings) * (pixels / 1e6) * layerFactor;
  const seconds = workUnits * SECONDS_PER_WORK_UNIT;

  const name = formatName(settings.format);
  const perPixel = Object.prototype.hasOwnProperty.call(BYTES_PER_PIXEL_FRAME, name)
    ? BYTES_PER_PIXEL_FRAME[name]
    : DEFAULT_BYTES_PER_PIXEL_FRAME;

  return {
    frames,
    width: outWidth,
    height: outHeight,
    pixels,
    work_units: workUnits,
    estimated_seconds: seconds,
    estimated_bytes: Math.round(pixels * frames * perPixel),
  };
}

function statRows(result, settings) {
  const samples = resolveSamples(settings);
  const megapixels = Number(result.pixels) / 1e6;
  return [
    { label: 'Frames', value: fmtNum(result.frames) },
    { label: 'Output size', value: fmtNum(result.width) + '\u00d7' + fmtNum(result.height) },
    { label: 'Megapixels', value: fmtNum(megapixels, megapixels < 10 ? 2 : 1) + ' MP' },
    {
      label: 'Blur samples',
      value: samples <= 1 ? 'Off' : fmtNum(samples, Number.isInteger(samples) ? 0 : 1),
    },
    { label: 'Est. time', value: fmtDuration(result.estimated_seconds) },
    { label: 'Est. size', value: fmtBytes(result.estimated_bytes) },
  ];
}

function statCard(label, value) {
  return el(
    'div',
    { class: 'af-estimate__stat' },
    el('span', { class: 'af-estimate__label', text: label, title: label }),
    el('span', { class: 'af-estimate__value', text: value, title: value }),
  );
}

function requestSettings(render) {
  const source = render && typeof render === 'object' ? render : {};
  return {
    preset: source.preset == null ? 'standard' : String(source.preset),
    format: formatName(source.format),
    scale: source.scale == null ? null : source.scale,
    mb: source.mb == null ? null : source.mb,
    fps: source.fps == null ? null : source.fps,
  };
}

function settingsKey(settings) {
  return [settings.preset, settings.format, settings.scale, settings.mb, settings.fps].join('|');
}

export function mount(root) {
  if (!root) throw new Error('estimate.mount needs an element');

  const panel = el('div', { class: 'af-estimate' });
  const body = el('div');
  const note = el('p', {
    class: 'af-hint',
    text: 'Estimates are heuristics derived from scene size and render settings, not guarantees of render time or file size.',
  });
  panel.append(body, note);
  root.append(panel);

  let scene = select('scene');
  let lastScene = scene;
  let lastKey = settingsKey(requestSettings(select('render')));
  let emptyView = null;
  let offlineBadge = null;
  let timer = 0;
  let token = 0;
  let disposed = false;

  function setOffline(offline) {
    if (offline && !offlineBadge) {
      offlineBadge = el('div', {}, el('span', {
        class: 'af-badge af-badge--warn',
        text: 'offline estimate',
        title: 'The estimate service is unreachable; these numbers come from the local heuristic.',
      }));
      panel.insertBefore(offlineBadge, body);
    } else if (!offline && offlineBadge) {
      offlineBadge.remove();
      offlineBadge = null;
    }
  }

  function resetBody() {
    if (emptyView) {
      emptyView.unmount();
      emptyView = null;
    }
    clear(body);
  }

  function showStats(result, settings, offline) {
    resetBody();
    setOffline(offline);
    const grid = el('div', { class: 'af-estimate__grid' });
    for (const row of statRows(result, settings)) grid.append(statCard(row.label, row.value));
    body.append(grid);
  }

  function showLoading() {
    resetBody();
    setOffline(false);
    const grid = el('div', { class: 'af-estimate__grid', 'aria-busy': 'true' });
    for (const label of STAT_LABELS) grid.append(statCard(label, '\u2026'));
    body.append(grid, el('p', { class: 'af-hint', role: 'status', text: 'Estimating render cost\u2026' }));
  }

  function showError(message) {
    resetBody();
    setOffline(false);
    const retry = el('button', {
      type: 'button',
      class: 'af-btn af-btn--sm',
      text: 'Retry',
      on: { click: () => refresh() },
    });
    emptyView = mountEmpty(body, {
      title: 'Estimate unavailable',
      message: message || 'The estimate request failed.',
      action: retry,
    });
  }

  function showEmpty() {
    resetBody();
    setOffline(false);
    emptyView = mountEmpty(body, {
      title: 'No scene yet',
      message: 'Build or import a scene and its render cost will be estimated here.',
    });
  }

  async function run(myToken) {
    if (disposed || myToken !== token) return;
    if (scene == null) {
      showEmpty();
      return;
    }
    const settings = requestSettings(select('render'));
    const payload = { scene, quality: settings.preset, format: settings.format };
    if (settings.scale != null) payload.scale = settings.scale;
    if (settings.mb != null) payload.mb = settings.mb;
    if (settings.fps != null) payload.fps = settings.fps;

    showLoading();
    try {
      const result = await api.estimate(payload);
      if (disposed || myToken !== token) return;
      if (!result || !Number.isFinite(Number(result.pixels))) {
        showError('The estimate response was not in the expected shape.');
        return;
      }
      showStats(result, settings, false);
    } catch (err) {
      if (disposed || myToken !== token) return;
      if (err instanceof ApiError) {
        showError(err.message);
        return;
      }
      try {
        showStats(localEstimate(scene, settings), settings, true);
      } catch {
        showError('This scene cannot be estimated offline; it needs numeric size, fps and duration.');
      }
    }
  }

  function refresh() {
    token += 1;
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    return run(token);
  }

  function schedule() {
    token += 1;
    const myToken = token;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0;
      run(myToken);
    }, DEBOUNCE_MS);
  }

  const unsubscribe = subscribe((state) => {
    if (disposed) return;
    const nextScene = state ? state.scene : null;
    const key = settingsKey(requestSettings(state ? state.render : null));
    const sceneChanged = nextScene !== lastScene;
    if (sceneChanged) {
      lastScene = nextScene;
      scene = nextScene;
    }
    if (sceneChanged || key !== lastKey) {
      lastKey = key;
      schedule();
    }
  });

  if (scene == null) showEmpty();
  else refresh();

  return {
    unmount() {
      disposed = true;
      token += 1;
      if (timer) {
        clearTimeout(timer);
        timer = 0;
      }
      unsubscribe();
      resetBody();
      panel.remove();
    },
    setScene(next) {
      scene = next == null ? null : next;
      lastScene = scene;
      if (disposed) return;
      if (scene == null) showEmpty();
      else refresh();
    },
    refresh,
  };
}
