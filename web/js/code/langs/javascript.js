// JavaScript language module: emits a runnable Node 18+ ES module that drives the
// AnimForge REST API. Generated source is assembled with interpolation only for the
// baked-in defaults; template literals inside the generated code are escaped so the
// output keeps its own `${...}` expressions instead of being expanded here.

const DEFAULT_BASE = 'http://localhost:8770';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';
const DEFAULT_SCENE = 'examples/scenes/title_card.json';

function str(value, fallback) {
  const text = typeof value === 'string' && value ? value : fallback;
  const escaped = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return "'" + escaped + "'";
}

function client(opts = {}) {
  const base = str(opts.baseUrl, DEFAULT_BASE);
  const scene = str(opts.scenePath, DEFAULT_SCENE);
  const format = str(opts.format, DEFAULT_FORMAT);
  const quality = str(opts.quality, DEFAULT_QUALITY);
  const out = str(opts.out, DEFAULT_OUT);

  return `#!/usr/bin/env node
// AnimForge REST client for Node 18+ (global fetch, ES module).
// Usage: node client.mjs [scene.json] [format] [quality] [out]
//   format  default ${opts.format || DEFAULT_FORMAT}
//   quality default ${opts.quality || DEFAULT_QUALITY}
//   out     default ${opts.out || DEFAULT_OUT}
// Base URL comes from ANIMFORGE_URL, else the baked-in default.
// Example: ANIMFORGE_URL=http://localhost:8770 node client.mjs scene.json mp4 high out/a.mp4

const base = (process.env.ANIMFORGE_URL || ${base}).replace(/\\/+$/, '');
const args = process.argv.slice(2);
const scene = args[0] || ${scene};
const format = args[1] || ${format};
const quality = args[2] || ${quality};
const out = args[3] || ${out};

async function main() {
  const health = await fetch(\`\${base}/health\`);
  if (!health.ok) {
    const detail = await health.text();
    throw new Error(\`health check failed: \${health.status} \${detail}\`);
  }
  const status = await health.json();
  console.log(\`server ok: version \${status.version ?? 'unknown'}\`);

  const res = await fetch(\`\${base}/render\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scene_path: scene, format, quality, out }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(\`render failed: \${res.status} \${body.error ?? JSON.stringify(body)}\`);
  }
  console.log(\`rendered \${body.path} (\${body.bytes} bytes, \${body.frames} frames)\`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
`;
}

function snippet(opts = {}) {
  const base = str(opts.baseUrl, DEFAULT_BASE);
  const scene = str(opts.scenePath, DEFAULT_SCENE);
  const format = str(opts.format, DEFAULT_FORMAT);
  const quality = str(opts.quality, DEFAULT_QUALITY);

  return `const base = (process.env.ANIMFORGE_URL || ${base}).replace(/\\/+$/, '');

const res = await fetch(\`\${base}/render\`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ scene_path: ${scene}, format: ${format}, quality: ${quality} }),
});

const body = await res.json().catch(() => ({}));
if (!res.ok) {
  throw new Error(\`render failed: \${res.status} \${body.error ?? 'unknown error'}\`);
}

console.log(\`wrote \${body.path} (\${body.bytes} bytes)\`);`;
}

export default {
  id: 'javascript',
  label: 'JavaScript',
  ext: 'mjs',
  family: 'web',
  client,
  snippet,
};
