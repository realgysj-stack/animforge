// PHP client generator for the AnimForge REST API.
// Emits a self-contained CLI script: curl extension only, no Composer packages.

const DEFAULT_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';

function phpString(value) {
  // Single-quoted PHP literals only need backslash and quote escaping.
  const escaped = String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `'${escaped}'`;
}

export default {
  id: 'php',
  label: 'PHP',
  ext: 'php',
  family: 'scripting',

  client(opts = {}) {
    const baseUrl = opts.baseUrl || DEFAULT_URL;
    const scenePath = opts.scenePath || DEFAULT_SCENE;
    const format = opts.format || 'mp4';
    const quality = opts.quality || 'standard';
    const out = opts.out || '';
    const q = phpString;
    return `<?php
declare(strict_types=1);
// Render an AnimForge scene over HTTP with the curl extension. Options:
// --scene PATH (default ${scenePath}), --format ${format}, --quality ${quality},
// --out PATH (default ${out || 'unset'}); the server picks the path when unset.

const DEFAULT_BASE_URL = ${q(baseUrl)};
const DEFAULT_SCENE = ${q(scenePath)};
function api(string $method, string $url, ?array $payload, int $timeout): array
{
    $handle = curl_init($url);
    $headers = ['Accept: application/json'];
    if ($payload !== null) {
        $headers[] = 'Content-Type: application/json';
        curl_setopt($handle, CURLOPT_POSTFIELDS, json_encode($payload, JSON_THROW_ON_ERROR));
    }
    curl_setopt_array($handle, [
        CURLOPT_RETURNTRANSFER => true, CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers, CURLOPT_TIMEOUT => $timeout,
    ]);
    $raw = curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    $error = curl_error($handle);
    curl_close($handle);
    if ($raw === false) {
        throw new RuntimeException('curl error: ' . $error);
    }
    $data = json_decode((string) $raw, true);
    if (!is_array($data)) {
        throw new RuntimeException('expected JSON from ' . $url);
    }
    if ($status < 200 || $status >= 300) {
        throw new RuntimeException((string) ($data['error'] ?? 'HTTP ' . $status));
    }
    return $data;
}

$options = getopt('', ['scene:', 'format:', 'quality:', 'out:', 'help']) ?: [];
if (isset($options['help'])) {
    fwrite(STDOUT, "usage: php render.php [--scene PATH] [--format ${format}] [--quality ${quality}] [--out PATH]\\n");
    exit(0);
}
$base = rtrim(getenv('ANIMFORGE_URL') ?: DEFAULT_BASE_URL, '/');
$payload = [
    'scene_path' => $options['scene'] ?? DEFAULT_SCENE,
    'format' => $options['format'] ?? ${q(format)},
    'quality' => $options['quality'] ?? ${q(quality)},
];
${out ? `$payload['out'] = $options['out'] ?? ${q(out)};` : "if (($options['out'] ?? '') !== '') {\n    $payload['out'] = $options['out'];\n}"}
try {
    $health = api('GET', $base . '/health', null, 30);
    printf("server %s online\\n", $health['version'] ?? 'unknown');
    $result = api('POST', $base . '/render', $payload, 600);
} catch (Throwable $exc) {
    fwrite(STDERR, 'error: ' . $exc->getMessage() . "\\n");
    exit(1);
}
printf("wrote %s (%d bytes)\\n", $result['path'] ?? 'unknown', (int) ($result['bytes'] ?? 0));
`;
  },

  snippet(opts = {}) {
    const baseUrl = opts.baseUrl || DEFAULT_URL;
    const scenePath = opts.scenePath || DEFAULT_SCENE;
    const format = opts.format || 'mp4';
    const q = phpString;
    return `<?php

$base = rtrim(getenv('ANIMFORGE_URL') ?: ${q(baseUrl)}, '/');
$body = json_encode(['scene_path' => ${q(scenePath)}, 'format' => ${q(format)}]);
$handle = curl_init($base . '/render');
curl_setopt_array($handle, [
    CURLOPT_RETURNTRANSFER => true, CURLOPT_POSTFIELDS => $body,
    CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
]);
$result = json_decode((string) curl_exec($handle), true) ?: [];
if (!isset($result['path'])) {
    exit('render failed: ' . ($result['error'] ?? curl_error($handle)));
}
printf("wrote %s (%d bytes)\\n", $result['path'], $result['bytes']);
`;
  }
};
