// Julia client generator for the AnimForge REST API.
// Emits a self-contained script: stdlib only (Downloads), JSON read back with regexes
// so no JSON3 dependency is required.

const DEFAULT_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';

function quote(value) {
  // JSON string literals are also valid Julia string literals for these values.
  return JSON.stringify(String(value));
}

export default {
  id: 'julia',
  label: 'Julia',
  ext: 'jl',
  family: 'data',

  client(opts = {}) {
    const baseUrl = opts.baseUrl || DEFAULT_URL;
    const scenePath = opts.scenePath || DEFAULT_SCENE;
    const format = opts.format || 'mp4';
    const quality = opts.quality || 'standard';
    const out = opts.out || '';
    const lines = [
      '#!/usr/bin/env julia',
      '# Render an AnimForge scene over HTTP using only the standard library.',
      '# Usage: julia render.jl [--scene=PATH] [--format=mp4] [--quality=standard] [--out=PATH]',
      'using Downloads',
      '',
      `const BASE_URL = ${quote(baseUrl)}`,
      `const DEFAULT_SCENE = ${quote(scenePath)}`,
      '',
      'json_pair(key, value) = repr(String(key)) * ":" * repr(String(value))',
      '',
      'function option(name::AbstractString, default::AbstractString)',
      '    prefix = "--" * name * "="',
      '    for arg in ARGS',
      '        startswith(arg, prefix) && return String(arg[length(prefix) + 1:end])',
      '    end',
      '    return default',
      'end',
      '',
      'function http(url::AbstractString; method::AbstractString = "GET",',
      '              body::Union{Nothing, AbstractString} = nothing)',
      '    buffer = IOBuffer()',
      '    response = Downloads.request(url; method = method, output = buffer,',
      '        input = body === nothing ? nothing : IOBuffer(body),',
      '        headers = ["Accept" => "application/json",',
      '                   "Content-Type" => "application/json"], timeout = 600)',
      '    return response.status, String(take!(buffer))',
      'end',
      '',
      'const PATH_RE = r"\\"path\\"\\s*:\\s*\\"([^\\"]*)\\""',
      'const BYTES_RE = r"\\"bytes\\"\\s*:\\s*(\\d+)"',
      '',
      'function main()',
      `    base = rstrip(get(ENV, "ANIMFORGE_URL", BASE_URL), '/')`,
      '    scene = option("scene", DEFAULT_SCENE)',
      `    format = option("format", ${quote(format)})`,
      `    quality = option("quality", ${quote(quality)})`,
      `    out = option("out", ${quote(out)})`,
      '    try',
      '        status, _ = http(base * "/health")',
      '        200 <= status < 300 || error("health check failed with HTTP $status")',
      '        parts = [json_pair("scene_path", scene), json_pair("format", format),',
      '                 json_pair("quality", quality)]',
      '        isempty(out) || push!(parts, json_pair("out", out))',
      '        payload = "{" * join(parts, ",") * "}"',
      '        status, body = http(base * "/render"; method = "POST", body = payload)',
      '        200 <= status < 300 || error("render failed with HTTP $status: " * body)',
      '        path_match = match(PATH_RE, body)',
      '        bytes_match = match(BYTES_RE, body)',
      '        written = path_match === nothing ? "unknown" : path_match.captures[1]',
      '        bytes = bytes_match === nothing ? "0" : bytes_match.captures[1]',
      '        println("wrote ", written, " (", bytes, " bytes)")',
      '    catch err',
      '        println(stderr, "error: ", sprint(showerror, err))',
      '        return 1',
      '    end',
      '    return 0',
      'end',
      '',
      'exit(main())'
    ];
    return lines.join('\n');
  },

  snippet(opts = {}) {
    const baseUrl = opts.baseUrl || DEFAULT_URL;
    const scenePath = opts.scenePath || DEFAULT_SCENE;
    const format = opts.format || 'mp4';
    const quality = opts.quality || 'standard';
    const lines = [
      'using Downloads',
      '',
      `const base = rstrip(get(ENV, "ANIMFORGE_URL", ${quote(baseUrl)}), '/')`,
      `const scene = ${quote(scenePath)}`,
      'payload = """{"scene_path":$(scene),"format":' + quote(format) + ',"quality":' + quote(quality) + '}"""',
      'buffer = IOBuffer()',
      'response = Downloads.request(base * "/render"; method = "POST",',
      '    input = IOBuffer(payload), output = buffer,',
      '    headers = ["Content-Type" => "application/json"], timeout = 600)',
      'body = String(take!(buffer))',
      '200 <= response.status < 300 || error("render failed: " * body)',
      'written = match(r"\\"path\\"\\s*:\\s*\\"([^\\"]*)\\"", body)',
      'println("wrote ", written === nothing ? "unknown" : written.captures[1])'
    ];
    return lines.join('\n');
  }
};
