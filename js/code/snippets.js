/* Copy-pasteable snippets for the AnimForge REST API, MCP, CLI and scene JSON.
   Every string is escaped for its target language so the output can be pasted
   straight into a shell, a Python file or a browser console without edits. */

const DEFAULTS = {
  baseUrl: 'http://127.0.0.1:8770',
  scenePath: 'examples/scenes/title_card.json',
  format: 'mp4',
  quality: 'standard',
  out: 'out/render.mp4',
};

const DEFAULT_SCENE = {
  name: 'title_card',
  width: 1280,
  height: 720,
  fps: 30,
  duration: 3.0,
  background: '#0b0f14',
  layers: [
    {
      type: 'rect',
      name: 'card',
      x: 640,
      y: 300,
      w: 520,
      h: 180,
      radius: 28,
      color: '#161b22',
      z: 0,
      tracks: {
        y: [
          { t: 0, value: 340, easing: 'back_out' },
          { t: 0.9, value: 300 },
        ],
      },
    },
  ],
};

function normalize(opts) {
  const src = opts && typeof opts === 'object' ? opts : {};
  const baseUrl = String(src.baseUrl || DEFAULTS.baseUrl).replace(/\/+$/, '');
  const pick = (key) => {
    const value = src[key];
    return value === undefined || value === null || value === ''
      ? DEFAULTS[key]
      : String(value);
  };
  return {
    baseUrl: baseUrl || DEFAULTS.baseUrl,
    scenePath: pick('scenePath'),
    format: pick('format'),
    quality: pick('quality'),
    out: pick('out'),
  };
}

function renderPayload(o) {
  return {
    scene_path: o.scenePath,
    quality: o.quality,
    format: o.format,
    out: o.out,
  };
}

/* POSIX single-quote wrapping: everything inside is literal, and an embedded
   quote becomes '\'' so the shell re-opens the quoted string. */
function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

export function curlSnippet(opts) {
  const o = normalize(opts);
  const body = JSON.stringify(renderPayload(o));
  return [
    '# Check the server is up, then queue a render.',
    'curl -sS ' + shellQuote(o.baseUrl + '/health'),
    'curl -sS -X POST ' + shellQuote(o.baseUrl + '/render') + ' \\',
    "  -H 'Content-Type: application/json' \\",
    '  -d ' + shellQuote(body),
  ].join('\n');
}

export function pythonSnippet(opts) {
  const o = normalize(opts);
  const payload = JSON.stringify(renderPayload(o), null, 0);
  return [
    'import json',
    'import urllib.error',
    'import urllib.request',
    '',
    'BASE_URL = ' + JSON.stringify(o.baseUrl),
    'SCENE_PATH = ' + JSON.stringify(o.scenePath),
    '',
    '',
    'def request_json(path, payload=None):',
    '    data = None if payload is None else json.dumps(payload).encode("utf-8")',
    '    headers = {} if payload is None else {"Content-Type": "application/json"}',
    '    method = "GET" if payload is None else "POST"',
    '    req = urllib.request.Request(BASE_URL + path, data=data, headers=headers, method=method)',
    '    try:',
    '        with urllib.request.urlopen(req, timeout=600) as resp:',
    '            body = resp.read().decode("utf-8")',
    '    except urllib.error.HTTPError as exc:',
    '        detail = exc.read().decode("utf-8", "replace")',
    '        raise SystemExit("HTTP %s for %s: %s" % (exc.code, path, detail)) from exc',
    '    except urllib.error.URLError as exc:',
    '        raise SystemExit("Cannot reach %s: %s" % (BASE_URL, exc.reason)) from exc',
    '    return json.loads(body) if body else None',
    '',
    '',
    'def main():',
    '    health = request_json("/health")',
    '    print("server:", (health or {}).get("status", "unknown"))',
    '    result = request_json("/render", ' + payload + ')',
    '    print(json.dumps(result, indent=2))',
    '',
    '',
    'if __name__ == "__main__":',
    '    main()',
  ].join('\n');
}

export function jsSnippet(opts) {
  const o = normalize(opts);
  const payload = JSON.stringify(renderPayload(o), null, 0);
  return [
    'const BASE_URL = ' + JSON.stringify(o.baseUrl) + ';',
    'const SCENE_PATH = ' + JSON.stringify(o.scenePath) + ';',
    '',
    'async function request(path, options) {',
    '  const res = await fetch(BASE_URL + path, options);',
    '  const text = await res.text();',
    '  if (!res.ok) {',
    "    throw new Error('HTTP ' + res.status + ' for ' + path + ': ' + text);",
    '  }',
    '  return text ? JSON.parse(text) : null;',
    '}',
    '',
    'async function main() {',
    '  const health = await request(' + JSON.stringify('/health') + ');',
    "  console.log('server:', (health && health.status) || 'unknown');",
    '  const job = await request(' + JSON.stringify('/render') + ', {',
    "    method: 'POST',",
    "    headers: { 'Content-Type': 'application/json' },",
    '    body: JSON.stringify(' + payload + '),',
    '  });',
    '  console.log(JSON.stringify(job, null, 2));',
    '}',
    '',
    'main().catch((err) => {',
    '  console.error(err.message);',
    '  process.exitCode = 1;',
    '});',
  ].join('\n');
}

export function mcpConfig() {
  /* The MCP transport is stdio, so the config carries the executable and the
     subcommand only; no base URL or scene options apply here. */
  const config = {
    mcpServers: {
      animforge: {
        command: 'animforge',
        args: ['mcp'],
      },
    },
  };
  return JSON.stringify(config, null, 2);
}

export function cliSnippet(opts) {
  const o = normalize(opts);
  return [
    '# Render a scene to a file with the AnimForge CLI.',
    'animforge render ' +
      shellQuote(o.scenePath) +
      ' --quality ' +
      shellQuote(o.quality) +
      ' --format ' +
      shellQuote(o.format) +
      ' -o ' +
      shellQuote(o.out),
  ].join('\n');
}

export function sceneSnippet(scene) {
  const value = scene && typeof scene === 'object' ? scene : DEFAULT_SCENE;
  return JSON.stringify(value, null, 2);
}
