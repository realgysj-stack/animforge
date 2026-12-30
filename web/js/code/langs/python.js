// Python client generator for the AnimForge REST API.
// Emits a self-contained script: standard library only, no requests dependency.

const DEFAULT_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';

function quote(value) {
  // JSON string literals are also valid Python string literals for these values.
  return JSON.stringify(String(value));
}

export default {
  id: 'python',
  label: 'Python',
  ext: 'py',
  family: 'scripting',

  client(opts = {}) {
    const baseUrl = opts.baseUrl || DEFAULT_URL;
    const scenePath = opts.scenePath || DEFAULT_SCENE;
    const format = opts.format || 'mp4';
    const quality = opts.quality || 'standard';
    const out = opts.out || '';
    const lines = [
      '#!/usr/bin/env python3',
      '"""Render an AnimForge scene over HTTP using only the standard library."""',
      'from __future__ import annotations',
      '',
      'import argparse',
      'import json',
      'import os',
      'import sys',
      'import urllib.error',
      'import urllib.request',
      '',
      `BASE_URL = ${quote(baseUrl)}`,
      `DEFAULT_SCENE = ${quote(scenePath)}`,
      '',
      'def fetch_json(url: str, timeout: float = 30.0) -> dict:',
      '    with urllib.request.urlopen(url, timeout=timeout) as response:',
      '        return json.load(response)',
      '',
      'def post_json(url: str, payload: dict, timeout: float = 600.0) -> dict:',
      "    body = json.dumps(payload).encode('utf-8')",
      '    request = urllib.request.Request(',
      "        url, data=body, headers={'Content-Type': 'application/json'})",
      '    with urllib.request.urlopen(request, timeout=timeout) as response:',
      '        return json.load(response)',
      '',
      'def parse_args(argv: list[str]) -> argparse.Namespace:',
      "    parser = argparse.ArgumentParser(description='Render an AnimForge scene.')",
      "    parser.add_argument('--scene', default=DEFAULT_SCENE, help='server scene path')",
      "    parser.add_argument('--format', default=" + quote(format) + ", help='output format')",
      "    parser.add_argument('--quality', default=" + quote(quality) + ", help='quality preset')",
      "    parser.add_argument('--out', default=" + quote(out) + ", help='server output path')",
      '    return parser.parse_args(argv)',
      '',
      'def main(argv: list[str]) -> int:',
      '    args = parse_args(argv)',
      "    base = os.environ.get('ANIMFORGE_URL', BASE_URL).rstrip('/')",
      '    try:',
      "        version = fetch_json(base + '/health').get('version', 'unknown')",
      "        print('server %s is online' % version)",
      '        payload = {',
      "            'scene_path': args.scene, 'format': args.format,",
      "            'quality': args.quality}",
      '        if args.out:',
      "            payload['out'] = args.out",
      "        result = post_json(base + '/render', payload)",
      '    except urllib.error.HTTPError as exc:',
      "        message = exc.read().decode('utf-8', 'replace')",
      "        if message.startswith('{'):",
      "            message = json.loads(message).get('error', message)",
      "        print('error: %s' % message, file=sys.stderr)",
      '        return 1',
      '    except (urllib.error.URLError, OSError) as exc:',
      "        print('error: cannot reach %s (%s)' % (base, exc), file=sys.stderr)",
      '        return 1',
      "    print('wrote %s (%s bytes)' % (result.get('path'), result.get('bytes', 0)))",
      '    return 0',
      '',
      "if __name__ == '__main__':",
      '    sys.exit(main(sys.argv[1:]))'
    ];
    return lines.join('\n');
  },

  snippet(opts = {}) {
    const baseUrl = opts.baseUrl || DEFAULT_URL;
    const scenePath = opts.scenePath || DEFAULT_SCENE;
    const format = opts.format || 'mp4';
    const quality = opts.quality || 'standard';
    const lines = [
      'import json',
      'import os',
      'import urllib.request',
      '',
      `base = os.environ.get('ANIMFORGE_URL', ${quote(baseUrl)}).rstrip('/')`,
      `body = {'scene_path': ${quote(scenePath)}, 'format': ${quote(format)},`,
      `        'quality': ${quote(quality)}}`,
      'request = urllib.request.Request(',
      "    base + '/render', data=json.dumps(body).encode('utf-8'),",
      "    headers={'Content-Type': 'application/json'})",
      'with urllib.request.urlopen(request, timeout=600) as response:',
      '    result = json.load(response)',
      `print(result['path'], result['bytes'], 'bytes')`
    ];
    return lines.join('\n');
  }
};
