/* In-browser render engine.
 *
 * AnimForge's Python renderer is the full pipeline (ffmpeg, every codec). This module
 * is what the studio uses when no server is reachable, which is the normal case for the
 * static GitHub Pages build: it rasterises frames with the same canvas renderer the
 * editor preview uses (compose/preview.js `drawFrame`) and encodes them with browser
 * APIs that genuinely exist — MediaRecorder for WebM, PNG blobs for stills and frame
 * sequences. Anything that needs ffmpeg returns an explicit error naming the server as
 * the way to get it. It never reports a render it did not perform.
 */

import { drawFrame, normalizeScene } from '../../compose/preview.js';

const DEFAULT_FPS = 30;
const MAX_PIXELS = 4096;
const WEBM_TYPES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const num = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

function fail(code, message, extra) {
  return { ok: false, mode: 'local', error: { code, message, ...(extra || {}) } };
}

function hasBrowser() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  return ctx ? { canvas, ctx } : null;
}

/* Frame budget for a request, clamped so a hostile setting cannot lock up the tab. */
function plan(body) {
  const scene = normalizeScene(body && body.scene);
  if (!scene) return { error: fail('invalid_scene', 'No compilable scene was supplied.') };
  if (!(scene.duration > 0)) return { error: fail('empty_timeline', 'The scene has no duration to render.') };

  const fps = Math.round(clamp(num(body.fps, scene.fps || DEFAULT_FPS), 1, 120));
  const rawScale = num(body.scale, 1);
  const scale = clamp(rawScale > 0 ? rawScale : 1, 0.1, 4);
  let width = Math.round(scene.width * scale);
  let height = Math.round(scene.height * scale);
  if (width > MAX_PIXELS || height > MAX_PIXELS) {
    const shrink = MAX_PIXELS / Math.max(width, height);
    width = Math.round(width * shrink);
    height = Math.round(height * shrink);
  }
  if (!(width > 0) || !(height > 0)) {
    return { error: fail('invalid_size', 'The requested output size is not renderable.') };
  }
  const frames = Math.max(1, Math.round(scene.duration * fps));
  return { scene, fps, scale, width, height, frames, duration: scene.duration };
}

export function downloadBlob(blob, filename) {
  if (!blob || typeof URL === 'undefined' || typeof document === 'undefined') return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || 'animforge-render';
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

function safeName(scene, ext) {
  const source = scene && typeof scene === 'object' ? scene : {};
  const base = source.name ? String(source.name) : 'animforge';
  const clean = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'animforge';
  return clean + '.' + ext;
}

/* ------------------------------------------------------------- single frame */

export async function renderFrame(body) {
  if (!hasBrowser()) return fail('no_browser', 'Frame rendering needs a browser document.');
  const planResult = plan(body);
  if (planResult.error) return planResult.error;
  const { scene, width, height } = planResult;
  const time = clamp(num(body.time, 0), 0, scene.duration);
  const target = createCanvas(width, height);
  if (!target) return fail('no_canvas', 'This browser did not provide a 2D canvas context.');
  if (!drawFrame(target.ctx, scene, time, width, height)) {
    return fail('draw_failed', 'The scene could not be drawn at the requested time.');
  }
  let dataUrl = '';
  try {
    dataUrl = target.canvas.toDataURL('image/png');
  } catch (err) {
    return fail('encode_failed', 'The browser refused to encode the frame: ' + (err && err.message ? err.message : String(err)));
  }
  if (!/^data:image\/png;base64,/.test(dataUrl)) {
    return fail('encode_failed', 'The browser returned no PNG data for this frame.');
  }
  return { ok: true, mode: 'local', dataUrl, time, width, height, frames: 1 };
}

/* ------------------------------------------------------------------ PNG zip */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipHeader(size, ...parts) {
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    if (part instanceof Uint8Array) {
      out.set(part, at);
      at += part.length;
    } else {
      out[at] = part;
      at += 1;
    }
  }
  return out;
}

const le16 = (value) => [value & 0xff, (value >>> 8) & 0xff];
const le32 = (value) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];

/* Minimal store-only ZIP writer. Deflate is not available in the platform without a
 * dependency, and a stored archive is a valid ZIP that every extractor reads. */
