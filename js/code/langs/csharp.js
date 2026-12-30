// C# language module: emits a runnable .NET 6+ console program (top-level statements)
// that drives the AnimForge REST API. The generated source is assembled line by line
// rather than with template literals: C# interpolation and generics both use curly
// braces, so keeping this emitter free of backticks avoids any escaping accident.

const DEFAULT_BASE = 'http://localhost:8770';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';
const DEFAULT_SCENE = 'examples/scenes/title_card.json';

function pick(value, fallback) {
  return typeof value === 'string' && value ? value : fallback;
}

// JSON string escaping is also valid C# string-literal escaping for these values.
function quote(text) {
  return JSON.stringify(text);
}

function client(opts = {}) {
  const baseUrl = pick(opts.baseUrl, DEFAULT_BASE);
  const scenePath = pick(opts.scenePath, DEFAULT_SCENE);
  const format = pick(opts.format, DEFAULT_FORMAT);
  const quality = pick(opts.quality, DEFAULT_QUALITY);
  const out = pick(opts.out, DEFAULT_OUT);

  const lines = [
    '// AnimForge REST client for .NET 6+ (top-level statements).',
    '// Usage: dotnet run -- [scene.json] [format] [quality] [out]',
    '//   format  default ' + format,
    '//   quality default ' + quality,
    '//   out     default ' + out,
    '// The base URL comes from ANIMFORGE_URL, else the baked-in default.',
    '// Example: ANIMFORGE_URL=http://localhost:8770 dotnet run -- scene.json mp4 high out/a.mp4',
    '',
    'using System;',
    'using System.Collections.Generic;',
    'using System.Net.Http;',
    'using System.Text;',
    'using System.Text.Json;',
    'using System.Threading.Tasks;',
    '',
    'static string Pick(string[] argv, int index, string fallback)',
    '{',
    '    return argv.Length > index && argv[index].Length > 0 ? argv[index] : fallback;',
    '}',
    '',
    'string baseUrl = (Environment.GetEnvironmentVariable("ANIMFORGE_URL") ?? ' + quote(baseUrl) + ').TrimEnd(\'/\');',
    'string scenePath = Pick(args, 0, ' + quote(scenePath) + ');',
    'string format = Pick(args, 1, ' + quote(format) + ');',
    'string quality = Pick(args, 2, ' + quote(quality) + ');',
    'string outPath = Pick(args, 3, ' + quote(out) + ');',
    '',
    'using HttpClient http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };',
    '',
    'try',
    '{',
    '    using HttpResponseMessage health = await http.GetAsync(baseUrl + "/health");',
    '    string healthBody = await health.Content.ReadAsStringAsync();',
    '    if (!health.IsSuccessStatusCode)',
    '    {',
    '        throw new Exception("health check failed: " + (int)health.StatusCode + " " + healthBody);',
    '    }',
    '    Console.WriteLine("server ok: " + healthBody.Trim());',
    '',
    '    // "out" is a C# keyword, so the request body is a dictionary with the exact JSON names.',
    '    var body = new Dictionary<string, string>',
    '    {',
    '        ["scene_path"] = scenePath,',
    '        ["quality"] = quality,',
    '        ["format"] = format,',
    '        ["out"] = outPath,',
    '    };',
    '    using StringContent content = new StringContent(',
    '        JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");',
    '    using HttpResponseMessage response = await http.PostAsync(baseUrl + "/render", content);',
    '    string payload = await response.Content.ReadAsStringAsync();',
    '    if (!response.IsSuccessStatusCode)',
    '    {',
    '        throw new Exception("render failed: " + (int)response.StatusCode + " " + payload);',
    '    }',
    '',
    '    using JsonDocument doc = JsonDocument.Parse(payload);',
    '    JsonElement root = doc.RootElement;',
    '    string path = root.TryGetProperty("path", out JsonElement written) ? written.ToString() : outPath;',
    '    long bytes = root.TryGetProperty("bytes", out JsonElement size) && size.TryGetInt64(out long n) ? n : 0;',
    '    Console.WriteLine("rendered " + path + " (" + bytes + " bytes)");',
    '    return 0;',
    '}',
    'catch (Exception ex)',
    '{',
    '    Console.Error.WriteLine("error: " + ex.Message);',
    '    return 1;',
    '}',
  ];

  return lines.join('\n') + '\n';
}

function snippet(opts = {}) {
  const baseUrl = quote(pick(opts.baseUrl, DEFAULT_BASE));
  const scenePath = quote(pick(opts.scenePath, DEFAULT_SCENE));
  const format = quote(pick(opts.format, DEFAULT_FORMAT));
  const quality = quote(pick(opts.quality, DEFAULT_QUALITY));

  return [
    '// AnimForge render request (.NET 6+, inside an async method).',
    'string baseUrl = (Environment.GetEnvironmentVariable("ANIMFORGE_URL") ?? ' + baseUrl + ').TrimEnd(\'/\');',
    'using HttpClient http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };',
    'var body = new Dictionary<string, string>',
    '{',
    '    ["scene_path"] = ' + scenePath + ',',
    '    ["quality"] = ' + quality + ',',
    '    ["format"] = ' + format + ',',
    '    ["out"] = "out/render.mp4",',
    '};',
    'using var content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");',
    'using HttpResponseMessage response = await http.PostAsync(baseUrl + "/render", content);',
    'response.EnsureSuccessStatusCode();',
    'using JsonDocument doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());',
    'Console.WriteLine(doc.RootElement.GetProperty("path").GetString());',
  ].join('\n');
}

export default {
  id: 'csharp',
  label: 'C#',
  ext: 'cs',
  family: 'dotnet',
  client,
  snippet,
};
