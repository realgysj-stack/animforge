// Bash REST client generator for the AnimForge studio code panel.
// Produces a self-contained POSIX-friendly Bash script that only needs curl and
// sed, so the output runs as `bash animforge_client.sh` on any Linux or macOS box.

const DEFAULT_BASE = 'http://localhost:8770';
const DEFAULT_SCENE = 'examples/scenes/title_card.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function pick(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value);
}

// Escape a value for a Bash double-quoted context. `$` and backticks would
// otherwise expand when the generated script runs, and a stray quote would
// break the surrounding string literal.
function bashValue(value) {
  return pick(value, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`');
}

function options(opts) {
  const source = opts || {};
  return {
    base: bashValue(pick(source.baseUrl, DEFAULT_BASE)),
    scene: bashValue(pick(source.scenePath, DEFAULT_SCENE)),
    format: bashValue(pick(source.format, DEFAULT_FORMAT)),
    quality: bashValue(pick(source.quality, DEFAULT_QUALITY)),
    out: bashValue(pick(source.out, DEFAULT_OUT)),
  };
}

export default {
  id: 'bash',
  label: 'Bash',
  ext: 'sh',
  family: 'scripting',

  client(opts) {
    const o = options(opts);
    const lines = [
      '#!/usr/bin/env bash',
      '# AnimForge REST client. Renders one scene through POST /render and prints the result.',
      '#',
      '# Usage: bash animforge_client.sh [SCENE] [QUALITY] [FORMAT] [OUT]',
      '# Defaults:',
      '#   SCENE   ' + o.scene,
      '#   QUALITY ' + o.quality,
      '#   FORMAT  ' + o.format,
      '#   OUT     ' + o.out,
      '# Base URL: ANIMFORGE_URL if set, else ' + o.base,
      'set -euo pipefail',
      '',
      'BASE_URL="${ANIMFORGE_URL:-' + o.base + '}"',
      'SCENE="${1:-' + o.scene + '}"',
      'QUALITY="${2:-' + o.quality + '}"',
      'FORMAT="${3:-' + o.format + '}"',
      'OUT="${4:-' + o.out + '}"',
      '',
      'fail() {',
      "  printf 'render failed: %s\\n' \"$1\" >&2",
      '  exit 1',
      '}',
      '',
      'curl -fsS "$BASE_URL/health" >/dev/null || fail "cannot reach $BASE_URL/health"',
      '',
      'payload=$(cat <<JSON',
      '{"scene_path":"$SCENE","quality":"$QUALITY","format":"$FORMAT","out":"$OUT"}',
      'JSON',
      ')',
      '',
      'response=$(curl -sS -X POST "$BASE_URL/render" \\',
      '  -H "Content-Type: application/json" \\',
      '  -d "$payload" 2>&1) || fail "POST /render failed: $response"',
      '',
      'error=$(printf \'%s\' "$response" | sed -n \'s/.*"error": *"\\([^"]*\\)".*/\\1/p\')',
      'if [ -n "$error" ]; then fail "server error: $error"; fi',
      '',
      'path=$(printf \'%s\' "$response" | sed -n \'s/.*"out": *"\\([^"]*\\)".*/\\1/p\')',
      'bytes=$(printf \'%s\' "$response" | sed -n \'s/.*"bytes": *\\([0-9][0-9]*\\).*/\\1/p\')',
      '',
      'if [ -z "$path" ]; then',
      '  fail "unexpected response: $response"',
      'fi',
      '',
      "printf 'rendered: %s\\n' \"$path\"",
      "printf 'bytes: %s\\n' \"${bytes:-unknown}\"",
    ];
    return lines.join('\n') + '\n';
  },

  snippet(opts) {
    const o = options(opts);
    const lines = [
      '#!/usr/bin/env bash',
      '# Render a scene through POST /render and print the server response.',
      'set -euo pipefail',
      'base="${ANIMFORGE_URL:-' + o.base + '}"',
      'payload=$(cat <<JSON',
      '{"scene_path":"' + o.scene + '","quality":"' + o.quality + '","format":"' +
        o.format + '","out":"' + o.out + '"}',
      'JSON',
      ')',
      'curl -fsS "$base/health" >/dev/null',
      'curl -fsS -X POST "$base/render" \\',
      '  -H "Content-Type: application/json" -d "$payload"',
    ];
    return lines.join('\n') + '\n';
  },
};