function zipStored(files) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = file.bytes;
    const crc = crc32(data);
    const local = zipHeader(30 + name.length, le32(0x04034b50), le16(20), le16(0), le16(0), le16(0), le16(0),
      le32(crc), le32(data.length), le32(data.length), le16(name.length), le16(0), name);
    locals.push(local, data);
    const central = zipHeader(46 + name.length, le32(0x02014b50), le16(20), le16(20), le16(0), le16(0), le16(0),
      le16(0), le32(crc), le32(data.length), le32(data.length), le16(name.length), le16(0), le16(0), le16(0),
      le16(0), le32(0), le32(offset), name);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = zipHeader(22, le32(0x06054b50), le16(0), le16(0), le16(files.length), le16(files.length),
    le32(centralSize), le32(offset), le16(0));
  return new Blob([...locals, ...centrals, end], { type: 'application/zip' });
}

async function pngSequence(planned, onProgress, signal) {
  const { scene, width, height, fps, frames } = planned;
  const target = createCanvas(width, height);
  if (!target) return fail('no_canvas', 'This browser did not provide a 2D canvas context.');
  const files = [];
  for (let index = 0; index < frames; index += 1) {
    if (signal && signal.aborted) return fail('cancelled', 'The render was cancelled.');
    const time = index / fps;
    if (!drawFrame(target.ctx, scene, time, width, height)) {
      return fail('draw_failed', 'Frame ' + index + ' could not be drawn.');
    }
    const blob = await new Promise((resolve) => {
      if (typeof target.canvas.toBlob !== 'function') { resolve(null); return; }
      target.canvas.toBlob((result) => resolve(result), 'image/png');
    });
    if (!blob) return fail('encode_failed', 'The browser could not encode frame ' + index + '.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    files.push({ name: 'frame_' + String(index).padStart(5, '0') + '.png', bytes });
    if (typeof onProgress === 'function') onProgress({ frame: index + 1, total: frames, phase: 'encode' });
    if (index % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const archive = zipStored(files);
  return {
    ok: true, mode: 'local', out: safeName({ name: planned.name }, 'zip'), bytes: archive.size, frames,
    duration: planned.duration, blob: archive, format: 'png-sequence',
    note: 'Stored as a ZIP of PNG frames; the browser cannot write a single PNG sequence file.',
  };
}

/* --------------------------------------------------------------------- WebM */

function pickWebmType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const type of WEBM_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch (err) {
      // Some browsers throw instead of returning false; keep probing.
    }
  }
  return '';
}

async function webmRender(planned, onProgress, signal) {
  const { scene, width, height, fps, frames, duration } = planned;
  const type = pickWebmType();
  if (!type) {
    return fail('codec_unavailable', 'This browser cannot record WebM video here. Export PNG frames instead, or use the AnimForge server for MP4.');
  }
  const target = createCanvas(width, height);
  if (!target || typeof target.canvas.captureStream !== 'function') {
    return fail('capture_unavailable', 'Canvas capture is unavailable in this browser.');
  }
  let stream;
  try {
    stream = target.canvas.captureStream(fps);
  } catch (err) {
    return fail('capture_unavailable', 'Canvas capture failed: ' + (err && err.message ? err.message : String(err)));
  }
  let recorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.round(width * height * fps * 0.12) });
  } catch (err) {
    return fail('recorder_unavailable', 'The browser refused to start a recorder: ' + (err && err.message ? err.message : String(err)));
  }
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event && event.data && event.data.size > 0) chunks.push(event.data);
  };
  const done = new Promise((resolve) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => resolve();
  });

  recorder.start();
  const started = Date.now();
  const interval = 1000 / fps;
  let index = 0;
  let aborted = false;
  // MediaRecorder timestamps follow wall-clock time, so frames are paced in real time
  // to keep the recorded duration equal to the scene duration rather than a fast blur.
  while (index < frames) {
    if (signal && signal.aborted) { aborted = true; break; }
    const due = started + index * interval;
    const wait = due - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 250)));
    if (signal && signal.aborted) { aborted = true; break; }
    if (!drawFrame(target.ctx, scene, index / fps, width, height)) break;
    index += 1;
    if (typeof onProgress === 'function') onProgress({ frame: index, total: frames, phase: 'record' });
  }
  try {
    recorder.stop();
  } catch (err) {
    // A recorder already stopped by the browser is not an error worth surfacing.
  }
  await done;
  if (typeof stream.getTracks === 'function') {
    for (const track of stream.getTracks()) track.stop();
  }
  if (aborted) return fail('cancelled', 'The render was cancelled.');
  if (index < frames) return fail('draw_failed', 'Only ' + index + ' of ' + frames + ' frames could be drawn.');
  const blob = new Blob(chunks, { type: type.split(';')[0] });
  if (!(blob.size > 0)) return fail('encode_failed', 'The recorder produced no video data.');
  return {
    ok: true, mode: 'local', out: safeName({ name: planned.name }, 'webm'), bytes: blob.size, frames,
    duration, blob, format: 'webm',
    note: 'Recorded in real time by the browser at ' + fps + ' fps; MP4 needs the AnimForge server.',
  };
}

