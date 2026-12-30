// Dart client generator for the AnimForge REST API.
// Emits a self-contained script using only dart:io and dart:convert.

const DEFAULT_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';

function dartStr(value) {
  // Escape backslash first, then the quote and the interpolation sigil.
  const body = String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\$/g, '\\$')
    .replace(/\n/g, '\\n');
  return `'${body}'`;
}

function resolve(opts) {
  return {
    baseUrl: opts.baseUrl || DEFAULT_URL,
    scenePath: opts.scenePath || DEFAULT_SCENE,
    format: opts.format || 'mp4',
    quality: opts.quality || 'standard',
    out: opts.out || ''
  };
}

export default {
  id: 'dart',
  label: 'Dart',
  ext: 'dart',
  family: 'web',

  client(opts = {}) {
    const { baseUrl, scenePath, format, quality, out } = resolve(opts);
    const lines = [
      '// Render an AnimForge scene over HTTP. Run with: dart run client.dart',
      "import 'dart:convert';",
      "import 'dart:io';",
      '',
      `const String fallbackUrl = ${dartStr(baseUrl)};`,
      '',
      '/// Reads --scene, --format, --quality and --out; other flags are ignored.',
      'Map<String, String> parseArgs(List<String> argv) {',
      '  final args = <String, String>{',
      `    'scene': ${dartStr(scenePath)}, 'format': ${dartStr(format)},`,
      `    'quality': ${dartStr(quality)}, 'out': ${dartStr(out)},`,
      '  };',
      '  for (var i = 0; i + 1 < argv.length; i += 2) {',
      '    final key = argv[i];',
      "    if (key.startsWith('--') && args.containsKey(key.substring(2))) {",
      '      args[key.substring(2)] = argv[i + 1];',
      '    }',
      '  }',
      '  return args;',
      '}',
      '',
      'Future<Map<String, dynamic>> call(',
      '    HttpClient client, String method, String url, [Object? body]) async {',
      '  final request = await client.openUrl(method, Uri.parse(url));',
      '  request.headers.contentType = ContentType.json;',
      '  if (body != null) request.write(jsonEncode(body));',
      '  final response = await request.close();',
      '  final text = await response.transform(utf8.decoder).join();',
      '  final decoded = text.isEmpty ? null : jsonDecode(text);',
      '  if (response.statusCode >= 400) {',
      "    final detail = decoded is Map ? (decoded['error'] ?? text) : text;",
      "    throw HttpException('HTTP ${response.statusCode}: $detail');",
      '  }',
      '  if (decoded is! Map<String, dynamic>) {',
      "    throw FormatException('unexpected response from $url');",
      '  }',
      '  return decoded;',
      '}',
      '',
      'Future<void> main(List<String> argv) async {',
      '  final args = parseArgs(argv);',
      "  final configured = Platform.environment['ANIMFORGE_URL'] ?? fallbackUrl;",
      "  final base = configured.replaceAll(RegExp(r'/+$'), '');",
      '  final client = HttpClient();',
      '  try {',
      "    final health = await call(client, 'GET', '$base/health');",
      "    stdout.writeln('server ${health['version'] ?? 'unknown'} is online');",
      '    final payload = <String, dynamic>{',
      "      'scene_path': args['scene'], 'format': args['format'],",
      "      'quality': args['quality'],",
      '    };',
      "    if (args['out']!.isNotEmpty) payload['out'] = args['out'];",
      "    final result = await call(client, 'POST', '$base/render', payload);",
      "    stdout.writeln('wrote ${result['path']} (${result['bytes'] ?? 0} bytes)');",
      '  } on IOException catch (error) {',
      "    stderr.writeln('error: ${error.message}');",
      '    exitCode = 1;',
      '  } on FormatException catch (error) {',
      "    stderr.writeln('error: ${error.message}');",
      '    exitCode = 1;',
      '  } finally {',
      '    client.close(force: true);',
      '  }',
      '}'
    ];
    return lines.join('\n');
  },

  snippet(opts = {}) {
    const { baseUrl, scenePath, format, quality } = resolve(opts);
    const lines = [
      "import 'dart:convert';",
      "import 'dart:io';",
      'Future<void> main() async {',
      `  final base = Platform.environment['ANIMFORGE_URL'] ?? ${dartStr(baseUrl)};`,
      '  final client = HttpClient();',
      "  final request = await client.openUrl('POST', Uri.parse('$base/render'));",
      '  request.headers.contentType = ContentType.json;',
      `  request.write(jsonEncode({'scene_path': ${dartStr(scenePath)},`,
      `      'format': ${dartStr(format)}, 'quality': ${dartStr(quality)}}));`,
      '  final response = await request.close();',
      "  final text = await response.transform(utf8.decoder).join();",
      "  stdout.writeln('${response.statusCode} $text');",
      '  client.close();',
      '}'
    ];
    return lines.join('\n');
  }
};
