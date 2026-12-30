// Elixir REST client generator for the AnimForge studio code panel.
// Produces a complete script that runs with `elixir client.exs` using only the
// Erlang standard library (:httpc) plus a tiny hand-written JSON encoder, so no
// hex dependency or `mix` project is needed.

const DEFAULT_BASE = 'http://localhost:8770';
const DEFAULT_SCENE = 'examples/scenes/title_card.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function pick(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value);
}

// Emit an Elixir double-quoted literal. Escaping `#` keeps `#{...}` inside
// user-supplied values from being read as string interpolation.
function elixirString(value) {
  const escaped = pick(value, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/#/g, '\\#')
    .replace(/\n/g, '\\n');
  return '"' + escaped + '"';
}

function options(opts) {
  const source = opts || {};
  return {
    base: elixirString(pick(source.baseUrl, DEFAULT_BASE)),
    scene: elixirString(pick(source.scenePath, DEFAULT_SCENE)),
    format: elixirString(pick(source.format, DEFAULT_FORMAT)),
    quality: elixirString(pick(source.quality, DEFAULT_QUALITY)),
    out: elixirString(pick(source.out, DEFAULT_OUT)),
  };
}

export default {
  id: 'elixir',
  label: 'Elixir',
  ext: 'exs',
  family: 'functional',

  client(opts) {
    const o = options(opts);
    const source = String.raw`# AnimForge REST client. Renders a scene through POST /render and prints the result.
# Usage: elixir client.exs [SCENE] [--quality Q] [--format F] [--out PATH]
# Defaults: scene ${o.scene}, quality ${o.quality}, format ${o.format}, out ${o.out}.
# Base URL: $ANIMFORGE_URL, else ${o.base}. Needs Elixir 1.15+; :inets and :ssl start below.

base = System.get_env("ANIMFORGE_URL") || ${o.base}

defaults = %{
  "scene" => ${o.scene},
  "quality" => ${o.quality},
  "format" => ${o.format},
  "out" => ${o.out}
}

# /render only receives a flat map of strings, so a tiny encoder beats a dependency.
encode = fn map ->
  escape = fn text -> text |> String.replace("\\", "\\\\") |> String.replace("\"", "\\\"") end
  "{" <> Enum.map_join(map, ",", fn {k, v} -> "\"" <> escape.(k) <> "\":\"" <> escape.(v) <> "\"" end) <> "}"
end

# The first bare argument is the scene; the rest are --quality, --format, --out.
parse = fn parse, args, acc ->
  case args do
    [] -> acc
    [flag, value | rest] when flag in ["--quality", "--format", "--out"] ->
      parse.(parse, rest, Map.put(acc, String.trim_leading(flag, "--"), value))
    ["--" <> flag | _] -> raise ArgumentError, "unknown or incomplete option: --" <> flag
    [scene | rest] -> parse.(parse, rest, Map.put(acc, "scene", scene))
  end
end

call = fn method, path, body ->
  url = String.to_charlist(String.trim_trailing(base, "/") <> path)
  headers = [{~c"content-type", ~c"application/json"}]
  request = if method == :get, do: {url, headers}, else: {url, headers, ~c"application/json", body}

  case :httpc.request(method, request, [timeout: 600_000], body_format: :binary) do
    {:ok, {{_, 200, _}, _, payload}} -> payload
    {:ok, {{_, status, _}, _, payload}} -> raise "AnimForge #{method} #{path} returned HTTP #{status}: #{payload}"
    {:error, reason} -> raise "AnimForge #{method} #{path} failed: #{inspect(reason)}"
  end
end

try do
  opts = parse.(parse, System.argv(), defaults)
  {:ok, _} = Application.ensure_all_started(:inets)
  {:ok, _} = Application.ensure_all_started(:ssl)
  call.(:get, "/health", "")

  payload = call.(:post, "/render", encode.(opts))

  path = Regex.run(~r/"path"\s*:\s*"([^"]*)"/, payload)
  bytes = Regex.run(~r/"bytes"\s*:\s*(\d+)/, payload)
  IO.puts("out: " <> ((path && Enum.at(path, 1)) || opts["out"]))
  IO.puts("bytes: " <> ((bytes && Enum.at(bytes, 1)) || "unknown"))
rescue
  error ->
    IO.puts(:stderr, "render failed: " <> Exception.message(error))
    System.halt(1)
end
`;
    return source;
  },

  snippet(opts) {
    const o = options(opts);
    const body = JSON.stringify({
      scene_path: pick((opts || {}).scenePath, DEFAULT_SCENE),
      quality: pick((opts || {}).quality, DEFAULT_QUALITY),
      format: pick((opts || {}).format, DEFAULT_FORMAT),
      out: pick((opts || {}).out, DEFAULT_OUT),
    });
    const source = String.raw`# POST a render request to AnimForge and print the returned path.
base = System.get_env("ANIMFORGE_URL") || ${o.base}
body = ${elixirString(body)}
url = String.to_charlist(String.trim_trailing(base, "/") <> "/render")
{:ok, _} = Application.ensure_all_started(:inets)
{:ok, _} = Application.ensure_all_started(:ssl)

request = {url, [{~c"content-type", ~c"application/json"}], ~c"application/json", body}

case :httpc.request(:post, request, [timeout: 600_000], body_format: :binary) do
  {:ok, {{_, 200, _}, _, payload}} -> IO.puts(payload)
  {:ok, {{_, status, _}, _, payload}} -> raise "render failed: HTTP #{status} #{payload}"
  {:error, reason} -> raise "render failed: #{inspect(reason)}"
end
`;
    return source;
  },
};
