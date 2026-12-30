/* Typed-ish client for the AnimForge HTTP API. Same origin by default. */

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

function sceneArgs(input) {
  if (input == null) return {};
  if (typeof input === 'string') return { scene_path: input };
  if (input.scene_path || input.scene) return input;
  return { scene: input };
}

export const api = {
  health: () => get('/health'),
  presets: () => get('/presets'),
  encoders: () => get('/encoders'),
  backends: () => get('/backends'),
  schema: () => get('/schema'),
  tools: () => get('/tools'),
  blocks: () => get('/blocks'),
  deliveryTargets: () => get('/delivery'),
  validate: (input) => post('/tools/validate_scene', sceneArgs(input)),
  render: (body) => post('/render', body),
  compile: (graph) => post('/compile', { graph }),
  estimate: (body) => post('/estimate', body),
  optimize: (body) => post('/optimize_export', body),
};