/* ------------------------------------------------------------------- public */

const SERVER_ONLY = new Set(['mp4', 'gif', 'apng', 'mov', 'mkv']);

export async function renderScene(body, options = {}) {
  if (!hasBrowser()) return fail('no_browser', 'In-browser rendering needs a browser document.');
  const planResult = plan(body);
  const named = (body && body.scene) || planResult.scene;
  if (planResult.error) return planResult.error;
  const format = String((body && body.format) || 'webm').toLowerCase();
  const onProgress = options && typeof options.onProgress === 'function' ? options.onProgress : null;
  const signal = options ? options.signal : null;
  let result;
  if (format === 'png') {
    result = await renderFrame({ ...body, time: (body && body.time) || 0 });
    if (result.ok) {
      result.out = safeName((body && body.scene) || planResult.scene, 'png');
      result.format = 'png';
      result.bytes = Math.round((result.dataUrl.length - 22) * 0.75);
    }
    return result;
  }
  if (format === 'png-sequence' || format === 'png_sequence' || format === 'frames') {
    return pngSequence({ ...planResult, name: named && named.name }, onProgress, signal);
  }
  if (SERVER_ONLY.has(format)) {
    return fail('format_requires_server', 'The browser cannot write ' + format.toUpperCase() + '. Use the AnimForge server (animforge web) for that format, or export WebM or PNG frames here.',
      { formats: ['webm', 'png', 'png-sequence'] });
  }
  if (format !== 'webm' && format !== 'webm-vp9' && format !== 'webm-vp8') {
    return fail('unknown_format', 'Unknown export format "' + format + '".', { formats: ['webm', 'png', 'png-sequence'] });
  }
  result = await webmRender({ ...planResult, name: named && named.name }, onProgress, signal);
  return result;
}

export function estimateRender(body) {
  const planResult = plan(body);
  if (planResult.error) {
    const error = planResult.error;
    return { ok: false, mode: 'local', error: error.error };
  }
  const { frames, fps, width, height, duration } = planResult;
  const pixels = width * height * frames;
  // A WebM bitrate estimate is a range because the encoder decides quality; presenting a
  // single number would be a guess dressed up as a measurement.
  const low = Math.round(pixels * 0.02);
  const high = Math.round(pixels * 0.12);
  return {
    ok: true, mode: 'local', frames, fps, width, height, duration, seconds: duration,
    bytes: null, bytes_low: low, bytes_high: high, pixels,
    note: 'Browser WebM size cannot be predicted precisely; the range reflects encoder variance. PNG sequences are usually much larger.',
  };
}

export function validateSceneLocal(input) {
  // The caller passes a compiled scene; structural checks live in compose/compile.js.
  const scene = normalizeScene(input);
  if (!scene) {
    return { ok: false, mode: 'local', errors: [{ message: 'Not a scene object.' }], warnings: [] };
  }
  const errors = [];
  const warnings = [];
  if (!(scene.duration > 0)) errors.push({ message: 'Scene duration must be greater than zero.', field: 'duration' });
  if (!Array.isArray(scene.layers) || scene.layers.length === 0) {
    warnings.push({ message: 'Scene has no layers, so every frame will be empty.', field: 'layers' });
  }
  return { ok: errors.length === 0, mode: 'local', errors, warnings };
}

export function optimizeExport(body) {
  return fail('no_local_optimiser', 'Export optimisation re-encodes with ffmpeg, which needs the AnimForge server. The browser can only re-render at a different scale or fps.');
}

export const capabilities = {
  formats: ['webm', 'png', 'png-sequence'],
  serverOnly: ['mp4', 'gif', 'apng'],
  hasMediaRecorder: typeof MediaRecorder !== 'undefined',
  hasCanvas: hasBrowser(),
};
