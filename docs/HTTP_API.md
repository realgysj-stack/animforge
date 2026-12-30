# HTTP API

Reference for the AnimForge REST server (`animforge serve`, `animforge web`). It covers
every route implemented by `src/animforge/server.py`, the static studio routes served
through `src/animforge/webapp.py`, and the JSON shapes those routes return. Field names
below are taken from the handlers and the modules they call; nothing here is aspirational.

The server is a thin transport over the same tool registry, compiler and render pipeline
that the CLI and the MCP server use, so anything reachable here is also reachable there.

## Contents

- [Quickstart](#quickstart)
- [Conventions](#conventions)
  - [Base URL](#base-url)
  - [CORS](#cors)
  - [Error shape](#error-shape)
  - [Response format](#response-format)
  - [Status codes](#status-codes)
- [GET /health](#get-health)
- [GET /presets](#get-presets)
- [GET /encoders](#get-encoders)
- [GET /backends](#get-backends)
- [GET /tools](#get-tools)
- [GET /schema](#get-schema)
- [GET /blocks](#get-blocks)
- [GET /delivery](#get-delivery)
- [POST /render](#post-render)
- [POST /compile](#post-compile)
- [POST /estimate](#post-estimate)
- [POST /optimize_export](#post-optimize_export)
- [POST /tools/{name}](#post-toolsname)
- [Studio index and client routes](#studio-index-and-client-routes)
- [Asset paths](#asset-paths)
- [Scene JSON](#scene-json)
- [Block graph](#block-graph)
- [See also](#see-also)

## Quickstart

Start the server (defaults: host `127.0.0.1`, port `8770`):

```bash
animforge serve --port 8770
# or, with the studio opened in a browser:
animforge web --port 8770
```

```bash
# 1. service metadata
curl -s http://127.0.0.1:8770/health

# 2. render a scene shipped with the repo, writing a GIF next to the server
curl -s -X POST http://127.0.0.1:8770/render \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"examples/scenes/spinner.json","quality":"draft","format":"gif","out":"out/spin.gif"}'

# 3. price the same render before running it
curl -s -X POST http://127.0.0.1:8770/estimate \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"examples/scenes/spinner.json","quality":"standard","format":"mp4"}'

# 4. compile a block graph into scene JSON
curl -s -X POST http://127.0.0.1:8770/compile \
  -H 'Content-Type: application/json' \
  -d '{"graph":{"version":1,"scene":{"width":640,"height":360,"fps":30,"duration":1},
       "nodes":[{"id":"n1","type":"shape.rect","params":{"x":320,"y":180,"w":200,"h":90,"color":"#161b22"}}],
       "edges":[]}}'
```

`scene_path` is resolved on the server, relative to the server's working directory, so
paths that work in a shell started in the repo also work here when the server was started
there.

## Conventions

### Base URL

```
http://127.0.0.1:8770
```

`8770` is the default for both `animforge serve` and `animforge web`; override with
`--port`, and bind elsewhere with `--host`. The studio is served from the same origin, so
a page loaded from `http://127.0.0.1:8770/` can call these routes without a proxy.

All routes treat the path as literal ASCII with no versioning prefix. Query strings are
stripped before routing and never read, so `GET /health?x=1` is the same request as
`GET /health`. A single trailing slash is ignored (`/render/` routes to `/render`).

Request bodies are read from `Content-Length` bytes and parsed as JSON regardless of the
`Content-Type` header, which is neither required nor validated. An absent or zero-length
body is treated as `{}`. Bodies larger than 8 MiB are rejected (see
[Error shape](#error-shape)). The server identifies itself as `AnimForge/0.3.0` in the
`Server` response header.

### CORS

Every JSON response carries `Access-Control-Allow-Origin: *`, as does every static asset.
`OPTIONS` is answered by the server itself with `204 No Content` and:

```
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: Content-Type
```

There are no credentials, cookies, or per-origin allowlists, so a browser page on any
origin can call the API. Only `GET`, `POST` and `OPTIONS` are implemented; any other
method (including `HEAD`) gets the standard library's `501 Unsupported method` page, which
is HTML rather than JSON.

### Error shape

Failures return a JSON object with an `error` string:

```json
{"error": "provide 'scene' or 'scene_path'"}
```

Two optional keys appear alongside it:

| Key     | Present when                        | Value                                                        |
| ------- | ----------------------------------- | ------------------------------------------------------------ |
| `path`  | A requested path was not found (404)| The path as sent, e.g. `"/nope"`                              |
| `trace` | An unhandled server exception (500) | Last three lines of the Python traceback, as a list of strings |

```json
{
  "error": "scene needs a non-empty 'layers' list",
  "trace": [
    "  File \"/srv/animforge/src/animforge/scene.py\", line 204, in load_scene",
    "    return Scene(path_or_dict)",
    "animforge.scene.SceneError: scene needs a non-empty 'layers' list"
  ]
}
```

Unparseable bodies get a `400` whose message is prefixed `bad request body:`, for example
`{"error": "bad request body: Expecting property name enclosed in double quotes: line 1 column 2 (char 1)"}`,
and an oversized body produces
`{"error": "bad request body: request body too large (limit 8388608 bytes)"}`.

### Response format

Every route returns JSON except the paths that name a static studio file. That split has
held since 0.3.0, when `/blocks`, `/delivery`, `/compile`, `/estimate` and
`/optimize_export` joined the JSON routes: the studio HTML, CSS, JS, SVG and font bytes are
the only non-JSON success responses in the API, and even a missing asset answers with a
JSON `404`. If you are parsing a body that starts with `<`, you asked for a static path.

JSON responses are sent as `Content-Type: application/json` with no charset parameter;
static files use the MIME map in `webapp.py` (for example `text/html; charset=utf-8` for
HTML and `text/css; charset=utf-8` for CSS).

### Status codes

| Code  | Meaning                                                                       |
| ----- | ----------------------------------------------------------------------------- |
| `200` | Success. Compile failures are still `200`, because `ok: false` is a result.    |
| `204` | `OPTIONS` preflight, empty body.                                               |
| `400` | Body could not be parsed, was too large, or a required argument is missing.    |
| `404` | Unknown path, unknown tool name, or a static asset that does not exist.        |
| `500` | Anything the handler raised: bad scene data, unknown quality, encoder failure. |
| `501` | Any method other than `GET`/`POST`/`OPTIONS` (HTML, from `http.server`).       |

Note the split on scene validation: `/estimate` and `/optimize_export` return `400` for an
invalid scene, because they load it while resolving arguments, while `/render` returns
`500` with a `trace`, because loading happens deeper in the pipeline. Both include the
same `SceneError` message.

## GET /health

Liveness probe plus a version banner and a backend summary. Safe to poll.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/health
```

```json
{
  "ok": true,
  "version": "0.3.0",
  "backends": [
    {"name": "cpu", "available": true, "detail": "numpy"},
    {
      "name": "gpu",
      "available": false,
      "detail": "no GPU backend available (cupy: No module named 'cupy'; torch: No module named 'torch'). Install CuPy for your CUDA version (e.g. pip install cupy-cuda12x) or run with --backend cpu."
    }
  ]
}
```

`backends` is the same list `GET /backends` returns. When a GPU is usable, `detail` is an
object describing it instead of a string.

Status codes: `200` on success; `500` if building the backend list raises.

## GET /presets

The quality presets usable as `quality` on `/render` and `/estimate`.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/presets
```

```json
{
  "presets": [
    {"name": "draft", "scale": 0.5, "aa": false, "mb": 1, "shutter": 0.5,
     "description": "Half-res, hard edges. Fast blocking pass."},
    {"name": "standard", "scale": 1.0, "aa": true, "mb": 2, "shutter": 0.5,
     "description": "Full res, AA, light motion blur. Default."},
    {"name": "ultra", "scale": 2.0, "aa": true, "mb": 8, "shutter": 0.5,
     "description": "2x supersampled, heavy motion blur. Slow, archival."}
  ]
}
```

The list is sorted by `name` and always contains `draft`, `preview`, `standard`, `high`
and `ultra` unless a plugin added more. Fields: `scale` multiplies scene width/height,
`aa` is analytic edge anti-aliasing, `mb` is motion-blur subframe samples per frame
(`1` means off), `shutter` is the open fraction of the frame interval.

Two spellings exist for the motion-blur sample count: this route returns `mb`, while the
`list_quality_presets` tool returns the same number as `motion_blur`. Pick the key that
matches the endpoint you called.

Status codes: `200`; `500` on unexpected failure.

## GET /encoders

Export formats, whether each can actually run on this machine, and why not when it cannot.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/encoders
```

```json
{
  "encoders": [
    {"format": "apng", "available": true, "detail": "pillow", "kind": "image",
     "description": "Animated PNG via Pillow. Lossless, alpha-friendly."},
    {"format": "gif", "available": true, "detail": "pillow", "kind": "image",
     "description": "Animated GIF via Pillow palette quantisation."},
    {"format": "mov", "available": true, "detail": "ffmpeg prores_ks", "kind": "video",
     "description": "ProRes 422 HQ in QuickTime. Editing and archive master."},
    {"format": "mp4", "available": true, "detail": "ffmpeg libx264", "kind": "video",
     "description": "H.264 in MP4. Universal playback, small files."}
  ]
}
```

Rows are sorted by `format`. `kind` is one of `video`, `image` or `sequence`. `detail`
explains the verdict, for example `"ffmpeg not found on PATH"`,
`"ffmpeg lacks encoder 'libvpx-vp9'"`, or `"pillow missing: ..."`. Availability is probed
at request time, not assumed, so a container without ffmpeg reports the video formats as
unavailable rather than failing later during a render.

Status codes: `200`; `500` on unexpected failure.

## GET /backends

Compute backends the renderer can use.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/backends
```

```json
{
  "backends": [
    {"name": "cpu", "available": true, "detail": "numpy"},
    {"name": "gpu", "available": true,
     "detail": {"name": "gpu", "kind": "gpu", "device": "cuda:0", "library": "cupy",
                "device_name": "NVIDIA GeForce RTX 4090", "compute_capability": "8.9"}}
  ]
}
```

`cpu` is always available with `detail: "numpy"`. `gpu` is listed even when unusable, in
which case `available` is `false` and `detail` is a string explaining the two attempts
(CuPy, then PyTorch CUDA). When available, `detail` is an object whose keys depend on the
library: `cupy` adds `compute_capability`, `torch` does not. The same list appears under
`backends` in `GET /health`.

Status codes: `200`; `500` on unexpected failure.

## GET /tools

The tool catalogue shared by the CLI, MCP and REST, including tools contributed by plugins.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/tools
```

```json
{
  "tools": [
    {
      "name": "compile_scene_graph",
      "description": "Compile a block graph into a scene without rendering it.",
      "inputSchema": {
        "type": "object",
        "properties": {"graph": {"type": "object", "description": "Block graph JSON"}},
        "required": ["graph"]
      },
      "source": "builtin"
    },
    {
      "name": "validate_scene",
      "description": "Validate a scene without rendering it.",
      "inputSchema": {
        "type": "object",
        "properties": {"scene": {"type": "object"}, "scene_path": {"type": "string"}}
      },
      "source": "builtin"
    }
  ]
}
```

Sorted by `name`. `source` is `"builtin"` or `"plugin"`. `inputSchema` is a JSON Schema
object describing the arguments `POST /tools/{name}` accepts; the builtin set is
`compile_scene_graph`, `describe_scene_schema`, `estimate_render`, `list_backends`,
`list_delivery_targets`, `list_encoders`, `list_quality_presets`, `optimize_export`,
`render_animation` and `validate_scene`, with plugin tools appearing as plugins load.

Status codes: `200`; `500` on unexpected failure.

## GET /schema

A descriptive map of the scene JSON format. This is documentation-shaped JSON, not a
JSON Schema: the values are human-readable type notes rather than validation keywords.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/schema
```

```json
{
  "schema": {
    "name": "string (optional)",
    "width": "int, 8..8192 (default 1920)",
    "height": "int, 8..8192 (default 1080)",
    "fps": "number, 1..240 (default 30)",
    "duration": "seconds, 0 < d <= 3600 (default 3)",
    "background": "[r,g,b] / [r,g,b,a] 0-255 or hex",
    "layers": [{"type": "rect | ellipse | polygon | line"}],
    "easings": ["back_out", "bounce_out", "cubic_in", "cubic_in_out", "cubic_out",
                "ease_in", "ease_in_out", "ease_out", "elastic_out", "expo_out",
                "linear", "smoothstep", "step"]
  }
}
```

The real document carries a longer entry per layer key; see [Scene JSON](#scene-json) for
the same information in table form. `easings` is the sorted list of accepted easing names
and is the authoritative set for both scenes and block graphs.

Status codes: `200`; `500` on unexpected failure.

## GET /blocks

The block graph node catalogue: every node type the composer may offer, with its
parameter specs and ports.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/blocks
```

```json
{
  "version": 1,
  "nodes": [
    {
      "type": "scene.output",
      "label": "Scene Output",
      "category": "scene",
      "stage": 1,
      "description": "Collects layers into the rendered scene. Scene metadata (size, fps, duration) comes from the graph, not this node.",
      "params": {},
      "inputs": [{"id": "layers", "label": "Layers", "multiple": true}],
      "outputs": []
    },
    {
      "type": "shape.rect",
      "label": "Rectangle",
      "category": "shape",
      "stage": 1,
      "description": "A rectangle centred on its origin, with optional corner radius.",
      "params": {
        "name": {"type": "string", "default": "", "label": "Name", "help": "Layer name; defaults to the node id."},
        "x": {"type": "number", "default": 640, "label": "X", "step": 1.0},
        "w": {"type": "number", "default": 480.0, "label": "Width", "min": 0.0, "step": 1.0},
        "color": {"type": "color", "default": "#ffffff", "label": "Colour"}
      },
      "inputs": [{"id": "keyframes", "label": "Keyframes", "multiple": true}],
      "outputs": [{"id": "out", "label": "Layer"}]
    }
  ]
}
```

Node objects always carry `type`, `label`, `category`, `stage`, `description`, `params`,
`inputs` and `outputs`. Each param spec carries `type` (`number`, `enum`, `color`,
`string`, `points` in the current catalogue) plus `label` and usually `default`, and
optionally `min`, `max`, `step`, `help` or `options`. Port objects carry `id` and `label`,
plus `multiple: true` for ports that accept several edges. Node types: `scene.output`,
`shape.rect`, `shape.ellipse`, `shape.polygon`, `shape.line`, `anim.track`,
`anim.keyframe`. See [Block graph](#block-graph) for how these connect.

Status codes: `200`; `500` on unexpected failure.

## GET /delivery

Delivery targets: opinionated export presets for common destinations.

Request: no body, no parameters.

```bash
curl -s http://127.0.0.1:8770/delivery
```

```json
{
  "targets": [
    {
      "id": "archive",
      "label": "Archive",
      "description": "Supersampled master with heavy motion blur for future reuse.",
      "format": "mov",
      "quality": "ultra",
      "max_width": 3840,
      "max_fps": 60,
      "crf": null,
      "notes": [
        "Ultra supersamples 2x and is the slowest preset by a wide margin.",
        "Pair with a PNG sequence when the footage will be re-graded."
      ]
    },
    {
      "id": "web",
      "label": "Web player",
      "description": "Balanced VP9 for inline playback on a marketing site.",
      "format": "webm",
      "quality": "preview",
      "max_width": 1280,
      "max_fps": 30,
      "crf": 32,
      "notes": [
        "WebM/VP9 plays in every current browser and keeps files small.",
        "Cap width at 1280 unless the layout is full-bleed."
      ]
    }
  ]
}
```

Sorted by `id`; the six ids are `archive`, `broadcast`, `email`, `mobile`, `social` and
`web`. `crf` is `null` for formats without a CRF knob (ProRes, GIF). These targets are the
`target` values accepted by `POST /optimize_export`.

Status codes: `200`; `500` on unexpected failure.

## POST /render

Render a scene to a file. This is the only route that writes an output artefact.

Request body (JSON object). Either `scene` or `scene_path` is required; when both are
present and `scene` is an object, `scene` wins.

| Field        | Type    | Default     | Meaning                                                              |
| ------------ | ------- | ----------- | -------------------------------------------------------------------- |
| `scene`      | object  | —           | Inline scene JSON, validated the same way as a scene file.            |
| `scene_path` | string  | —           | Path to a scene JSON file, resolved on the server.                    |
| `out`        | string  | derived     | Output path. Defaults to `renders/<scene name>.<ext>`, or `renders/<scene name>_frames` for a PNG sequence. |
| `quality`    | string  | `"standard"`| Preset name: `draft`, `preview`, `standard`, `high`, `ultra`.          |
| `backend`    | string  | `"auto"`    | `auto`, `cpu` or `gpu`.                                               |
| `format`     | string  | `"mp4"`     | Encoder name: `mp4`, `webm`, `mov`, `gif`, `apng`, `png`. Aliases such as `h264`, `vp9`, `prores` and `png_sequence` are also accepted. |
| `fps`        | number  | scene value | Overrides the scene frame rate for this render.                       |
| `crf`        | integer | preset map  | Encoder quality; ignored by formats without a CRF.                    |
| `scale`      | number  | preset value| Multiplies scene width/height for this render.                        |
| `mb`         | integer | preset value| Motion-blur subframe samples per frame; `1` disables blur.            |
| `jobs`       | integer | `1`         | Worker threads. Above `1`, frames render in a pool then encode.        |

```bash
curl -s -X POST http://127.0.0.1:8770/render \
  -H 'Content-Type: application/json' \
  -d '{"scene":{"name":"badge","width":160,"height":90,"fps":30,"duration":0.2,
       "layers":[{"type":"ellipse","x":80,"y":45,"rx":30,"ry":20,"color":"#4ade80"}]},
       "quality":"draft","format":"gif","out":"out/badge.gif"}'
```

```json
{
  "path": "out/badge.gif",
  "frames": 6,
  "bytes": 217,
  "scene": "badge",
  "quality": "draft",
  "scale": 0.5,
  "motion_blur": 1,
  "backend": "cpu",
  "width": 80,
  "height": 45,
  "fps": 30.0,
  "elapsed_seconds": 0.038
}
```

`path`, `frames` and `bytes` come from the encoder; a PNG sequence adds `first_frame` and
`last_frame` and reports `bytes` as the total across frames. The remaining keys are added
by the pipeline: `scene` is the scene name (its `name`, else the file stem, or `"<dict>"`
for an unnamed inline scene), `quality` the resolved preset, `scale` the factor applied,
`motion_blur` the subframe sample count resolved from `mb`, `backend` the backend actually
used, and `width`/`height` the rendered raster size (scene size multiplied by `scale`, not
the scene's declared size).

Status codes:

| Code  | Cause                                                                                   |
| ----- | --------------------------------------------------------------------------------------- |
| `200` | Render written.                                                                          |
| `400` | Neither `scene` nor `scene_path` supplied (`provide 'scene' or 'scene_path'`), or the body is not JSON. |
| `404` | Only if a `KeyError` escapes the pipeline.                                              |
| `500` | Scene validation failure, unknown `quality`/`format`, unavailable encoder, ffmpeg failure, or a missing `scene_path`. All carry `trace`. |

Rendering is synchronous: the response arrives when the file is complete, so a slow render
holds the connection for its full duration.

## POST /compile

Compile a block graph into scene JSON without rendering. Compile problems are results, not
HTTP errors, so a rejected graph still answers `200`.

Request body:

| Field   | Type   | Required | Meaning                     |
| ------- | ------ | -------- | --------------------------- |
| `graph` | object | yes      | Block graph, see [Block graph](#block-graph). |

```bash
curl -s -X POST http://127.0.0.1:8770/compile \
  -H 'Content-Type: application/json' \
  -d '{"graph":{"version":1,
       "scene":{"name":"card","width":640,"height":360,"fps":30,"duration":1,"background":"#0b0f14"},
       "nodes":[
         {"id":"n1","type":"shape.rect","x":80,"y":60,
          "params":{"name":"card","x":320,"y":180,"w":200,"h":90,"radius":8,"color":"#161b22","z":0}},
         {"id":"n2","type":"anim.keyframe","x":80,"y":260,
          "params":{"property":"opacity","t":0,"value":1,"easing":"linear"}},
         {"id":"n3","type":"anim.keyframe","x":80,"y":320,
          "params":{"property":"opacity","t":1,"value":0.2,"easing":"ease_out"}}],
       "edges":[{"id":"e1","from":"n2","fromPort":"out","to":"n1","toPort":"keyframes"},
                {"id":"e2","from":"n3","fromPort":"out","to":"n1","toPort":"keyframes"}]}}'
```

```json
{
  "ok": true,
  "scene": {
    "name": "card",
    "width": 640,
    "height": 360,
    "fps": 30,
    "duration": 1.0,
    "background": "#0b0f14",
    "layers": [
      {
        "type": "rect",
        "name": "card",
        "z": 0.0,
        "x": 320,
        "y": 180,
        "w": 200,
        "h": 90,
        "radius": 8,
        "color": "#161b22",
        "tracks": {
          "opacity": [
            {"t": 0.0, "value": 1, "easing": "linear"},
            {"t": 1.0, "value": 0.2, "easing": "ease_out"}
          ]
        }
      }
    ]
  },
  "errors": [],
  "warnings": []
}
```

`ok` is `true` only when `errors` is empty, and `scene` is `null` whenever it is not, so
callers never have to judge how much of an invalid scene is usable. Each error is
`{"node": <id or null>, "message": <string>}`: `node` names the offending node, or is
`null` for graph-level and scene-header problems. `warnings` is a list of plain strings and
never blocks a compile; typical entries are a track dropped for having no keyframes, or an
animation node not connected to any shape. A failed compile looks like:

```json
{
  "ok": false,
  "scene": null,
  "errors": [{"node": "n2", "message": "keyframe needs a 'value'"}],
  "warnings": []
}
```

Status codes: `200` for both outcomes; `400` when `graph` is missing or not an object
(`provide 'graph' object`) or the body is unparseable.

## POST /estimate

Price a render before running it. All figures are heuristics meant for comparing plans, not
predictions of wall-clock time or file size on a specific machine.

Request body. Either `scene` or `scene_path` is required.

| Field        | Type    | Default     | Meaning                                              |
| ------------ | ------- | ----------- | ---------------------------------------------------- |
| `scene`      | object  | —           | Inline scene JSON.                                    |
| `scene_path` | string  | —           | Path to a scene JSON file.                            |
| `quality`    | string  | `"standard"`| Preset name.                                          |
| `scale`      | number  | preset value| Render scale override.                                |
| `mb`         | integer | preset value| Motion-blur subframe samples override.                |
| `fps`        | number  | scene value | Frame rate to assume.                                 |
| `format`     | string  | `"mp4"`     | Container used for the byte estimate.                 |

```bash
curl -s -X POST http://127.0.0.1:8770/estimate \
  -H 'Content-Type: application/json' \
  -d '{"scene":{"name":"t","width":640,"height":360,"fps":30,"duration":1,
       "layers":[{"type":"rect","x":320,"y":180,"w":200,"h":100,"color":"#ffffff"}]},
       "quality":"standard"}'
```

```json
{
  "frames": 30,
  "width": 640,
  "height": 360,
  "pixels": 230400,
  "work_units": 11.4048,
  "estimated_seconds": 0.228096,
  "estimated_bytes": 172800
}
```

`width`/`height` are the rendered raster size (scene size times the preset `scale`, so
`ultra` supersamples 2x), and `pixels` is their product. `work_units` is the internal cost
unit; `estimated_seconds` is render time, excluding encode; `estimated_bytes` is compressed
output for `format`. The cost model behind these numbers is explained in
[OPTIMIZATION.md](OPTIMIZATION.md).

Status codes: `200` on success; `400` when neither `scene` nor `scene_path` is supplied, or
when the scene fails validation (the `SceneError` message is returned as `error`); `500`
with `trace` for an unknown `quality` or an out-of-range `fps`.

## POST /optimize_export

Recommend export settings for a delivery target, honouring optional limits, and estimate
the recommended plan.

Request body. Either `scene` or `scene_path` is required.

| Field         | Type    | Default | Meaning                                                        |
| ------------- | ------- | ------- | -------------------------------------------------------------- |
| `scene`       | object  | —       | Inline scene JSON.                                              |
| `scene_path`  | string  | —       | Path to a scene JSON file.                                      |
| `target`      | string  | `"web"` | Delivery target id from `GET /delivery`.                        |
| `max_mb`      | number  | —       | File-size ceiling, in decimal megabytes (1 MB = 1,000,000 bytes).|
| `max_seconds` | number  | —       | Render-time ceiling, in estimated seconds.                      |
| `max_width`   | integer | —       | Output width ceiling in pixels; also capped by the target.      |

```bash
curl -s -X POST http://127.0.0.1:8770/optimize_export \
  -H 'Content-Type: application/json' \
  -d '{"scene":{"name":"t","width":640,"height":360,"fps":30,"duration":1,
       "layers":[{"type":"rect","x":320,"y":180,"w":200,"h":100,"color":"#ffffff"}]},
       "target":"web","max_mb":2}'
```

```json
{
  "target": "web",
  "recommended": {
    "quality": "preview",
    "format": "webm",
    "scale": 0.75,
    "fps": 30.0,
    "crf": 32,
    "mb": 0.08
  },
  "alternatives": [
    {
      "quality": "preview",
      "format": "webm",
      "scale": 0.75,
      "fps": 30.0,
      "crf": 36,
      "mb": 0.05,
      "label": "Smaller and faster",
      "note": "Smaller and faster: preview at 480x270, 30 fps, CRF 36, about 0.05 MB and 0.09 s; fits the limits."
    },
    {
      "quality": "preview",
      "format": "webm",
      "scale": 0.75,
      "fps": 30.0,
      "crf": 40,
      "mb": 0.03,
      "label": "Smaller and faster",
      "note": "Smaller and faster: preview at 480x270, 30 fps, CRF 40, about 0.03 MB and 0.09 s; fits the limits."
    }
  ],
  "estimate": {
    "frames": 30,
    "width": 480,
    "height": 270,
    "pixels": 129600,
    "work_units": 4.2768,
    "estimated_seconds": 0.085536,
    "estimated_bytes": 77760
  },
  "notes": [
    "Web player: Balanced VP9 for inline playback on a marketing site.",
    "Render scale 0.75 (480x270) kept.",
    "CRF 32 kept from the target.",
    "Format webm kept from the web target.",
    "Estimated 0.08 MB and 0.09 s for 30 frames, within the limits.",
    "Smaller and faster: preview at 480x270, 30 fps, CRF 36, about 0.05 MB and 0.09 s; fits the limits.",
    "Smaller and faster: preview at 480x270, 30 fps, CRF 40, about 0.03 MB and 0.09 s; fits the limits."
  ]
}
```

Plans carry `quality`, `format`, `scale`, `fps` and `crf` (null for CRF-less formats), plus
`mb` — the estimated file size in decimal megabytes for that plan. That `mb` is a size,
unlike the `mb` motion-blur sample count elsewhere in this document. Alternatives reuse the
plan keys and add `label` and `note`; there are at most three, and usually two or three.
`notes` explains every choice in sentences. When no candidate fits the limits, the smallest
available plan is recommended and the final note says so. The search order and the
trade-offs behind it are described in [OPTIMIZATION.md](OPTIMIZATION.md).

Status codes: `200` on success; `400` when neither scene argument is supplied or the scene
is invalid; `500` with `trace` for an unknown `target` or for a non-positive constraint.

## POST /tools/{name}

Call a registry tool by name. This is the generic escape hatch: anything `GET /tools`
lists can be invoked here with the arguments its `inputSchema` describes.

Request: the body is the tool's argument object, not a wrapper. For example
`validate_scene` accepts `scene` or `scene_path`:

```bash
curl -s -X POST http://127.0.0.1:8770/tools/validate_scene \
  -H 'Content-Type: application/json' \
  -d '{"scene":{"name":"t","width":320,"height":180,"fps":30,"duration":1,
       "layers":[{"type":"rect","x":160,"y":90,"w":100,"h":60,"color":"#ffffff"}]}}'
```

```json
{
  "valid": true,
  "scene": {
    "name": "t",
    "width": 320,
    "height": 180,
    "fps": 30.0,
    "duration": 1.0,
    "frames": 30,
    "layers": 1,
    "source": "<dict>"
  }
}
```

The response is whatever the tool returns, unchanged: `validate_scene` gives
`{"valid": bool, "scene": {...describe()...}}` with `{"valid": false, "error": "..."}` on a
bad scene, `list_*` tools mirror the `GET` routes, `render_animation` returns the same
payload as `POST /render`, and `compile_scene_graph` returns the same payload as
`POST /compile`. Plugin tools follow the same rule.

Status codes: `200` on success; `400` for an unparseable body; `404` when the tool name is
unknown, with an error that lists the available names; `500` with `trace` when the tool
raises, which is how a tool reports bad arguments (for example a missing `scene`).

## Studio index and client routes

`GET /`, `GET /app` and `GET /app/<anything>` serve the web studio's `index.html` as HTML.
Paths under `/app/` are client-side routes: because they have no file extension, they fall
back to `index.html`, so deep links keep working on reload. An extension-less path outside
those three forms, such as `/compose`, is not a studio route and answers the JSON `404`
described in [Status codes](#status-codes).

```bash
curl -s -D - -o /dev/null http://127.0.0.1:8770/app/compose
```

```
HTTP/1.0 200 OK
Cache-Control: no-store
Content-Type: text/html; charset=utf-8
Access-Control-Allow-Origin: *
```

`index.html` is always sent with `Cache-Control: no-store`, so a redeployed studio is never
served from cache. The response body is the same bytes as `GET /`. If `web/index.html` is
missing or unreadable, the route answers `404` as described in [Asset paths](#asset-paths).

Status codes: `200` on success; `404` when the index cannot be resolved; `501` for methods
other than `GET`.

## Asset paths

`GET /<path>` for any path whose last segment has a file extension serves the matching file
from the repo's `web/` directory. This is how the studio loads its CSS, JS modules, SVG
icons and fonts, for example `/styles/tokens.css` or `/js/app.js`.

```bash
curl -s -D - -o /dev/null http://127.0.0.1:8770/styles/tokens.css
```

```
HTTP/1.0 200 OK
Cache-Control: public, max-age=3600
Content-Type: text/css; charset=utf-8
Access-Control-Allow-Origin: *
```

Content types come from a fixed map covering `.html`, `.htm`, `.css`, `.js`, `.mjs`,
`.svg`, `.json`, `.png`, `.ico`, `.woff2`, `.woff`, `.txt`, `.md`, `.map` and
`.webmanifest`; anything else is `application/octet-stream`. Files other than
`index.html` are sent with `Cache-Control: public, max-age=3600`.

Paths are confined to `web/`: after percent-decoding and normalisation, `..` segments,
encoded separators, backslashes, drive letters and null bytes are refused, and symlinks
are resolved before the containment check. A refused or missing path answers `404` with a
JSON body, not the studio HTML:

```json
{"error": "not found", "path": "/styles/missing.css"}
```

Status codes: `200` on success; `404` for a missing or unsafe path; `501` for methods other
than `GET`. A directory path is not servable and is a `404`.

## Scene JSON

A scene is a JSON object describing a canvas and its layers; `POST /render` and
`POST /estimate` accept one inline or by path. Top-level fields, with defaults from
`src/animforge/scene.py`:

| Field        | Type              | Default        | Notes                                        |
| ------------ | ----------------- | -------------- | -------------------------------------------- |
| `name`       | string            | file stem, or `"<dict>"` for an inline scene | Used in output filenames and the render result. |
| `width`      | integer           | `1920`         | 8 to 8192.                                    |
| `height`     | integer           | `1080`         | 8 to 8192.                                    |
| `fps`        | number            | `30`           | 1 to 240.                                     |
| `duration`   | number            | `3`            | Seconds, greater than 0 and at most 3600.     |
| `background` | colour            | `[0,0,0,255]`  | `[r,g,b]`, `[r,g,b,a]` 0-255, or a hex string.|
| `layers`     | array             | —              | Required, non-empty.                          |

Each layer has `type` (`rect`, `ellipse`, `polygon` or `line`), an optional `name`,
`z` (paint order, higher paints later, defaulting to the layer index), optional `x`/`y`
origin, `opacity`, `rotation` (degrees), `scale`, `color`, and shape geometry: `w`/`h`/`radius`
for `rect`, `rx`/`ry` for `ellipse`, `points` (three or more `[x, y]` pairs) for `polygon`,
and `x1`/`y1`/`x2`/`y2`/`width` for `line`. `rect` and `ellipse` are centred on their
origin.

Animation lives in `tracks`, a map from property name to a list of
`{"t": seconds, "value": ..., "easing": name}` keyframes; `keyframes` is accepted as an
alias for `tracks`. The animatable properties are `x`, `y`, `opacity`, `rotation`,
`scale`, `radius`, `w`, `h`, `rx`, `ry`, `width`, `x1`, `y1`, `x2`, `y2` and `color`.
Accepted easings: `linear`, `ease_in`, `ease_out`, `ease_in_out`, `cubic_in`, `cubic_out`,
`cubic_in_out`, `expo_out`, `back_out`, `elastic_out`, `bounce_out`, `smoothstep`, `step`.

A minimal scene, which is also a valid `/render` payload:

```json
{
  "name": "box",
  "width": 320,
  "height": 180,
  "fps": 30,
  "duration": 1,
  "background": "#000000",
  "layers": [
    {"type": "rect", "name": "box", "x": 160, "y": 90, "w": 100, "h": 60,
     "color": "#ffffff",
     "tracks": {"opacity": [{"t": 0, "value": 1, "easing": "linear"},
                            {"t": 1, "value": 0, "easing": "ease_out"}]}}
  ]
}
```

The same schema is available at runtime from `GET /schema`, and in prose in
[WEB_CONTRACT.md §7.1](WEB_CONTRACT.md#71-scene-json). For the renderer's view of shapes
and geometry, see [ARCHITECTURE.md](ARCHITECTURE.md) and the shape table in
[../README.md](../README.md).

## Block graph

A block graph is the composer's document format and the input to `POST /compile`. It is the
scene's authoring form: shape nodes become layers, and keyframe nodes wired to them become
tracks.

```json
{
  "version": 1,
  "scene": {"name": "card", "width": 1280, "height": 720, "fps": 30, "duration": 3,
            "background": "#0b0f14"},
  "nodes": [
    {"id": "n1", "type": "shape.rect", "x": 80, "y": 60,
     "params": {"name": "card", "x": 640, "y": 300, "w": 520, "h": 180, "radius": 28,
                "color": "#161b22", "z": 0}},
    {"id": "n2", "type": "anim.keyframe", "x": 80, "y": 260,
     "params": {"property": "y", "t": 0, "value": 340, "easing": "back_out"}}
  ],
  "edges": [
    {"id": "e1", "from": "n2", "fromPort": "out", "to": "n1", "toPort": "keyframes"}
  ]
}
```

Top level: `version` (1), `scene` (canvas metadata, same fields and ranges as the scene
header), `nodes`, and `edges`. Each node has a unique string `id`, a `type` from the
catalogue, canvas-only `x`/`y` positions that are never compiled, and `params` matching
that type's specs in `GET /blocks`. Each edge has `id`, `from` and `to` node ids, and
`fromPort`/`toPort` naming ports from the catalogue.

Node types and ports: every `shape.*` node (`shape.rect`, `shape.ellipse`, `shape.polygon`,
`shape.line`) has input `keyframes` (multiple) and output `out`; `anim.track` has params
`property` and `easing`, input `keyframes` (multiple) and output `out`; `anim.keyframe` has
params `property`, `t`, `value` and `easing`, and output `out`; `scene.output` has input
`layers` (multiple) and no output.

Tracks attach with `track.out -> shape.keyframes`, with keyframes feeding a track through
`keyframe.out -> track.keyframes`. Keyframes wired straight to a shape form an implicit
track grouped by their `property`. A track's property comes from the track node, and a
keyframe may omit `property` or must match it; conflicts, duplicate properties on one
layer, unknown easings and non-numeric times are compile errors, while unconnected
animation nodes and empty tracks are warnings. Compile output and the full rule list are in
[WEB_CONTRACT.md §7.4](WEB_CONTRACT.md#74-compile-semantics); the mirror format and the
catalogue contract are in [§7.2](WEB_CONTRACT.md#72-block-graph) and
[§7.3](WEB_CONTRACT.md#73-node-catalog-get-blocks). For the graph format in depth — every
node, every rule, worked examples — see [BLOCK_GRAPH.md](BLOCK_GRAPH.md).

## See also

- [WEB_CONTRACT.md](WEB_CONTRACT.md): the authoritative web studio contract, including the
  data models summarised here and the backend route requirements in §10.
- [BLOCK_GRAPH.md](BLOCK_GRAPH.md): the block graph format, node catalogue and compile
  rules in full.
- [OPTIMIZATION.md](OPTIMIZATION.md): how render cost and file size are estimated, and how
  a delivery plan is chosen.
- [ARCHITECTURE.md](ARCHITECTURE.md): how rendering, backends and the tool registry fit
  together.
- [../README.md](../README.md): install, CLI usage and a short REST example.
