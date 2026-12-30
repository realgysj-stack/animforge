// Ruby REST client generator for the AnimForge studio code panel.
// Produces a complete Ruby 3 script using only the standard library so the
// output runs with `ruby animforge_client.rb` and no gem install step.

const DEFAULT_BASE = 'http://localhost:8770';
const DEFAULT_SCENE = 'examples/scenes/title_card.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function pick(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value);
}

// Emit a Ruby double-quoted literal. Escaping `#` keeps any interpolation
// markers in user-supplied values inert when Ruby parses the generated file.
function rubyString(value) {
  const text = pick(value, '');
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/#/g, '\\#')
    .replace(/\n/g, '\\n');
  return '"' + escaped + '"';
}

function options(opts) {
  const source = opts || {};
  return {
    base: rubyString(pick(source.baseUrl, DEFAULT_BASE)),
    scene: rubyString(pick(source.scenePath, DEFAULT_SCENE)),
    format: rubyString(pick(source.format, DEFAULT_FORMAT)),
    quality: rubyString(pick(source.quality, DEFAULT_QUALITY)),
    out: rubyString(pick(source.out, DEFAULT_OUT)),
  };
}

export default {
  id: 'ruby',
  label: 'Ruby',
  ext: 'rb',
  family: 'scripting',

  client(opts) {
    const o = options(opts);
    const lines = [
      '#!/usr/bin/env ruby',
      '# frozen_string_literal: true',
      '',
      '# AnimForge REST client. Renders a scene through POST /render and prints the result.',
      '#',
      '# Usage: ruby animforge_client.rb [SCENE] [--quality Q] [--format F] [--out PATH]',
      '# Defaults: SCENE examples/scenes/title_card.json, quality standard, format mp4,',
      '# out out/render.mp4. Base URL: ANIMFORGE_URL env var, else http://localhost:8770.',
      '',
      'require "json"',
      'require "net/http"',
      'require "uri"',
      '',
      'BASE_URL = ENV.fetch("ANIMFORGE_URL", ' + o.base + ')',
      'DEFAULTS = {',
      '  scene: ' + o.scene + ',',
      '  quality: ' + o.quality + ',',
      '  format: ' + o.format + ',',
      '  out: ' + o.out,
      '}.freeze',
      '',
      'def parse_args(argv)',
      '  args = argv.dup',
      '  opts = DEFAULTS.dup',
      '  opts[:scene] = args.shift unless args.empty? || args.first.start_with?("--")',
      '  until args.empty?',
      '    flag = args.shift',
      '    key = flag.sub(/\\A--/, "").tr("-", "_").to_sym',
      '    abort("unknown option: #{flag}") unless DEFAULTS.key?(key)',
      '    abort("missing value for #{flag}") if args.empty?',
      '    opts[key] = args.shift',
      '  end',
      '  opts',
      'end',
      '',
      'def call(method, path, body = nil)',
      '  root = BASE_URL.end_with?("/") ? BASE_URL : "#{BASE_URL}/"',
      '  uri = URI.join(root, path)',
      '  http = Net::HTTP.new(uri.host, uri.port)',
      '  http.use_ssl = uri.scheme == "https"',
      '  http.read_timeout = 600',
      '  request = method == :get ? Net::HTTP::Get.new(uri) : Net::HTTP::Post.new(uri)',
      '  request["Content-Type"] = "application/json" if body',
      '  request.body = JSON.generate(body) if body',
      '  response = http.request(request)',
      '  raise "HTTP #{response.code}: #{response.body}" unless response.is_a?(Net::HTTPSuccess)',
      '  response.body',
      'end',
      '',
      'begin',
      '  opts = parse_args(ARGV)',
      '  call(:get, "health")',
      '  body = { scene_path: opts[:scene], quality: opts[:quality], format: opts[:format], out: opts[:out] }',
      '  result = JSON.parse(call(:post, "render", body))',
      '  puts "out: #{result["out"] || opts[:out]}"',
      '  puts "bytes: #{result["bytes"] || "unknown"}"',
      'rescue StandardError => e',
      '  warn "render failed: #{e.message}"',
      '  exit 1',
      'end',
    ];
    return lines.join('\n') + '\n';
  },

  snippet(opts) {
    const o = options(opts);
    const lines = [
      'require "json"',
      'require "net/http"',
      'require "uri"',
      '',
      'base = ENV.fetch("ANIMFORGE_URL", ' + o.base + ')',
      'uri = URI.join(base.end_with?("/") ? base : "#{base}/", "render")',
      'http = Net::HTTP.new(uri.host, uri.port)',
      'http.use_ssl = uri.scheme == "https"',
      'req = Net::HTTP::Post.new(uri, "Content-Type" => "application/json")',
      'req.body = JSON.generate({ scene_path: ' + o.scene + ', quality: ' + o.quality + ', format: ' + o.format + ', out: ' + o.out + ' })',
      'res = http.request(req)',
      'abort("render failed: HTTP #{res.code} #{res.body}") unless res.is_a?(Net::HTTPSuccess)',
      'data = JSON.parse(res.body)',
      'puts "out: #{data["out"]}, bytes: #{data["bytes"]}"',
    ];
    return lines.join('\n') + '\n';
  },
};
