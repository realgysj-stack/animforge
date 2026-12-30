/* Timeline panel: second ruler, one lane of keyframe diamonds per layer property,
   and a playhead that scrubs the scene. Tracks come from tracks.js so this module
   only owns presentation, scrubbing and retiming. */

import { el, on, clear } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { clamp, fmtDuration } from '../core/format.js';
import { buildTracks } from './tracks.js';

const LABEL_W = 140;
const ROW_H = 26;
const RULER_H = 24;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 8;
const MIN_PPS = 24;
const MAX_PPS = 480;
const TICK_GAP = 62;
const MAX_TICKS = 140;
// Tick steps stay on human-readable fractions of a second so labels never repeat.
const STEPS = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function deepClone(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (err) {
    console.warn('timeline: could not copy scene', err);
    return value;
  }
}

function sceneDuration(scene) {
  const value = scene && Number(scene.duration);
  return Number.isFinite(value) && value > 0 ? value : 3;
}

function sceneFps(scene) {
  const value = scene && Number(scene.fps);
  return Number.isFinite(value) && value > 0 ? value : 30;
}

export function mount(target, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};

  const rowsEl = el('div', { class: 'af-timeline__rows' });
  const rulerLaneEl = el('div', {
    class: 'af-timeline__ruler-lane',
    style: { position: 'relative', flex: '0 0 auto', height: RULER_H + 'px' },
  });
  const rulerEl = el(
    'div',
    { class: 'af-timeline__ruler', style: { position: 'sticky', top: '0', zIndex: '3', display: 'flex' } },
    el('div', {
      class: 'af-timeline__corner',
      'aria-hidden': 'true',
      style: {
        position: 'sticky',
        left: '0',
        zIndex: '4',
        flex: '0 0 ' + LABEL_W + 'px',
        width: LABEL_W + 'px',
        height: RULER_H + 'px',
        background: 'var(--af-bg-elev)',
      },
    }),
    rulerLaneEl,
  );

  const handleEl = el('div', {
    class: 'af-playhead__handle',
    role: 'slider',
    tabindex: '0',
    'aria-label': 'Playhead time',
    'aria-valuemin': '0',
    'aria-valuemax': '3',
    'aria-valuenow': '0',
    'aria-valuetext': '0 ms',
    style: {
      position: 'absolute',
      top: '0',
      left: '-5px',
      width: '12px',
      height: '12px',
      pointerEvents: 'auto',
      cursor: 'ew-resize',
      background: 'var(--af-accent)',
    },
  });
  const playheadEl = el(
    'div',
    {
      class: 'af-playhead',
      style: {
        position: 'absolute',
        top: '0',
        bottom: '0',
        width: '2px',
        marginLeft: '-1px',
        background: 'var(--af-accent)',
        pointerEvents: 'none',
        zIndex: '5',
      },
    },
    handleEl,
  );

  const contentEl = el(
    'div',
    { class: 'af-timeline__content', style: { position: 'relative', minWidth: '100%' } },
    rulerEl,
    rowsEl,
    playheadEl,
  );
  const scrollEl = el('div', {
    class: 'af-timeline__scroll',
    style: { position: 'relative', overflow: 'auto', flex: '1 1 auto', minHeight: '0' },
  });
  scrollEl.appendChild(contentEl);

  const timeEl = el('span', { class: 'af-timeline__time', text: '0 ms / 3.0 s' });
  const zoomOutEl = el('button', {
    class: 'af-timeline__zoom',
    type: 'button',
    'aria-label': 'Zoom out timeline',
    text: '−',
  });
  const zoomInEl = el('button', {
    class: 'af-timeline__zoom',
    type: 'button',
    'aria-label': 'Zoom in timeline',
    text: '+',
  });
  const headEl = el(
    'div',
    { class: 'af-timeline__head', style: { display: 'flex', alignItems: 'center', gap: '0.5rem' } },
    el('span', { class: 'af-timeline__title', text: 'Timeline' }),
    timeEl,
    zoomOutEl,
    zoomInEl,
  );

  const emptyEl = el(
    'div',
    { class: 'af-timeline__empty', hidden: true },
    el('p', { class: 'af-timeline__empty-title', text: 'No animation tracks' }),
    el('p', {
      class: 'af-timeline__empty-msg',
      text: 'Add keyframes to a layer and its tracks will appear here.',
    }),
  );

  const root = el(
    'div',
    {
      class: 'af-timeline',
      style: { display: 'flex', flexDirection: 'column', minHeight: '0', height: '100%' },
    },
    headEl,
    emptyEl,
    scrollEl,
  );
  target.appendChild(root);

  let scene = null;
  let tracks = [];
  let rows = [];
  let duration = 3;
  let zoomLevel = 1;
  let pps = 100;
  let time = 0;
  let tickCache = { key: '', ticks: [] };
  let drag = null;
  let selectedKey = null;
  const offs = [];

  /* ---------------------------------------------------------------- geometry */

  function measureBasePps() {
    const width = scrollEl.clientWidth || 0;
    const usable = width > LABEL_W + 120 ? width - LABEL_W - 4 : 640;
    // At zoom 1 the whole scene fits the lane, so zooming out always has room.
    return clamp(usable / Math.max(duration, 0.2), MIN_PPS, MAX_PPS);
  }

  function ticksFor(perSec) {
    const key = duration.toFixed(3) + '|' + perSec.toFixed(2);
    if (tickCache.key === key) return tickCache.ticks;
    let step = STEPS[STEPS.length - 1];
    for (const candidate of STEPS) {
      if (candidate * perSec >= TICK_GAP) {
        step = candidate;
        break;
      }
    }
    for (let i = STEPS.indexOf(step); i < STEPS.length - 1; i += 1) {
      if (duration / step <= MAX_TICKS) break;
      step = STEPS[i + 1];
    }
    const ticks = [];
    const count = Math.min(Math.floor(duration / step + 1e-6), MAX_TICKS);
    for (let i = 0; i <= count; i += 1) {
      const t = round3(i * step);
      ticks.push({ t, label: fmtDuration(t), x: t * perSec });
    }
    tickCache = { key, ticks };
    return ticks;
  }

  function renderTicks() {
    const ticks = ticksFor(pps);
    const nodes = ticks.map((tick) =>
      el(
        'span',
        {
          class: 'af-timeline__tick',
          style: {
            position: 'absolute',
            left: tick.x + 'px',
            top: '0',
            height: '100%',
            borderLeft: '1px solid var(--af-border)',
          },
        },
        el('span', { class: 'af-timeline__tick-label', text: tick.label }),
      ),
    );
    rulerLaneEl.replaceChildren(...nodes);
  }

  function updateTimeLabel() {
    timeEl.textContent = fmtDuration(time) + ' / ' + fmtDuration(duration);
  }

  function updatePlayhead() {
    const x = clamp(time, 0, duration) * pps;
    playheadEl.style.left = LABEL_W + x + 'px';
    handleEl.setAttribute('aria-valuemax', String(duration));
    handleEl.setAttribute('aria-valuenow', String(round3(time)));
    handleEl.setAttribute('aria-valuetext', fmtDuration(time));
  }

  function layout() {
    pps = measureBasePps() * zoomLevel;
    const laneWidth = Math.max(duration * pps, MIN_PPS);
    contentEl.style.width = LABEL_W + laneWidth + 'px';
    rulerLaneEl.style.width = laneWidth + 'px';
    renderTicks();
    for (const row of rows) {
      row.laneEl.style.width = laneWidth + 'px';
      placeKeys(row);
    }
    updatePlayhead();
    updateTimeLabel();
  }

  /* ------------------------------------------------------------------- tracks */

  function keyListFor(track) {
    const layerRef = track && track.layer;
    const property = track && track.property;
    let layer = null;
    if (layerRef && typeof layerRef === 'object') layer = layerRef;
    else if (typeof layerRef === 'string' && scene && Array.isArray(scene.layers)) {
      layer = scene.layers.find((item) => item && item.name === layerRef) || null;
    }
    if (layer && layer.tracks && Array.isArray(layer.tracks[property])) return layer.tracks[property];
    return Array.isArray(track && track.keys) ? track.keys : [];
  }

  function layerNameFor(track) {
    const layerRef = track && track.layer;
    if (typeof layerRef === 'string') return layerRef;
    if (layerRef && typeof layerRef === 'object' && layerRef.name) return String(layerRef.name);
    return 'Layer';
  }

  function keyLabel(row, t) {
    return row.layerName + ' ' + row.property + ' keyframe at ' + fmtDuration(t);
  }

  function buildKeyNode(row, index) {
    const key = row.keyList[index];
    const t = round3(Number(key && key.t) || 0);
    const node = el('button', {
      class: 'af-key',
      type: 'button',
      'aria-label': keyLabel(row, t),
      dataset: { key: String(index) },
      style: { left: t * pps + 'px' },
    });
    const easing = key && key.easing ? String(key.easing) : '';
    if (easing) node.setAttribute('title', 'Easing: ' + easing);
    return node;
  }

  function fillLane(row) {
    row.keyEls = row.keyList.map((_, index) => buildKeyNode(row, index));
    row.laneEl.replaceChildren(...row.keyEls);
  }

  function placeKeys(row) {
    for (let i = 0; i < row.keyList.length; i += 1) {
      const node = row.keyEls[i];
      if (!node) continue;
      const t = round3(Number(row.keyList[i] && row.keyList[i].t) || 0);
      node.style.left = t * pps + 'px';
      node.setAttribute('aria-label', keyLabel(row, t));
    }
  }

  function buildRow(track) {
    const property = track && track.property != null ? String(track.property) : 'track';
    const layerName = layerNameFor(track);
    const rowEl = el('div', {
      class: 'af-timeline__track',
      dataset: { track: String(rows.length) },
      style: { display: 'flex', height: ROW_H + 'px' },
    });
    const labelEl = el(
      'div',
      {
        class: 'af-timeline__label',
        title: layerName + ' · ' + property,
        style: {
          position: 'sticky',
          left: '0',
          zIndex: '2',
          flex: '0 0 ' + LABEL_W + 'px',
          width: LABEL_W + 'px',
          height: ROW_H + 'px',
          background: 'var(--af-bg-elev)',
        },
      },
      el('span', { class: 'af-timeline__layer', text: layerName }),
      el('span', { class: 'af-timeline__property', text: property }),
    );
    const laneEl = el('div', {
      class: 'af-timeline__lane',
      style: { position: 'relative', flex: '0 0 auto', height: ROW_H + 'px' },
    });
    rowEl.append(labelEl, laneEl);
    rowsEl.appendChild(rowEl);
    const row = { track, layerName, property, keyList: keyListFor(track), rowEl, laneEl, keyEls: [] };
    fillLane(row);
    rows.push(row);
  }

  function renderRows() {
    clear(rowsEl);
    rows = [];
    selectedKey = null;
    const hasTracks = tracks.length > 0;
    emptyEl.hidden = hasTracks;
    scrollEl.hidden = !hasTracks;
    if (!hasTracks) return;
    for (const track of tracks) buildRow(track);
  }

  function rebuildTracks() {
    if (!scene) {
      tracks = [];
      return;
    }
    try {
      const list = buildTracks(scene);
      tracks = Array.isArray(list) ? list.filter((item) => item && typeof item === 'object') : [];
    } catch (err) {
      console.warn('timeline: could not read scene tracks', err);
      tracks = [];
    }
  }

  /* -------------------------------------------------------------------- time */

  function applyTime(value, emit) {
    const next = round3(clamp(Number(value) || 0, 0, duration));
    time = next;
    updatePlayhead();
    updateTimeLabel();
    if (emit) bus.emit('playhead:change', { time: next, playing: false });
  }

  function timeAtClientX(clientX) {
    const rect = rulerLaneEl.getBoundingClientRect();
    if (!rect.width || !pps) return time;
    return round3(clamp((clientX - rect.left) / pps, 0, duration));
  }

  /* ------------------------------------------------------------------- drags */

  function endDrag() {
    if (!drag) return;
    drag = null;
    document.removeEventListener('pointermove', handlePointerMove);
    document.removeEventListener('pointerup', handlePointerUp);
    document.removeEventListener('pointercancel', handlePointerUp);
  }

  function beginDrag(event, mode, extra) {
    drag = Object.assign({ mode, pointerId: event.pointerId, startX: event.clientX }, extra || {});
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', handlePointerUp);
  }

  function selectKeyNode(node) {
    if (selectedKey && selectedKey !== node) {
      selectedKey.classList.remove('af-key--selected');
      selectedKey.setAttribute('aria-pressed', 'false');
    }
    selectedKey = node;
    if (node) {
      node.classList.add('af-key--selected');
      node.setAttribute('aria-pressed', 'true');
    }
  }

  function startKeyDrag(event, node) {
    const trackEl = node.closest('.af-timeline__track');
    const rowIndex = trackEl ? Number(trackEl.dataset.track) : NaN;
    const row = rows[rowIndex];
    if (!row) return;
    const index = Number(node.dataset.key);
    const key = row.keyList[index];
    if (!key || typeof key !== 'object') return;
    event.stopPropagation();
    selectKeyNode(node);
    if (typeof options.onSelectKeyframe === 'function') {
      options.onSelectKeyframe({ layer: row.layerName, property: row.property, index });
    }
    const startT = round3(Number(key.t) || 0);
    beginDrag(event, 'key', { row, key, node, startT, lastT: startT, moved: false });
  }

  function startScrub(event) {
    event.preventDefault();
    applyTime(timeAtClientX(event.clientX), true);
    beginDrag(event, 'scrub');
  }

  function startPlayheadDrag(event) {
    // No preventDefault: the handle stays focusable so arrow keys can nudge the time.
    beginDrag(event, 'playhead');
  }

  function commitKeyDrag() {
    if (!drag || drag.mode !== 'key') return;
    const row = drag.row;
    const moved = drag.moved && drag.lastT !== drag.startT;
    if (!moved) return;
    row.keyList.sort((a, b) => (Number(a && a.t) || 0) - (Number(b && b.t) || 0));
    const index = row.keyList.indexOf(drag.key);
    fillLane(row);
    placeKeys(row);
    selectKeyNode(index >= 0 ? row.keyEls[index] : null);
    if (typeof options.onSceneChange === 'function' && scene) options.onSceneChange(scene);
  }

  function handlePointerMove(event) {
    if (!drag) return;
    if (drag.mode === 'scrub' || drag.mode === 'playhead') {
      applyTime(timeAtClientX(event.clientX), true);
      return;
    }
    if (drag.mode !== 'key') return;
    const dt = (event.clientX - drag.startX) / (pps || 1);
    const next = round3(clamp(drag.startT + dt, 0, duration));
    if (next === drag.lastT) return;
    drag.lastT = next;
    drag.moved = true;
    drag.key.t = next;
    drag.node.style.left = next * pps + 'px';
    drag.node.setAttribute('aria-label', keyLabel(drag.row, next));
  }

  function handlePointerUp() {
    const mode = drag ? drag.mode : '';
    if (mode === 'key') commitKeyDrag();
    endDrag();
  }

  function handlePointerDown(event) {
    if (drag) return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    const node = event.target;
    if (!node || typeof node.closest !== 'function') return;
    const keyNode = node.closest('.af-key');
    if (keyNode) {
      startKeyDrag(event, keyNode);
      return;
    }
    if (node.closest('.af-playhead')) {
      startPlayheadDrag(event);
      return;
    }
    if (node.closest('.af-timeline__lane, .af-timeline__ruler-lane')) startScrub(event);
  }

  /* -------------------------------------------------------------------- zoom */

  function applyZoom(value) {
    const next = clamp(value, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(next - zoomLevel) < 1e-4) return;
    zoomLevel = next;
    layout();
  }

  function zoomAt(clientX, factor) {
    if (!clientX && clientX !== 0) {
      applyZoom(zoomLevel * factor);
      return;
    }
    const anchor = timeAtClientX(clientX);
    const scrollRect = scrollEl.getBoundingClientRect();
    const offset = clientX - scrollRect.left;
    applyZoom(zoomLevel * factor);
    scrollEl.scrollLeft = Math.max(0, LABEL_W + anchor * pps - offset);
  }

  function handleWheel(event) {
    if (event.shiftKey) {
      const delta =
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      scrollEl.scrollLeft += delta;
      event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      zoomAt(event.clientX, event.deltaY < 0 ? 1.15 : 1 / 1.15);
    }
  }

  function handleKeyDown(event) {
    const step = 1 / sceneFps(scene);
    let next = null;
    if (event.key === 'ArrowLeft') next = time - step * (event.shiftKey ? 10 : 1);
    else if (event.key === 'ArrowRight') next = time + step * (event.shiftKey ? 10 : 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = duration;
    if (next === null) return;
    event.preventDefault();
    applyTime(next, true);
  }

  offs.push(on(scrollEl, 'pointerdown', handlePointerDown));
  offs.push(on(scrollEl, 'wheel', handleWheel, { passive: false }));
  offs.push(on(handleEl, 'keydown', handleKeyDown));
  offs.push(
    on(window, 'resize', () => {
      layout();
    }),
  );

  /* -------------------------------------------------------------------- API */

  function setScene(next) {
    scene = next && typeof next === 'object' ? deepClone(next) : null;
    duration = sceneDuration(scene);
    rebuildTracks();
    renderRows();
    applyTime(time, false);
    layout();
  }

  function setTime(value) {
    applyTime(value, false);
  }

  function getTime() {
    return time;
  }

  function zoom(factor) {
    const numeric = Number(factor);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    const rect = scrollEl.getBoundingClientRect();
    const center = rect.width ? rect.left + rect.width / 2 : null;
    zoomAt(center, numeric);
  }

  function unmount() {
    endDrag();
    for (const off of offs) off();
    offs.length = 0;
    if (root.parentNode) root.parentNode.removeChild(root);
    clear(root);
    scene = null;
    tracks = [];
    rows = [];
    tickCache = { key: '', ticks: [] };
  }

  renderRows();
  layout();

  return { unmount, setScene, setTime, getTime, zoom };
}
