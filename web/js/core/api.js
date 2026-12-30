/* Client for the AnimForge HTTP API, with a real in-browser fallback.
 *
 * The studio is also published as a static site, where no Python server exists. Rather
 * than failing every call, this module probes the API and, when it is not there, serves
 * the same request shapes from the browser engine (core/local/engine.js) and the static
 * capability catalogue (core/local/catalog.js). Server behaviour is unchanged when a
 * server does answer; a fallback only happens on a connection failure or a 404/501 for
 * the endpoint, so genuine 4xx validation errors still surface as errors.
 */

import { catalogFor } from './local/catalog.js';
import {
  renderScene, renderFrame, estimateRender, validateSceneLocal, optimizeExport, capabilities,
} from './local/engine.js';
import { compileGraph } from '../compose/compile.js';

export const API_BASE = typeof window !== 'undefined' && window.ANIMFORGE_API
  ? String(window.ANIMFORGE_API).replace(/\/+$/, '')
  : '';

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

function url(path) {
  return API_BASE + (path.startsWith('/') ? path : '/' + path);
}

async function parse(res) {
  const text = await res.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text.slice(0, 400) };
    }
  }
  if (!res.ok) {
    const detail = payload && payload.error ? payload.error : res.statusText || 'request failed';
    throw new ApiError(detail, res.status, payload);
  }
  return payload;
}

export async function get(path, opts = {}) {
  const res = await fetch(url(path), { headers: { Accept: 'application/json' }, ...opts });
  return parse(res);
}

export async function post(path, body) {
  const res = await fetch(url(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return parse(res);
}

/* ------------------------------------------------------------------- mode */

let mode = 'probing';
const listeners = new Set();

export function apiMode() {
  return mode;
}

export function onModeChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setMode(next) {
  if (mode === next) return;
  mode = next;
  for (const fn of listeners) {
    try {
      fn(next);
    } catch (err) {
      // A broken listener must not stop the API client from working.
    }
  }
}

/* A missing server is a connection failure (TypeError) or an endpoint the static host
 * simply does not have (404/501). Anything else is a real answer and must not be masked. */
function looksAbsent(err) {
  if (!err) return false;
  if (err.name === 'TypeError') return true;
  if (err instanceof ApiError) return err.status === 404 || err.status === 501 || err.status === 0;
  return false;
}

async function serverThenLocal(serverCall, localCall) {
  if (mode === 'local') return localCall();
  try {
    const result = await serverCall();
    if (mode !== 'server') setMode('server');
    return result;
  } catch (err) {
    if (!looksAbsent(err)) throw err;
    setMode('local');
    return localCall();
  }
}

/* --------------------------------------------------------- local handlers */

function localStatus(message) {
  return new ApiError(message, 0, { mode: 'local' });
}

function localHealth() {
  return {
    ok: true,
    mode: 'local',
    name: 'AnimForge browser studio',
    version: 'browser',
    backend: 'canvas',
    formats: capabilities.formats,
    note: 'No AnimForge server is reachable. Rendering runs in this browser; run `animforge web` for the full ffmpeg pipeline.',
  };
}

async function localCatalog(path) {
  const payload = catalogFor(path);
  if (!payload) throw localStatus('This browser build has no local data for ' + path + '.');
  return payload;
}

function requireScene(body) {
  const scene = body && (body.scene || body);
  if (!scene || typeof scene !== 'object') throw localStatus('A scene object is required.');
  return scene;
}

/* --------------------------------------------------------------- the client */

function sceneArgs(input) {
  if (input == null) return {};
  if (typeof input === 'string') return { scene_path: input };
  if (input.scene_path || input.scene) return input;
  return { scene: input };
}

export const api = {
  health: () => serverThenLocal(() => get('/health'), async () => localHealth()),
  presets: () => serverThenLocal(() => get('/presets'), () => localCatalog('/presets')),
  encoders: () => serverThenLocal(() => get('/encoders'), () => localCatalog('/encoders')),
  backends: () => serverThenLocal(() => get('/backends'), () => localCatalog('/backends')),
  schema: () => serverThenLocal(() => get('/schema'), () => localCatalog('/schema')),
  tools: () => serverThenLocal(() => get('/tools'), () => localCatalog('/tools')),
  blocks: () => serverThenLocal(() => get('/blocks'), () => localCatalog('/blocks')),
  deliveryTargets: () => serverThenLocal(() => get('/delivery'), () => localCatalog('/delivery')),
  validate: (input) => serverThenLocal(
    () => post('/tools/validate_scene', sceneArgs(input)),
    async () => validateSceneLocal(requireScene(sceneArgs(input))),
  ),
  render: (body) => serverThenLocal(() => post('/render', body), () => renderScene(body || {})),
  compile: (graph) => serverThenLocal(
    () => post('/compile', { graph }),
    async () => ({ ok: true, mode: 'local', scene: compileGraph(graph) }),
  ),
  estimate: (body) => serverThenLocal(() => post('/estimate', body), async () => estimateRender(body || {})),
  optimize: (body) => serverThenLocal(() => post('/optimize_export', body), async () => optimizeExport(body || {})),
  frame: (body) => serverThenLocal(
    () => post('/render/frame', body),
    () => renderFrame(body || {}),
  ),
};
