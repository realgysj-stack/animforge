"""Polyglot plugin: model -> best language routing plus runnable client snippets.

Two ideas, both explicit rather than magic:

1. Routing. A curated table (languages.json) maps an AI model family to the
   language its output is strongest in. Let every agent write its own best
   language instead of forcing one language on a whole swarm.

2. Interoperability. Because every client speaks the same REST contract, it
   does not matter that one agent writes C# and another writes Python. The
   snippet tools emit complete, runnable clients in each language that POST to
   /render.

This table is a heuristic default, not a benchmark. Edit languages.json.
"""
from __future__ import annotations

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(HERE, "languages.json")
DEFAULT_BASE_URL = "http://127.0.0.1:8770"

DEMO_SCENE = {
    "name": "polyglot_demo", "width": 640, "height": 360, "fps": 24, "duration": 1.5,
    "background": "#0d1117",
    "layers": [{
        "type": "rect", "x": 320, "y": 180, "w": 200, "h": 200, "radius": 24,
        "color": "#3ddc97",
        "tracks": {"x": [{"t": 0, "value": 120, "easing": "ease_out"},
                         {"t": 1.5, "value": 520}]},
    }],
}


def _config():
    with open(CONFIG_PATH, "r", encoding="utf-8") as fh:
        return json.load(fh)


def _route(model):
    cfg = _config()
    needle = (model or "").lower()
    for route in cfg["routes"]:
        for token in route["match"]:
            if token in needle:
                lang = route["language"]
                return {
                    "model": model, "language": lang,
                    "display": cfg["languages"].get(lang, {}).get("display", lang),
                    "confidence": route.get("confidence", "medium"),
                    "rationale": route.get("rationale", ""),
                    "has_snippet": bool(cfg["languages"].get(lang, {}).get("snippet")),
                }
    default = cfg["default_language"]
    return {"model": model, "language": default,
            "display": cfg["languages"].get(default, {}).get("display", default),
            "confidence": "low", "rationale": "no specific rule matched; using the default",
            "has_snippet": bool(cfg["languages"].get(default, {}).get("snippet"))}


def _scene_text(args):
    path = args.get("scene_path")
    if path:
        with open(path, "r", encoding="utf-8") as fh:
            return json.dumps(json.load(fh), separators=(",", ":"))
    if isinstance(args.get("scene"), dict):
        return json.dumps(args["scene"], separators=(",", ":"))
    return json.dumps(DEMO_SCENE, separators=(",", ":"))


def _cls(text):
    """Literal usable inside C-like double quoted strings (via JSON escaping)."""
    return json.dumps(text)


def _py(text):
    return json.dumps(text)


def _php(text):
    return "<<<'ANIMFORGE_JSON'\n%s\nANIMFORGE_JSON" % text


def _lua(text):
    return "[[%s]]" % text


def _bash(text):
    return "<<'ANIMFORGE_JSON'\n%s\nANIMFORGE_JSON" % text


