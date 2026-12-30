// TypeScript language pack for the AnimForge code stage: a runnable REST
// client plus a short typed fetch snippet, per WEB_CONTRACT §8.3.
const DEFAULT_BASE = 'http://127.0.0.1:8770';

function pick(value, fallback) {
  return value === undefined || value === null || value === '' ? fallback : value;
}

export default {
  id: 'typescript',
  label: 'TypeScript',
  ext: 'ts',
  family: 'web',

  client(opts = {}) {
    const baseUrl = pick(opts.baseUrl, DEFAULT_BASE);
    const scenePath = pick(opts.scenePath, 'examples/scenes/spinner.json');
    const format = pick(opts.format, 'mp4');
    const quality = pick(opts.quality, 'standard');

    return `// AnimForge render client. Run with: npx tsx client.ts
// Usage: npx tsx client.ts <scenePath> [format] [quality] [out]
// Defaults: scenePath ${scenePath}, format ${format}, quality ${quality},
// out empty (the server picks a file name). Base URL comes from
// ANIMFORGE_URL, falling back to ${baseUrl}.

interface RenderRequest {
  scene_path: string;
  format: string;
  quality: string;
  out?: string;
}

interface RenderResponse {
  path: string;
  frames: number;
  bytes: number;
  scene: string;
  backend: string;
  width: number;
  height: number;
  fps: number;
  elapsed_seconds: number;
}

const BASE_URL: string = process.env.ANIMFORGE_URL ?? ${JSON.stringify(baseUrl)};
const args: string[] = process.argv.slice(2);
const scenePath: string | undefined = args[0];

if (!scenePath) {
  console.error('usage: npx tsx client.ts <scenePath> [format] [quality] [out]');
  process.exit(2);
}

const body: RenderRequest = {
  scene_path: scenePath,
  format: args[1] ?? ${JSON.stringify(format)},
  quality: args[2] ?? ${JSON.stringify(quality)},
};
if (args[3]) {
  body.out = args[3];
}

async function main(): Promise<void> {
  const health = await fetch(BASE_URL + '/health');
  if (!health.ok) {
    throw new Error('health check failed: ' + health.status + ' ' + (await health.text()));
  }
  console.log('server online');

  const res = await fetch(BASE_URL + '/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error('render failed: ' + res.status + ' ' + detail);
  }

  const data = (await res.json()) as RenderResponse;
  console.log('wrote ' + data.path + ' (' + data.bytes + ' bytes)');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
`;
  },

  snippet(opts = {}) {
    const baseUrl = pick(opts.baseUrl, DEFAULT_BASE);
    const scenePath = pick(opts.scenePath, 'examples/scenes/spinner.json');
    const format = pick(opts.format, 'mp4');
    const quality = pick(opts.quality, 'standard');

    return `const BASE_URL: string = process.env.ANIMFORGE_URL ?? ${JSON.stringify(baseUrl)};
interface RenderBody { scene_path: string; format: string; quality: string; }
const body: RenderBody = {
  scene_path: ${JSON.stringify(scenePath)},
  format: ${JSON.stringify(format)},
  quality: ${JSON.stringify(quality)},
};
const res = await fetch(BASE_URL + '/render', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
if (!res.ok) throw new Error('render failed: ' + res.status + ' ' + (await res.text()));
const data = (await res.json()) as { path: string; bytes: number };
console.log(data.path, data.bytes);
`;
  },
};
