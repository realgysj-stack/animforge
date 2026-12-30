// Lua 5.3+ REST client generator for the AnimForge studio code panel.
// Lua ships no standard-library HTTP client, so the generated code shells out to
// the curl binary through io.popen; that dependency is documented in the script.

const DEFAULT_BASE_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function pick(opts, key, fallback) {
  const raw = opts && opts[key];
  return typeof raw === 'string' && raw.trim() ? raw : fallback;
}

/* A double-quoted Lua literal. Backslashes, quotes and control bytes are escaped
 * so any option value survives the round trip into the generated source. */
function luaString(text) {
  const body = String(text).replace(/[\\"\u0000-\u001f]/g, (ch) => {
    if (ch === '\\') return '\\\\';
    if (ch === '"') return '\\"';
    if (ch === '\n') return '\\n';
    if (ch === '\r') return '\\r';
    if (ch === '\t') return '\\t';
    return '\\' + String(ch.charCodeAt(0)).padStart(3, '0');
  });
  return '"' + body + '"';
}

function defaults(opts) {
  return {
    baseUrl: pick(opts, 'baseUrl', DEFAULT_BASE_URL),
    scenePath: pick(opts, 'scenePath', DEFAULT_SCENE),
    format: pick(opts, 'format', DEFAULT_FORMAT),
    quality: pick(opts, 'quality', DEFAULT_QUALITY),
    out: pick(opts, 'out', DEFAULT_OUT)
  };
}

function client(opts) {
  const o = defaults(opts);
  return String.raw`-- AnimForge render client for Lua 5.3+.
-- Lua has no standard-library HTTP client, so this script shells out to the curl
-- binary through io.popen. curl must be on PATH; nothing else is required.
-- Usage: lua render.lua [scene] [quality] [format] [out]
-- Set ANIMFORGE_URL to override the default base URL.
local BASE_URL = ${luaString(o.baseUrl)}
local function json_escape(value)
  return (value:gsub('[\0-\31\\"]', function(ch)
    if ch == '"' or ch == "\\" then return "\\" .. ch end
    return string.format("\\u%04x", ch:byte())
  end))
end

local function shell_quote(value)
  return "'" .. value:gsub("'", "'\\''") .. "'"
end

local function curl(url, body)
  local cmd = "curl -sS -m 900 -w " .. shell_quote("\\n%{http_code}") .. " " .. shell_quote(url)
  if body then
    cmd = cmd .. " -H " .. shell_quote("Content-Type: application/json") .. " --data-binary " .. shell_quote(body)
  end
  local pipe = assert(io.popen(cmd, "r"))
  local output = pipe:read("a")
  pipe:close()
  local payload, status = output:match("^(.-)\n(%d%d%d)$")
  if not status or status == "000" then return nil, "curl could not complete the request" end
  if status ~= "200" then
    return nil, "HTTP " .. status .. ": " .. (payload:match('"error"%s*:%s*"(.-)"') or payload)
  end
  return payload
end

local base = ((os.getenv("ANIMFORGE_URL") or BASE_URL):gsub("/+$", ""))
local scene = arg[1] or ${luaString(o.scenePath)}
local quality = arg[2] or ${luaString(o.quality)}
local format = arg[3] or ${luaString(o.format)}
local out = arg[4] or ${luaString(o.out)}

local health, reason = curl(base .. "/health")
if not health then
  print("animforge: cannot reach " .. base .. ": " .. reason)
  os.exit(1)
end

local body = string.format(
  '{"scene_path":"%s","quality":"%s","format":"%s","out":"%s"}',
  json_escape(scene), json_escape(quality), json_escape(format), json_escape(out))
local response, failure = curl(base .. "/render", body)
if not response then
  print("animforge: render failed: " .. failure)
  os.exit(1)
end
local path = response:match('"path"%s*:%s*"([^"]*)"')
local bytes = response:match('"bytes"%s*:%s*(%d+)')
if not path then
  print("animforge: unexpected response: " .. response)
  os.exit(1)
end
print(string.format("wrote %s (%s bytes)", path, bytes or "?"))`;
}

function snippet(opts) {
  const o = defaults(opts);
  return String.raw`local base = ((os.getenv("ANIMFORGE_URL") or ${luaString(o.baseUrl)}):gsub("/+$", ""))
local function q(v) return '"' .. v:gsub('[\\"]', '\\%0') .. '"' end
local function sh(v) return "'" .. v:gsub("'", "'\\''") .. "'" end
local body = string.format('{"scene_path":%s,"quality":%s,"format":%s,"out":%s}',
  q(${luaString(o.scenePath)}), q(${luaString(o.quality)}), q(${luaString(o.format)}), q(${luaString(o.out)}))
local cmd = "curl -sS " .. sh(base .. "/render") .. " -H " .. sh("Content-Type: application/json") .. " --data-binary " .. sh(body)
local pipe = assert(io.popen(cmd, "r"))
local response = pipe:read("a")
pipe:close()
local path = response:match('"path"%s*:%s*"([^"]*)"')
if not path then error("render failed: " .. response) end
print("wrote " .. path)`;
}

export default {
  id: 'lua',
  label: 'Lua',
  ext: 'lua',
  family: 'scripting',
  client,
  snippet
};