SNIPPETS = {
"python": '''"""AnimForge client - Python, standard library only."""
import json
import urllib.request

BASE_URL = "__BASE_URL__"
SCENE = json.loads(__SCENE__)


def render(scene=SCENE, quality="__QUALITY__", fmt="__FORMAT__", out="__OUT__"):
    payload = json.dumps({"scene": scene, "quality": quality,
                          "format": fmt, "out": out}).encode("utf-8")
    req = urllib.request.Request(BASE_URL + "/render", data=payload,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=1800) as resp:
        return json.load(resp)


if __name__ == "__main__":
    print(json.dumps(render(), indent=2))
''',

"typescript": '''// AnimForge client - TypeScript, Node 18+ (global fetch).
const BASE_URL: string = "__BASE_URL__";
const SCENE = JSON.parse(__SCENE__);

async function render(
  scene: unknown = SCENE,
  quality = "__QUALITY__",
  format = "__FORMAT__",
  out = "__OUT__",
): Promise<Record<string, unknown>> {
  const res = await fetch(`${BASE_URL}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scene, quality, format, out }),
  });
  if (!res.ok) throw new Error(`render failed ${res.status}: ${await res.text()}`);
  return res.json();
}

render().then((r) => console.log(JSON.stringify(r, null, 2)));
''',

"javascript": '''// AnimForge client - JavaScript, Node 18+ (global fetch).
const BASE_URL = "__BASE_URL__";
const SCENE = JSON.parse(__SCENE__);

async function render(scene = SCENE, quality = "__QUALITY__", format = "__FORMAT__", out = "__OUT__") {
  const res = await fetch(`${BASE_URL}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scene, quality, format, out }),
  });
  if (!res.ok) throw new Error(`render failed ${res.status}: ${await res.text()}`);
  return res.json();
}

render().then((r) => console.log(JSON.stringify(r, null, 2)));
''',

"csharp": '''// AnimForge client - C#, .NET 6+
using System;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;

class AnimForgeClient
{
    const string BaseUrl = "__BASE_URL__";
    const string SceneJson = __SCENE__;

    static async Task Main()
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(30) };
        var body = new StringBuilder();
        body.Append("{\\"scene\\":").Append(SceneJson)
            .Append(",\\"quality\\":\\"__QUALITY__\\",\\"format\\":\\"__FORMAT__\\"")
            .Append(",\\"out\\":\\"__OUT__\\"}");
        var content = new StringContent(body.ToString(), Encoding.UTF8, "application/json");
        var res = await http.PostAsync(BaseUrl + "/render", content);
        res.EnsureSuccessStatusCode();
        Console.WriteLine(await res.Content.ReadAsStringAsync());
    }
}
''',

"java": '''// AnimForge client - Java 11+
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

public class AnimForgeClient {
    static final String BASE_URL = "__BASE_URL__";
    static final String SCENE = __SCENE__;

    public static void main(String[] args) throws Exception {
        String body = "{\\"scene\\":" + SCENE + ",\\"quality\\":\\"__QUALITY__\\","
                + "\\"format\\":\\"__FORMAT__\\",\\"out\\":\\"__OUT__\\"}";
        HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create(BASE_URL + "/render"))
                .timeout(Duration.ofMinutes(30))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        HttpResponse<String> res = HttpClient.newHttpClient()
                .send(req, HttpResponse.BodyHandlers.ofString());
        System.out.println(res.statusCode() + " " + res.body());
    }
}
''',

"go": '''// AnimForge client - Go, standard library.
package main

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"time"
)

const baseURL = "__BASE_URL__"
const sceneJSON = __SCENE__

func main() {
	body := fmt.Sprintf(`{"scene":%s,"quality":"__QUALITY__","format":"__FORMAT__","out":"__OUT__"}`, sceneJSON)
	client := &http.Client{Timeout: 30 * time.Minute}
	res, err := client.Post(baseURL+"/render", "application/json", bytes.NewBufferString(body))
	if err != nil {
		panic(err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	fmt.Println(res.Status, string(out))
}
''',

"rust": '''// AnimForge client - Rust, uses reqwest (blocking feature).
use std::time::Duration;

const BASE_URL: &str = "__BASE_URL__";
const SCENE: &str = __SCENE__;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let body = format!(
        r#"{{"scene":{},"quality":"__QUALITY__","format":"__FORMAT__","out":"__OUT__"}}"#,
        SCENE
    );
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(1800))
        .build()?;
    let res = client
        .post(format!("{}/render", BASE_URL))
        .header("Content-Type", "application/json")
        .body(body)
        .send()?;
    println!("{} {}", res.status(), res.text()?);
    Ok(())
}
''',

"cpp": '''// AnimForge client - C++ with libcurl and nlohmann/json not required.
#include <curl/curl.h>
#include <iostream>
#include <string>

static const char* BASE_URL = "__BASE_URL__";
static const char* SCENE = __SCENE__;

static size_t write_cb(void* data, size_t size, size_t nmemb, void* userp) {
    ((std::string*)userp)->append((char*)data, size * nmemb);
    return size * nmemb;
}

int main() {
    std::string payload = std::string("{\\"scene\\":") + SCENE +
        ",\\"quality\\":\\"__QUALITY__\\",\\"format\\":\\"__FORMAT__\\",\\"out\\":\\"__OUT__\\"}";
    curl_global_init(CURL_GLOBAL_DEFAULT);
    CURL* curl = curl_easy_init();
    std::string response;
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/json");
    curl_easy_setopt(curl, CURLOPT_URL, (std::string(BASE_URL) + "/render").c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, payload.c_str());
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response);
    curl_easy_perform(curl);
    std::cout << response << std::endl;
    curl_easy_cleanup(curl);
    curl_global_cleanup();
    return 0;
}
''',

"ruby": '''# AnimForge client - Ruby, standard library.
require "json"
require "net/http"

BASE_URL = "__BASE_URL__"
SCENE = JSON.parse(__SCENE__)

uri = URI("#{BASE_URL}/render")
req = Net::HTTP::Post.new(uri, "Content-Type" => "application/json")
req.body = { scene: SCENE, quality: "__QUALITY__", format: "__FORMAT__", out: "__OUT__" }.to_json

res = Net::HTTP.start(uri.hostname, uri.port, read_timeout: 1800) { |http| http.request(req) }
puts res.code, res.body
''',

"php": '''<?php
// AnimForge client - PHP with the curl extension.
$baseUrl = "__BASE_URL__";
$scene = __SCENE__;

$payload = json_encode([
    "scene" => json_decode($scene, true),
    "quality" => "__QUALITY__",
    "format" => "__FORMAT__",
    "out" => "__OUT__",
]);
$ch = curl_init($baseUrl . "/render");
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => $payload,
    CURLOPT_HTTPHEADER => ["Content-Type: application/json"],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 1800,
]);
$response = curl_exec($ch);
if ($response === false) { throw new RuntimeException(curl_error($ch)); }
echo $response, PHP_EOL;
curl_close($ch);
''',

"kotlin": '''// AnimForge client - Kotlin on JDK 11+
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

const val BASE_URL = "__BASE_URL__"
const val SCENE = __SCENE__

fun main() {
    val body = """{"scene":$SCENE,"quality":"__QUALITY__","format":"__FORMAT__","out":"__OUT__"}"""
    val request = HttpRequest.newBuilder()
        .uri(URI.create("$BASE_URL/render"))
        .timeout(Duration.ofMinutes(30))
        .header("Content-Type", "application/json")
        .POST(HttpRequest.BodyPublishers.ofString(body))
        .build()
    val response = HttpClient.newHttpClient()
        .send(request, HttpResponse.BodyHandlers.ofString())
    println("${response.statusCode()} ${response.body()}")
}
''',

"swift": '''// AnimForge client - Swift with Foundation.
import Foundation

let baseUrl = URL(string: "__BASE_URL__/render")!
let sceneJson = __SCENE__

var request = URLRequest(url: baseUrl)
request.httpMethod = "POST"
request.setValue("application/json", forHTTPHeaderField: "Content-Type")
request.timeoutInterval = 1800
request.httpBody = """
{"scene":\\(sceneJson),"quality":"__QUALITY__","format":"__FORMAT__","out":"__OUT__"}
""".data(using: .utf8)

let sem = DispatchSemaphore(value: 0)
URLSession.shared.dataTask(with: request) { data, response, error in
    if let error = error { print("error: \\(error)"); sem.signal(); return }
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    print(status, String(data: data ?? Data(), encoding: .utf8) ?? "")
    sem.signal()
}.resume()
sem.wait()
''',

"dart": '''// AnimForge client - Dart with package:http.
import 'dart:convert';
import 'package:http/http.dart' as http;

const baseUrl = "__BASE_URL__";
const sceneJson = __SCENE__;

Future<void> main() async {
  final res = await http.post(
    Uri.parse('$baseUrl/render'),
    headers: {'Content-Type': 'application/json'},
    body: jsonEncode({
      'scene': jsonDecode(sceneJson),
      'quality': '__QUALITY__',
      'format': '__FORMAT__',
      'out': '__OUT__',
    }),
  );
  print('${res.statusCode} ${res.body}');
}
''',

"bash": '''#!/usr/bin/env bash
# AnimForge client - bash + curl.
set -euo pipefail

BASE_URL="__BASE_URL__"
read -r -d '' SCENE __SCENE__ || true

PAYLOAD=$(printf '{"scene":%s,"quality":"__QUALITY__","format":"__FORMAT__","out":"__OUT__"}' "$SCENE")

curl -sS -X POST "$BASE_URL/render" \\
  -H 'Content-Type: application/json' \\
  --data-binary "$PAYLOAD"
echo
''',

"lua": '''-- AnimForge client - Lua, shells out to curl.
local BASE_URL = "__BASE_URL__"
local SCENE = __SCENE__

local body = string.format(
  '{"scene":%s,"quality":"__QUALITY__","format":"__FORMAT__","out":"__OUT__"}', SCENE)
local payload = os.tmpname()
local fh = assert(io.open(payload, "w"))
fh:write(body)
fh:close()

local cmd = string.format("curl -sS -X POST '%s/render' -H 'Content-Type: application/json' --data-binary @%s",
  BASE_URL, payload)
local pipe = assert(io.popen(cmd, "r"))
print(pipe:read("a"))
pipe:close()
os.remove(payload)
''',

"r": '''# AnimForge client - R with httr.
library(httr)

base_url <- "__BASE_URL__"
scene_json <- __SCENE__

res <- POST(
  paste0(base_url, "/render"),
  body = list(
    scene = jsonlite::fromJSON(scene_json, simplifyVector = FALSE),
    quality = "__QUALITY__",
    format = "__FORMAT__",
    out = "__OUT__"
  ),
  encode = "json",
  timeout(1800)
)
cat(status_code(res), content(res, "text"), sep = "\\n")
''',
}

