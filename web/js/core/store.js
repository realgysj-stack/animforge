/* Single source of truth for studio state. Shallow patches, dotted paths. */

import { bus } from './bus.js';

const INITIAL = {
  route: 'compose',
  scene: null,
  graph: null,
  selection: { nodeId: null, layerName: null },
  playhead: { time: 0, playing: false },
  code: { lang: 'python', mode: 'client', source: '' },
  render: {
    preset: 'standard', format: 'mp4', backend: 'auto',
    scale: null, mb: null, crf: null, fps: null, jobs: 1, out: '', target: 'web',
  },
  server: { online: false, version: '', backends: [], encoders: [], presets: [], delivery: [], blocks: null },
  ui: { zoom: 1, panX: 0, panY: 0, tool: 'select', composeTab: 'graph' },
};

let state = structuredCloneSafe(INITIAL);

function structuredCloneSafe(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function emit(patch) {
  bus.emit('state:change', { state, patch });
}

export function getState() {
  return state;
}

export function setState(patch) {
  if (!patch || typeof patch !== 'object') return state;
  state = { ...state, ...patch };
  emit(patch);
  return state;
}

export function setPath(path, value) {
  const parts = String(path).split('.').filter(Boolean);
  if (parts.length === 0) return state;
  const root = { ...state };
  let cursor = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    const child = cursor[key];
    cursor[key] = child && typeof child === 'object' ? { ...child } : {};
    cursor = cursor[key];
  }
  cursor[parts[parts.length - 1]] = value;
  state = root;
  emit({ path, value });
  return state;
}

export function select(path) {
  const parts = String(path).split('.').filter(Boolean);
  let cursor = state;
  for (const part of parts) {
    if (cursor == null) return undefined;
    cursor = cursor[part];
  }
  return cursor;
}

export function subscribe(fn) {
  return bus.on('state:change', ({ state: next, patch }) => fn(next, patch));
}

export function resetState() {
  state = structuredCloneSafe(INITIAL);
  emit({ reset: true });
  return state;
}
