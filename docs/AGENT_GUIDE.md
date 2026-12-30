# Agent Guide: Driving AnimForge

Operational guide for AI and browser agents that drive AnimForge. It covers the four
front doors (REST, MCP, CLI, registry tools), which one to use for a given job, the
exact JSON contracts, a studio workflow for browser agents, determinism and
idempotency rules, safety limits, one verified end-to-end example, and the failure
messages the server actually returns.

Everything here was checked against the implementation in `src/animforge/` and, where
noted in [Verification](#verification), against a running server. `docs/WEB_CONTRACT.md`
remains the authority for the web studio; this guide is the authority for agent behaviour.

## 1. What you are driving

AnimForge is a headless renderer for programmatic motion graphics. A scene is one JSON
object: a canvas plus 2D shape layers with optional keyframe animation. Output is a
video file, a GIF/APNG, or a PNG sequence.

There are four layer types and no others: `rect`, `ellipse`, `polygon`, `line`. There is
no text layer, no gradient, no image or video texture. If a task needs lettering, it is
built from polygons or declared impossible; do not attempt to invent a text layer.

The pipeline is: scene JSON (or block graph) in, validated scene in the renderer, frames
rasterised, encoder writes the file. Every door reaches that same pipeline, so capability
is identical across them. The differences are ergonomics, not power.

## 2. Capability surface

### 2.1 REST endpoints

Started with `animforge serve` or `animforge web`; default bind `127.0.0.1:8770`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | liveness, version, backend probe |
| GET | `/presets` | quality presets |
| GET | `/encoders` | export formats and availability |
| GET | `/backends` | cpu/gpu availability with reasons |
| GET | `/tools` | registry tool catalogue with JSON schemas |
| GET | `/schema` | scene field reference |
| GET | `/blocks` | block graph node catalogue |
| GET | `/delivery` | delivery targets |
| POST | `/render` | render a scene to a file |
| POST | `/compile` | compile a block graph to a scene |
| POST | `/estimate` | estimate frames, size and time |
| POST | `/optimize_export` | recommend export settings for a target |
| POST | `/tools/<name>` | call any registry tool by name |
| GET | `/`, `/app/*` | the web studio (HTML/CSS/JS, not JSON) |

All JSON responses are `application/json` with `Access-Control-Allow-Origin: *`. Errors
are `{"error": "..."}` with a 4xx or 5xx status. `OPTIONS` returns 204 for CORS
preflight. Request bodies are capped at 8 MiB (`MAX_BODY`), which matters because inline
scenes count against it.

There is no async job API. `POST /render` blocks until the file is written. The queue
you see in the studio is client-side only.

### 2.2 Registry tools

Every capability is also a named tool. These are the builtin names, exactly as
registered in `src/animforge/tools.py`:

| Tool | Mirrors |
|---|---|
| `render_animation` | `POST /render` |
| `validate_scene` | scene validation only; no REST equivalent |
| `compile_scene_graph` | `POST /compile` |
| `estimate_render` | `POST /estimate` |
| `optimize_export` | `POST /optimize_export` |
| `list_delivery_targets` | `GET /delivery` |
| `list_quality_presets` | `GET /presets` |
| `list_encoders` | `GET /encoders` |
| `list_backends` | `GET /backends` |
| `describe_scene_schema` | `GET /schema` |

Plugins add more at runtime; the bundled `polyglot` plugin contributes
`polyglot_route`, `polyglot_snippet` and `polyglot_languages`. Never assume a plugin tool
exists: read `GET /tools` or run `animforge tools` first. `GET /tools` returns each
entry as `{name, description, inputSchema, source}`.

Tools mirror endpoints in capability, not always byte for byte. `list_quality_presets`
names the motion-blur sample count `motion_blur` where `GET /presets` calls it `mb`. Read
the tool's `inputSchema` from `GET /tools` instead of assuming a payload is identical to
its REST counterpart.

Call a tool over HTTP with the arguments as the request body:

```bash
curl -sS -X POST http://127.0.0.1:8770/tools/validate_scene \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"examples/scenes/title_card.json"}'
```

### 2.3 MCP

`animforge mcp` speaks JSON-RPC 2.0 over stdio, newline delimited. Supported methods:
`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`,
`resources/list`, `prompts/list`. Tool results arrive as
`{"content": [{"type": "text", "text": "<pretty JSON>"}], "isError": true?}`.

`tools/call` with an unknown tool returns JSON-RPC error `-32602`; an exception inside a
tool returns a normal result with `isError: true` and text prefixed `error: `. Unknown
methods return `-32601`. `animforge mcp-info` prints a ready client config block.

### 2.4 CLI

```
animforge render <scene> [-o OUT] [-q QUALITY] [-b BACKEND] [-f FORMAT]
                        [--fps N] [--crf N] [--scale N] [--mb N]
                        [-j JOBS] [--json] [--quiet]
animforge validate <scene>
animforge presets | encoders | backends | schema | tools | plugins
animforge tool <name> [--args '<json>']
animforge serve [--host H] [--port P]
animforge web   [--host H] [--port P] [--no-browser]
animforge mcp | mcp-info
animforge --version
```

`--json` prints the same result object the REST endpoint returns, which is the only
output a script should parse. `--encoder` is an alias for `--format` in the CLI, not a
separate capability.

### 2.5 Studio

`animforge web` serves the studio at `/` and opens a browser. It is the same server as
`animforge serve`, so the REST API is live underneath the UI. See section 5.

## 3. Choosing a door

| Situation | Use | Why |
|---|---|---|
| Agent already has AnimForge MCP tools wired in | MCP `tools/call` | No client code, no HTTP plumbing, schemas come from `tools/list` |
| Work must run from a script, program or repo | REST, or `animforge tool` | Stable JSON boundary; runs anywhere with no MCP host |
| Quick one-off render on a shell host | `animforge render` | Shortest path; `--json` for a parseable result |
| Building or repairing a scene from a block graph | `POST /compile` then `POST /render` | Compile returns structured per-node errors before any frame is drawn |
| Scene authored as JSON, no graph | `validate_scene` then `POST /render` | Validation catches schema faults cheaply |
| Choosing settings for a destination | `POST /optimize_export` | Returns a recommendation plus alternatives and a cost estimate |
| Need to know what is possible on this host | `GET /encoders`, `GET /backends` | Availability is probed, never assumed |
| Must verify a scene without rendering | `validate_scene` tool or `animforge validate` | Exit code and structured verdict, no frame cost |
| Driving the visual UI | Browser against the studio | Only path that exercises the composer and timeline |
| Several agents on one job | REST with distinct `out` paths | Only the HTTP boundary is safe to share across languages |

Prefer the highest door that already exists in your environment. Do not generate an HTTP
client when MCP tools are present, and do not shell out to the CLI when a tool call is
available. All doors call the same registry, so no capability is lost by choosing one.

## 4. JSON contracts

### 4.1 `POST /render`

Request:

```json
{
  "scene": { "...": "inline scene object" },
  "scene_path": "examples/scenes/title_card.json",
  "quality": "standard",
  "backend": "auto",
  "format": "mp4",
  "out": "out/title.mp4",
  "fps": 30,
  "crf": 23,
  "scale": 1.0,
  "mb": 2,
  "jobs": 1
}
```

Supply `scene` or `scene_path`, never neither. Everything else is optional:
`quality` defaults to `standard`, `backend` to `auto`, `format` to `mp4`, `out` to a
generated path under `renders/`, `jobs` to 1. `crf`, `fps`, `scale` and `mb` override
preset or scene values when present. `backend` is `auto`, `cpu` or `gpu`. `format` is
one of `apng`, `gif`, `mov`, `mp4`, `png`, `webm`.

Response, verified against a live render:

```json
{
  "path": "/tmp/out/card.webm",
  "frames": 90,
  "bytes": 4157,
  "scene": "card",
  "quality": "preview",
  "scale": 0.75,
  "motion_blur": 1,
  "backend": "cpu",
  "width": 960,
  "height": 540,
  "fps": 30.0,
  "elapsed_seconds": 1.234
}
```

Notes that affect verification:

1. `width` and `height` are the rendered raster size after the preset scale, not the
   scene size. `ultra` doubles them.
2. `bytes` is the size on disk for a file format. For `format: "png"` the path is a
   directory of `frame_%05d.png` files and the response also carries `first_frame` and
   `last_frame`; `bytes` is the sum of all frames.
3. `backend` is the backend that actually ran. A `gpu` request never silently falls back,
   so a `cpu` value in the response means you asked for or defaulted to CPU.
4. `elapsed_seconds` varies between identical runs. Never use it in an equality check.

### 4.2 `POST /compile`

Request:

```json
{"graph": {"version": 1, "scene": {}, "nodes": [], "edges": []}}
```

Graph shape: `version` is 1; `scene` holds canvas metadata (`name`, `width`, `height`,
`fps`, `duration`, `background`); `nodes` are `{id, type, x, y, params}`; `edges` are
`{id, from, fromPort, to, toPort}`. Node `x`/`y` are canvas positions for the editor and
are never compiled. Node types are exactly `scene.output`, `shape.rect`, `shape.ellipse`,
`shape.polygon`, `shape.line`, `anim.track`, `anim.keyframe`. Every `shape.*` takes input
port `keyframes` (multiple) and emits `out`; `anim.track` takes `keyframes` and emits
`out`; `anim.keyframe` emits `out`; `scene.output` takes `layers` (multiple) and emits
nothing.

Response:

```json
{
  "ok": true,
  "scene": {"name": "card", "width": 1280, "height": 720, "fps": 30,
            "duration": 3, "background": "#0b0f14", "layers": [ "...": "..." ]},
  "errors": [],
  "warnings": []
}
```

On failure, `ok` is `false`, `scene` is `null`, and `errors` holds
`{"node": "<node id or null>", "message": "<reason>"}` objects. Warnings are plain
strings, not objects.

Critical: a compile failure is a successful HTTP request. The server returns status 200
with `ok: false`. Branch on the `ok` field, never on the status code.

### 4.3 `POST /estimate`

Request, same scene resolution as `/render`, with estimation-only overrides:

```json
{"scene_path": "examples/scenes/title_card.json",
 "quality": "standard", "scale": 1.0, "mb": 2, "fps": 30, "format": "mp4"}
```

Response:

```json
{"frames": 90, "width": 1280, "height": 720, "pixels": 921600,
 "work_units": 174.1824, "estimated_seconds": 3.483648,
 "estimated_bytes": 2073600}
```

These numbers are heuristics, documented as such in `src/animforge/optimize.py`. They are
excellent for comparing plans and poor as predictions of wall clock or file size: a flat
3-second card estimated at 933120 bytes actually encoded to 4157 bytes on a test host.
Use estimates to choose between options, then measure the real render.

### 4.4 `POST /optimize_export`

Request:

```json
{"scene_path": "examples/scenes/title_card.json", "target": "web",
 "max_mb": 2, "max_seconds": 20, "max_width": 1280}
```

`target` defaults to `web`; the constraint fields are optional. Response:

```json
{
  "target": "web",
  "recommended": {"quality": "preview", "format": "webm", "scale": 0.75,
                  "fps": 30.0, "crf": 32, "mb": 0.93},
  "alternatives": [{"quality": "preview", "format": "webm", "scale": 0.75,
                    "fps": 30.0, "crf": 36, "mb": 0.59,
                    "label": "Smaller and faster", "note": "..."}],
  "estimate": {"frames": 90, "width": 960, "height": 540, "pixels": 518400,
               "work_units": 65.3184, "estimated_seconds": 1.306368,
               "estimated_bytes": 933120},
  "notes": ["Web player: Balanced VP9 for inline playback on a marketing site."]
}
```

The `mb` inside `recommended` and `alternatives` is a predicted file size in decimal
megabytes. It is unrelated to the `mb` render parameter, which is motion-blur samples.
`alternatives` entries add `label` and `note`; `recommended` has exactly the six keys
shown. Pass the six recommended fields straight into `POST /render`, remembering that
`fps` there overrides the scene's frame rate.

### 4.5 `GET /blocks`

```json
{"version": 1, "nodes": [{"type": "shape.rect", "label": "Rectangle",
  "category": "shape", "stage": 1, "description": "...",
  "params": {"x": {"type": "number", "default": 640, "label": "X"},
             "color": {"type": "color", "default": "#ffffff"},
             "points": {"type": "points"}},
  "inputs": [{"id": "keyframes", "label": "Keyframes", "multiple": true}],
  "outputs": [{"id": "out", "label": "Layer"}]}]}
```

Param types: `number`, `int`, `string`, `text`, `color`, `enum` (with `options`),
`points`, `bool`. Optional param keys: `min`, `max`, `step`, `options`, `label`, `help`.
Port ids are the values an edge's `fromPort`/`toPort` must use. This endpoint is the
authority for what a node type accepts; read it before synthesising a graph rather than
guessing parameter names.

### 4.6 `GET /delivery`

```json
{"targets": [{"id": "web", "label": "Web player", "description": "...",
  "format": "webm", "quality": "preview", "max_width": 1280,
  "max_fps": 30, "crf": 32, "notes": ["..."]}]}
```

Target ids are exactly `archive`, `broadcast`, `email`, `mobile`, `social`, `web`.
`crf` may be `null` for targets whose format has no CRF. These values are starting
points for `optimize_export`, not guarantees.

### 4.7 `GET /schema`

```json
{"schema": {"name": "string (optional)",
            "width": "int, 8..8192 (default 1920)",
            "layers": ["..."],
            "easings": ["back_out", "bounce_out", "..."]}}
```

This is a human-readable field reference, not JSON Schema. Do not feed it to a JSON
Schema validator; it is documentation as data. For machine enforcement, call
`validate_scene` or compile a graph.

## 5. Studio workflow for browser agents

The studio is a hash-routed single page. Navigate with `http://127.0.0.1:8770/#/compose`,
`#/code`, `#/render`; an unknown route falls back to `compose`. Changing the hash is the
supported way to switch stages, and the stage nav buttons click through to the same
place.

Element ids that exist, and what they are for:

| Id / selector | Where | Meaning |
|---|---|---|
| `#server-status` | header, always present | server reachability; classes `server-status--online` / `--offline` |
| `#stage-nav` | header | container for three `button.stage-nav__btn` with `data-route` |
| `button.stage-nav__btn[data-route="compose"]` | header | navigate to compose |
| `button.stage-nav__btn[data-route="code"]` | header | navigate to code |
| `button.stage-nav__btn[data-route="render"]` | header | navigate to render |
| `#stage-compose`, `#stage-code`, `#stage-render` | main | stage sections; all but the active one carry `hidden` |
| `#af-compose-run` | compose toolbar | compile the current graph |
| `#af-compose-import` | compose toolbar | import a scene/graph file |
| `#af-compose-export` | compose toolbar | export the graph as JSON |
| `#af-compose-example` | compose toolbar | load the built-in example |
| `#af-compose-undo`, `#af-compose-redo` | compose toolbar | history |
| `#af-compose-file` | compose toolbar | hidden file input behind import |
| `#af-render-start` | render toolbar | start a render |
| `#af-render-cancel` | render toolbar | cancel the running render |
| `#af-render-actions` | render toolbar | action group container |
| `#af-code-filter` | code stage | language filter input |
| `#toast-root`, `#modal-root` | page | transient notifications and dialogs |

Procedure for a browser agent:

1. Load `/`, then read `#server-status`. If it carries `server-status--offline`, the
   API is unreachable and no control will work; report that instead of clicking.
2. Navigate by hash. Wait for the target `#stage-<name>` to lose its `hidden`
   attribute before looking for controls inside it. Stage modules mount asynchronously,
   so ids inside a stage do not exist until the mount completes.
3. For authoring, prefer `#af-compose-example` or `#af-compose-import` to get a valid
   graph on the canvas, then `#af-compose-run` to compile. Compile errors surface in
   the UI; do not proceed to render on a failed compile.
4. For rendering, navigate to `#/render`, choose settings in the settings panel, then
   `#af-render-start`. Watch `#toast-root` for the outcome; on failure the toast carries
   the server's message.
5. Sanity-check the result through the API rather than by reading the page. The UI is a
   convenience layer over the same endpoints, and the API response is unambiguous.

If the DOM does not match the table above, the studio build is out of date with
`docs/WEB_CONTRACT.md`. Prefer the REST API and report the mismatch; do not hunt for
controls by trial and error.

## 6. Determinism and idempotency

### 6.1 What is deterministic

Rendering is deterministic given the scene, the quality preset and the frame rate. There
is no random sampling, no noise, no time-dependent input: anti-aliasing comes from
analytic edge coverage and motion blur from fixed subframe sampling. The same scene at
the same quality and fps produces the same frames.

The inputs that change output are: every scene field, `quality`, `scale`, `mb`, `fps`,
`crf`, `format`, and the backend.

Practical rules:

1. Pin `backend` to `cpu` when you need to compare two renders bit for bit. CPU and GPU
   execute the same algorithm but can differ in low floating-point bits, which is enough
   to change a pixel at a soft edge.
2. Pin `crf` when comparing file sizes across runs; otherwise it follows the preset.
3. For pixel-level verification, render `format: "png"` and hash the frames. Container
   bytes depend on the ffmpeg build, so an mp4 hash is only meaningful on a fixed host.
4. Never compare whole render responses. `elapsed_seconds` always differs.
5. A quality preset bundles scale, anti-aliasing and motion-blur samples. Overriding
   `scale` or `mb` leaves the rest of the preset intact, which is the intended escape
   hatch when a preset's numbers are wrong but its intent is right.

### 6.2 Idempotency

`POST /compile`, `POST /estimate` and `POST /optimize_export` are pure: same input,
same output, no side effects beyond reading a `scene_path`. Retry them freely and cache
by a canonical serialisation of the request.

`POST /render` is not idempotent in the HTTP sense. It writes a file every call. Two
identical calls to the same `out` path produce equivalent content and the second
overwrites the first, which is effectively idempotent for content but is a real
side-effect for concurrency:

1. Give every render a distinct `out` path. Two renders racing on one path can interleave.
2. There is no job id, no deduplication and no partial-output marker. A failed render can
   leave a partial file behind, so trust the response object, not the filesystem.
3. Verify success by checking that `bytes` in the response equals
   `os.path.getsize(path)`. That catches truncation and a stale file at the same path.
4. Retrying a failed render is safe as long as the scene itself is fixed. Retrying an
   unchanged failing request just burns the same frame budget; fix the cause first.

## 7. Safety rules

1. Validate before you render. Either compile the graph and require `ok: true`, or call
   `validate_scene`. A validation failure costs milliseconds; discovering it after a
   render costs the whole frame budget.
2. Cap duration and resolution yourself. The server enforces `width`/`height` 8..8192,
   `fps` 1..240 and `duration` in `(0, 3600]`, which is far above what an agent should
   start with. Default to at most 1920x1080, 30 fps and 30 seconds unless the task
   explicitly requires more, and estimate before exceeding that.
3. Check encoder availability before choosing a format. `GET /encoders` reports each
   format with `available` and a `detail` reason. `mp4`, `webm` and `mov` need ffmpeg;
   `gif`, `apng` and `png` need Pillow. Choosing an unavailable format fails at export,
   after rendering.
4. Check backend availability before forcing GPU. `GET /backends` says whether `gpu` is
   usable and why not. `backend: "gpu"` fails loudly rather than falling back, so forcing
   it on a host without CUDA is a guaranteed error.
5. Confine `out` to your workspace. The server writes wherever the process can write,
   including absolute paths and `..` traversals, because it is a local tool, not a
   hardened service. Never pass a user-supplied path straight through.
6. Respect the 8 MiB body limit. Large scenes go through `scene_path` on the same host,
   not inline JSON.
7. Do not run untrusted scenes at scale. A scene is data, but a 8192x8192 scene at 3600
   seconds is a denial of service against your own host. Estimate first, then render.
8. Treat the studio and the API as the same trust domain. Anything reachable over HTTP
   is reachable by any local process, so do not expose the server beyond localhost
   without an external access control layer.

## 8. Worked example

Goal: build a card graph, compile it, estimate, optimise for web, render, and verify the
bytes. This is the sequence the API was verified with end to end.

### 8.1 Python

```python
import json
import os
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8770"


def call(path, payload=None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {} if data is None else {"Content-Type": "application/json"}
    req = urllib.request.Request(
        BASE + path, data=data, headers=headers,
        method="GET" if data is None else "POST")
    try:
        with urllib.request.urlopen(req, timeout=600) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise SystemExit("HTTP %s for %s: %s"
                         % (exc.code, path, exc.read().decode("utf-8", "replace")))


graph = {
    "version": 1,
    "scene": {"name": "card", "width": 1280, "height": 720, "fps": 30,
              "duration": 3, "background": "#0b0f14"},
    "nodes": [
        {"id": "n1", "type": "shape.rect", "x": 80, "y": 60,
         "params": {"name": "card", "x": 640, "y": 300, "w": 520, "h": 180,
                    "radius": 28, "color": "#161b22", "z": 0}},
        {"id": "n2", "type": "anim.track", "x": 80, "y": 200,
         "params": {"property": "y", "easing": "back_out"}},
        {"id": "n3", "type": "anim.keyframe", "x": 80, "y": 260,
         "params": {"t": 0, "value": 340}},
        {"id": "n4", "type": "anim.keyframe", "x": 80, "y": 320,
         "params": {"t": 0.9, "value": 300}},
        {"id": "n5", "type": "scene.output", "x": 400, "y": 60, "params": {}},
    ],
    "edges": [
        {"id": "e1", "from": "n2", "fromPort": "out", "to": "n1", "toPort": "keyframes"},
        {"id": "e2", "from": "n3", "fromPort": "out", "to": "n2", "toPort": "keyframes"},
        {"id": "e3", "from": "n4", "fromPort": "out", "to": "n2", "toPort": "keyframes"},
        {"id": "e4", "from": "n1", "fromPort": "out", "to": "n5", "toPort": "layers"},
    ],
}


def main():
    compiled = call("/compile", {"graph": graph})
    if not compiled["ok"]:
        raise SystemExit("compile failed: %s" % compiled["errors"])
    scene = compiled["scene"]

    est = call("/estimate", {"scene": scene, "quality": "preview", "format": "webm"})
    print("estimate:", est)

    plan = call("/optimize_export", {"scene": scene, "target": "web"})
    rec = plan["recommended"]
    print("recommended:", rec)

    out = "out/card.webm"
    result = call("/render", {"scene": scene, "quality": rec["quality"],
                              "format": rec["format"], "scale": rec["scale"],
                              "fps": rec["fps"], "crf": rec["crf"],
                              "out": out, "backend": "cpu"})
    print("render:", json.dumps(result, indent=2))
    if result["bytes"] != os.path.getsize(result["path"]):
        raise SystemExit("output size mismatch, render is not trustworthy")


if __name__ == "__main__":
    main()
```

Verified outcome on a test host: compile returns one layer with a `y` track carrying two
keyframes both inheriting `back_out`; the estimate for `preview`/`webm` reports 90 frames
at 960x540; `optimize_export` recommends `preview`, `webm`, scale 0.75, 30 fps, CRF 32;
the render reports `frames: 90`, `width: 960`, `height: 540`, `backend: "cpu"`, and its
`bytes` equals the file size on disk.

### 8.2 Same sequence with curl

```bash
BASE=http://127.0.0.1:8770

# 1. compile a graph held in graph.json
curl -sS -X POST "$BASE/compile" \
  -H 'Content-Type: application/json' \
  -d "{\"graph\": $(cat graph.json)}"

# 2. estimate the scene a compile produced, saved as scene.json
curl -sS -X POST "$BASE/estimate" \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"scene.json","quality":"preview","format":"webm"}'

# 3. ask for a web-delivery recommendation
curl -sS -X POST "$BASE/optimize_export" \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"scene.json","target":"web"}'

# 4. render, using the recommended values
curl -sS -X POST "$BASE/render" \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"scene.json","quality":"preview","format":"webm","scale":0.75,"fps":30,"crf":32,"out":"out/card.webm","backend":"cpu"}'
```

Read `ok` from the compile response before running steps 2 to 4. A 200 status on
`/compile` does not mean the graph compiled.

### 8.3 Minimal CLI equivalent

```bash
animforge validate scene.json
animforge render scene.json --quality preview --format webm --scale 0.75 \
  --fps 30 --crf 32 --out out/card.webm --json
```

## 9. Common failure modes

All messages below are the server's `error` string, or the compile `message` field,
verbatim.

| Trigger | Response | Status |
|---|---|---|
| `POST /render` with neither scene nor path | `provide 'scene' or 'scene_path'` | 400 |
| `POST /compile` without a graph object | `provide 'graph' object` | 400 |
| `POST /estimate` with neither scene nor path | `provide 'scene' or 'scene_path'` | 400 |
| Unknown export format | `unknown format 'avi' (available: apng, gif, mov, mp4, png, webm)` | 500 |
| Unknown quality preset | `unknown quality 'nope' (choose from draft, high, preview, standard, ultra)` | 500 |
| Unknown delivery target | `unknown delivery target 'tv' (choose from archive, broadcast, email, mobile, social, web)` | 500 |
| Scene path does not exist | `scene file not found: nope.json` | 500 |
| `duration` outside range | `duration must be in (0, 3600] seconds` | 500 on `/render`, 400 on `/estimate` |
| Canvas outside range | `width/height must be between 8 and 8192` | 500 on `/render`, 400 on `/estimate` |
| Frame rate outside range | `fps must be between 1 and 240` | 500 on `/render`, 400 on `/estimate` |
| No layers | `scene needs a non-empty 'layers' list` | 500 on `/render`, 400 on `/estimate` |
| Unsupported layer type | `layer 0: unknown type 'text' (use ellipse, line, polygon, rect)` | 500 |
| Missing geometry | `layer rect_0: rect layer needs 'w'` | 500 |
| Unknown endpoint | `not found` plus a `path` field | 404 |
| Body over 8 MiB | `bad request body: request body too large (limit 8388608 bytes)` | 400 |
| Malformed JSON body | `bad request body: <json decoder message>` | 400 |
| Forced GPU without CUDA | `no GPU backend available (...) Install CuPy for your CUDA version ...` | 500 |
| Encoder missing at export | `cannot write mp4: <reason from the encoder probe>` | 500 |

Compile failures arrive with status 200 and `ok: false`. Exact messages:

- `property 'bogus' is not animatable`
- `unknown easing 'zoom'`
- `property 'y' already has a track on this layer`
- `keyframe property 'x' does not match track property 'y'`
- `track needs a 'property'`
- `keyframe needs a 'property' when connected directly to a shape`
- `graph must be an object`, `graph nodes must be a list`, `graph scene must be an object`
- `params must be an object`, `z must be a number`
- `scene is invalid: <underlying scene error>`

The oversize-body row has a wrinkle worth knowing: the server checks `Content-Length`
before reading, so a client still writing a 9 MB body can see a broken pipe or connection
reset instead of the JSON error. The 400 with that message is what the server sends; if
you get a transport error while uploading, check the body size rather than retrying.

The asymmetry in the table is deliberate and easy to trip over: `POST /render` surfaces
scene faults as 500 with an extra `trace` array, while `POST /estimate` and
`POST /optimize_export` resolve the scene through a path that returns 400 and no trace.
Do not infer "server broken" from a 500 on `/render`; read the `error` string, which is
the validation message. Treat 5xx as "the request was rejected" for validation faults
and reserve retry logic for genuine transport failures.

Warnings are not failures. A track with no keyframes is dropped with
`node <id>: track '<prop>' has no keyframes and was dropped`, and disconnected nodes warn
as `node <id>: track is not connected to any shape` or
`node <id>: keyframe is not connected to any shape`. Rendering can still succeed, but a
warning usually means the graph is wired wrong, so inspect it before shipping.

## Verification

Every endpoint, tool name, CLI subcommand and element id in this guide appears in
`src/animforge/server.py`, `src/animforge/tools.py`, `src/animforge/cli.py`,
`src/animforge/delivery.py` or the studio sources. The claims were checked by running a
local server (`PYTHONPATH=src python3 -m animforge serve`) and issuing real requests:

1. `GET /health`, `/blocks`, `/delivery`, `/encoders`, `/tools` returned the documented
   shapes; `/tools` listed the ten builtin tools plus the three `polyglot` plugin tools.
2. `POST /compile` succeeded on the worked-example graph and returned `ok: true` with the
   expected single layer and track. Two deliberately broken graphs returned `ok: false`
   with `property 'bogus' is not animatable` and `unknown easing 'zoom'`, both at HTTP 200.
3. `POST /estimate` and `POST /optimize_export` returned the documented fields; the
   optimize payload matched the shape shown in section 4.4.
4. `POST /render` rendered `examples/scenes/spinner.json` to GIF on CPU and the worked
   example to WebM, with `bytes` equal to the file size on disk.
5. Error cases were exercised directly: missing scene, unknown format, unknown quality,
   unknown delivery target, missing scene file, out-of-range duration, unknown layer
   type, missing geometry, and a forced GPU request. The messages and status codes in
   section 9 are those observed responses.
6. MCP was exercised over stdio: `initialize` returned protocol `2024-11-05` and
   `tools/call` on `list_delivery_targets` returned the target list as JSON text.

Not verified: the studio workflow in section 5 was checked statically against
`web/index.html`, `web/js/app.js`, `web/js/compose/toolbar.js` and
`web/js/render/toolbar.js` rather than by clicking through a browser. If the studio is
rebuilt, re-check the element ids against those files before trusting the table.