# literal builder per language
LITERAL = {
    "python": _py, "typescript": _cls, "javascript": _cls, "csharp": _cls,
    "java": _cls, "go": _cls, "rust": _cls, "cpp": _cls, "ruby": _cls,
    "php": _php, "kotlin": _cls, "swift": _cls, "dart": _cls,
    "bash": _bash, "lua": _lua, "r": _cls,
}


def _snippet(args):
    cfg = _config()
    lang = (args.get("language") or "python").lower()
    if lang not in cfg["languages"]:
        raise ValueError("unknown language %r (available: %s)"
                         % (lang, ", ".join(sorted(cfg["languages"]))))
    info = cfg["languages"][lang]
    if not info.get("snippet"):
        raise ValueError(
            "%s has no runnable template yet; call it against POST %s/render "
            "with {scene, quality, format, out}. Runnable templates: %s"
            % (info["display"], args.get("base_url", DEFAULT_BASE_URL),
               ", ".join(sorted(k for k, v in cfg["languages"].items() if v.get("snippet")))))
    text = _scene_text(args)
    liter = LITERAL[lang](text)
    code = (SNIPPETS[lang]
            .replace("__BASE_URL__", args.get("base_url") or DEFAULT_BASE_URL)
            .replace("__SCENE__", liter)
            .replace("__QUALITY__", str(args.get("quality") or "high"))
            .replace("__FORMAT__", str(args.get("format") or "mp4"))
            .replace("__OUT__", str(args.get("out") or "renders/client_render.mp4")))
    return {"language": lang, "display": info["display"], "filename": "render_client." + info["ext"],
            "requires": info.get("note", ""), "code": code}


def _languages(_args):
    cfg = _config()
    return {"note": cfg["note"], "default_language": cfg["default_language"],
            "languages": [{"code": k, "display": v["display"], "ext": v["ext"],
                           "runnable_snippet": bool(v.get("snippet")),
                           "requires": v.get("note", "")}
                          for k, v in sorted(cfg["languages"].items())],
            "routes": [{"models": r["match"], "language": r["language"],
                        "confidence": r.get("confidence")} for r in cfg["routes"]]}


def register(api):
    api.add_tool(
        "polyglot_route",
        "Map an AI model or agent name to the programming language it writes best, with rationale.",
        {"type": "object", "properties": {"model": {"type": "string"}},
         "required": ["model"]},
        lambda args: _route(args.get("model", "")))
    api.add_tool(
        "polyglot_snippet",
        "Generate a complete runnable client for one language that renders a scene over REST.",
        {"type": "object", "properties": {
            "language": {"type": "string"}, "base_url": {"type": "string"},
            "scene": {"type": "object"}, "scene_path": {"type": "string"},
            "quality": {"type": "string"}, "format": {"type": "string"},
            "out": {"type": "string"}}},
        _snippet)
    api.add_tool(
        "polyglot_languages",
        "List every supported language, which ones have runnable clients, and the model routing table.",
        {"type": "object", "properties": {}}, _languages)
