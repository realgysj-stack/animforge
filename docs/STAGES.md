# The Three Stages

AnimForge is a pipeline with three stages and two interfaces. Stage 1 turns a block
graph into a scene; Stage 2 hands that scene to whatever language or agent wants to
use it; Stage 3 estimates the cost and encodes frames into a file. This document
explains what each stage owns, what crosses the boundaries between them, and which
compile rules surprise people.

Read it alongside `docs/WEB_CONTRACT.md` (sections 7 and 8 are normative for the
data models and stage contract) and `docs/ARCHITECTURE.md` (the renderer kernel).
Where this guide and the contract disagree, the contract wins.

## How data flows

```
    ┌──────────────────────────────────────────┐
    │ block graph  (version 1)                 │
    │ scene · nodes[] · edges[]                │
    └────────────────────┬─────────────────────┘
                         │
                         │  compile: compileGraph(graph)   [studio]
                         │  POST /compile {graph}         [server]
                         ▼
    ┌────────────────────┴─────────────────────┐
    │ scene JSON  (interchange)                │
    │ name · width · height · fps              │
    │ duration · layers[] with tracks{}        │
    └────────────────────┬─────────────────────┘
                         │
                         │
                 ┌───────┴─────────────────────────────────────────────────┐
                 │ POST /estimate                                          │ POST /optimize_export
                 ▼                                                         ▼
  ┌──────────────┴────────────────┐                   ┌────────────────────┴─────────────────────┐
  │ frames · width · height       │                   │ recommended {quality, format,            │
  │ pixels · work_units           │                   │   scale, fps, crf, mb}                   │
  │ estimated_seconds · bytes     │                   │ alternatives[] · notes[]                 │
  └──────────────┬────────────────┘                   └────────────────────┬─────────────────────┘
                 └───────┬─────────────────────────────────────────────────┘
                         │  chosen plan becomes render settings
                         ▼
    ┌────────────────────┴─────────────────────┐
    │ Stage 3  run_render(scene, quality, ...) │
    │ renderer.py   →  frames                  │
    │ backends.py   →  cpu | gpu | torch       │
    └────────────────────┬─────────────────────┘
                         │  stream of uint8 HxWx3 frames
                         ▼
    ┌────────────────────┴─────────────────────┐
    │ exporters.py   encoder                   │
    │ png · apng · gif · mp4 · webm · mov      │
    └────────────────────┬─────────────────────┘
                         │
                         ▼
                 output file (.gif, .mp4, ...)
```

Two artifacts cross stage boundaries: the graph goes in at the top, the scene JSON
comes out of compile and is the only thing the rest of the system reads, and a stream
of raster frames is the last thing that exists in memory before an encoder writes a
file. Nothing downstream of compile knows a block graph ever existed.

## Stage map

| Stage | Purpose | Inputs | Outputs | Failure modes |
|---|---|---|---|---|
| 1 Compose | Turn a block graph into a validated scene document, reporting the node that broke a rule | Block graph JSON: `scene` metadata, `nodes[]` with `type`/`params`, `edges[]` wired by port | `{ok, scene, errors: [{node, message}], warnings: [str]}`; `scene` is `null` when `ok` is false | Unknown easing or non-animatable property, keyframe missing `t`/`value`, track without `property`, keyframe property mismatch, duplicate property on one layer, scene header out of range, final engine validation |
| 2 Code | Publish the scene as one interchange format and generate clients that consume it | Scene JSON, plus `GET /schema`, `GET /blocks`, `GET /delivery` for context | Runnable language clients and snippets that call `POST /render`, and JSON bodies you paste into the API | Malformed JSON, schema violations (no layers, missing geometry, bad colour), sending a graph to `/render`, wrong `scene_path` |
| 3 Render | Price the render, choose settings that fit a delivery target, then encode frames | Scene JSON plus settings (`quality`, `format`, `backend`, `scale`, `mb`, `crf`, `fps`, `jobs`, `out`) or a delivery target with constraints | Estimate numbers, an optimisation plan, and an output file with `path`, `frames`, `bytes`, `width`, `height`, `backend` | Unknown quality/format/target, encoder unavailable (ffmpeg lacks the codec), constraints ≤ 0, fps outside 1–240, renderer or encoder exceptions |

## Why three stages

Each boundary buys a property that is hard to get any other way.

- **Deterministic output.** Compile is a pure function of the graph: no clock, no
  random, no I/O (`src/animforge/compiler.py` says so at the top and the code keeps
  the promise). The same graph compiles to the same scene byte for byte, and because a
  scene is inert data, the same scene plus the same settings renders the same frames.
  Bugs are reproducible and diffs of compiled scenes are reviewable.
- **Language-agnostic interop.** The scene document is the only contract between
  authoring and rendering. The studio compiles in JavaScript
  (`web/js/compose/compile.js`), the server compiles in Python
  (`src/animforge/compiler.py`), and both emit the shape `src/animforge/scene.py`
  validates. Any of the 24 generated clients, the REST API, the MCP server and the CLI
  speak the same format, so a scene authored in the browser can be rendered by a Go
  service without either side knowing about the other.
- **Predictable cost.** A scene can be analysed without rendering it: frames are
  `duration × fps`, pixels come from the scene size and the quality scale, and layer
  count is a list length. That is why `/estimate` and `/optimize_export` can price a
  job and its alternatives in milliseconds, so you choose quality before paying for
  it rather than discovering a 4 GB ProRes master after the fact.

## Stage 1 — Compose

Stage 1 is authoring. A block graph is a document of shapes and animation nodes joined
by edges; compile walks it and emits a scene.

- Graph shape: `{version: 1, scene: {...}, nodes: [...], edges: [...]}`
  (contract §7.2). `nodes[].x`/`y` are canvas coordinates for the editor and are
  never compiled. `edges[]` reference node ids and port ids from the node catalog
  served by `GET /blocks`: `scene.output`, `shape.rect`, `shape.ellipse`,
  `shape.polygon`, `shape.line`, `anim.track`, `anim.keyframe`.
- Two implementations of one specification. The server runs
  `compile_scene(graph)` from `src/animforge/compiler.py` behind `POST /compile` with
  body `{"graph": {...}}`. The studio runs `compileGraph(graph)` from
  `web/js/compose/compile.js`, which mirrors contract §7.4 rule for rule, so a graph
  compiles identically whether you press Compile in the browser or post it to the
  server. Neither path touches disk: compile is pure.
- Result shape: `{ok, scene, errors, warnings}`. Each error is
  `{node, message}` where `node` is the id of the offending node, or `null` when the
  problem belongs to the graph or the scene header rather than one node. Warnings are
  plain strings. `scene` is non-null only when `ok` is true, so a caller never has to
  guess how much of a broken scene is usable.
- What compile does, in order: validate the scene header ranges (size 8–8192, fps
  1–240, duration in (0, 3600]); turn every `shape.*` node into a layer, with `type`
  from the suffix, static geometry and style from `params`, `name` from
  `params.name` or the node id, and `z` defaulting to the node's position in the
  `nodes` array; attach tracks through `anim.track` nodes, or build an implicit track
  when keyframes wire straight to a shape; sort keyframes by `t`; resolve easing; drop
  empty tracks with a warning; and finally hand the assembled document to
  `animforge.scene.Scene` so engine-level complaints (bad colour, missing geometry)
  surface as compile errors instead of failing mid-render.
- Two behaviours worth knowing before you debug a graph. First, the compiler never
  reads `scene.output`: layers come from every `shape.*` node in node order, whether
  or not anything is wired to the output node, which is why an unconnected shape still
  renders. Second, animation nodes that reach no shape are warnings, not errors, so a
  valid compile can quietly ignore half your keyframes; read `warnings` before
  assuming the scene is what you meant.

### Compile rules that bite

Three rules account for most confusing compile results. All three are enforced in
`src/animforge/compiler.py` and mirrored by `web/js/compose/compile.js`.

**Easing attaches to the arriving keyframe.** A keyframe's `easing` describes the
segment that ends at that keyframe, not the one that leaves it. `sample_track` in
`src/animforge/scene.py` reads the easing off the later of the two keys it is
interpolating between. So in this compiled `tracks` entry the `back_out` springs the
motion from `t=0` into `t=0.6`, and the first keyframe's `"linear"` is inert — nothing
arrives at `t=0`:

```json
{
  "y": [
    {"t": 0.0, "value": 240, "easing": "linear"},
    {"t": 0.6, "value": 140, "easing": "back_out"}
  ]
}
```

Two consequences. Putting an easing on the first keyframe of a track does nothing;
put it on the second. And because the compiler fills in a default for every key that
omits one, the `"linear"` above may be the track's `easing` param rather than
something you typed: keyframe easing wins, then the parent track's easing, then
`linear`.

**Geometry must be static even when animated.** A layer's required geometry must be
present as a static property: `w` and `h` for a rect, `rx` and `ry` for an ellipse,
`points` for a polygon, `x1`, `y1`, `x2`, `y2` for a line. Tracks only override values
when sampling, and `Layer._validate_geometry` in `src/animforge/scene.py` checks the
static properties alone. A rect whose width is animated but which never declares `w`
fails compilation even though, at every sampled instant, the track supplies a width.
The compiler reports it as a scene-level error with no node attached, because the
failure comes from validating the finished document:

```json
{"node": null, "message": "scene is invalid: layer pulse: rect layer needs 'w'"}
```

The fix is always to keep the geometry params filled in with the value the shape
should have before or without animation.

**Duplicate properties are errors.** One layer cannot have two tracks for the same
property. The compiler keeps a set of property names per shape as it walks
attachments, and the second track to claim one is rejected with the track's node id:

```json
{"node": "trk2", "message": "property 'y' already has a track on this layer"}
```

Implicit tracks count too: a keyframe wired straight to a shape with
`property: "y"` and a separate `anim.track` for `y` on the same shape is the same
duplicate. This is deliberate, since two sources of truth for one property would make
the sampled value depend on attachment order. If you want extra motion on a property,
add keyframes to the existing track instead.

## Stage 2 — Code

Stage 2 is publishing. The scene JSON is the interchange format, and this stage hands
it to whatever will consume it: a generated client in another language, a snippet a
human pastes into a shell, or an agent following a recipe.

- The scene format is defined by `src/animforge/scene.py` and printed by
  `GET /schema`. It has `name`, `width`, `height`, `fps`, `duration`, `background`
  and a non-empty `layers` array. Each layer has a `type` (`rect`, `ellipse`,
  `polygon`, `line`), a `name`, a `z` paint order, its geometry and style, and an
  optional `tracks` map of `{"<property>": [{"t", "value", "easing"}, ...]}`. Shapes
  are `x`,`y` origin with rect and ellipse centred there. Animatable properties are
  `x y opacity rotation scale radius w h rx ry width x1 y1 x2 y2 color`. Easings are
  `linear`, `ease_in`, `ease_out`, `ease_in_out`, `cubic_in`, `cubic_out`,
  `cubic_in_out`, `expo_out`, `back_out`, `elastic_out`, `bounce_out`, `smoothstep`
  and `step` (contract §7.1).
- Generated clients follow contract §8.2 and §8.3: each of the 24 language modules exports a
  `client(opts)` that returns a complete, runnable file — imports, a health check
  against `GET /health`, a render call that posts the scene path to `POST /render`,
  and error handling with no placeholders — plus a `snippet(opts)` of five to twenty
  lines in the same language. `opts` is `{baseUrl, scenePath, format, quality, out}`.
  The studio also emits curl, Python, JavaScript, CLI and MCP-config snippets through
  `web/js/code/snippets.js`.
- The copy-paste contract for agents is four steps, and the most common mistake is
  jumping to step 4 with a graph:

1. Author or accept a block graph, or start from a scene you already have. The graph
   is the authoring document; the scene is the renderable one.
2. Compile it: `POST /compile` with `{"graph": {...}}`, and keep the `scene` field
   from the response. If `ok` is false, fix the nodes named in `errors` — do not try
   to salvage a partial scene, because there isn't one.
3. Write the scene to where the server can read it, or send it inline as `scene` on
   the next call. A `scene_path` is resolved by the server against its own working
   directory, not the caller's, so a relative path must exist on the rendering host
   relative to wherever the server was started.
4. Render with settings you chose deliberately: `POST /render` with
   `{"scene_path": "...", "quality": "draft", "format": "gif", "out": "..."}`.
   Optionally call `POST /estimate` or `POST /optimize_export` first to pick those
   settings against a size or time budget.

A whole round trip, compiled and rendered in one shell session, looks like this:

```bash
curl -s -X POST http://127.0.0.1:8770/compile \
  -H 'content-type: application/json' \
  -d '{"graph": '"$(cat pulse.graph.json)"'}' > compiled.json

python3 -c 'import json,sys; d=json.load(open("compiled.json"));
sys.exit(0 if d["ok"] else 1)' || { cat compiled.json; exit 1; }

python3 -c 'import json; json.dump(json.load(open("compiled.json"))["scene"],
open("pulse.scene.json","w"))'

curl -s -X POST http://127.0.0.1:8770/render \
  -H 'content-type: application/json' \
  -d '{"scene_path":"pulse.scene.json","quality":"draft","format":"gif",
       "out":"renders/pulse.gif"}'
```

The same capabilities are exposed as registry tools — `compile_scene_graph`,
`estimate_render`, `optimize_export` and `list_delivery_targets` — callable through
`POST /tools/<name>`, `animforge tool <name>` and MCP, so an agent that cannot write
files can still compile and price a render. The CLI offers the short path for a scene
that already exists: `animforge render examples/scenes/title_card.json --quality high
--format mp4 -o out/title.mp4`.

One trap deserves naming: `POST /render` takes a scene, not a graph. Both describe the
same canvas — a graph keeps its `name`, `width`, `height`, `fps` and `duration` under
`scene` — so the mistake is easy to make and the error is unhelpful — a graph handed to the renderer fails with
`scene needs a non-empty 'layers' list` because a graph has `nodes`, not `layers`.
Compile first, always.

## Stage 3 — Render

Stage 3 is cost and pixels. It resolves a quality preset, optionally adjusts it to fit
a delivery target, then renders frames and encodes them.

### Quality presets

Presets are defined in `src/animforge/quality.py` and listed by `GET /presets`. `scale`
multiplies the scene size at render time, `aa` is analytic edge anti-aliasing, `mb` is
motion-blur subframe samples and `shutter` is the fraction of the frame interval the
virtual shutter is open.

| Preset | Scale | AA | Blur samples | Shutter | Intent |
|---|---|---|---|---|---|
| `draft` | 0.5 | off | 1 | 0.5 | Half-res blocking pass |
| `preview` | 0.75 | on | 1 | 0.5 | Three-quarter res, clean edges |
| `standard` | 1.0 | on | 2 | 0.5 | Full res, light motion blur, the default |
| `high` | 1.0 | on | 4 | 0.5 | Full res, smooth motion blur |
| `ultra` | 2.0 | on | 8 | 0.5 | Supersampled, heavy blur, archival |

Cost per frame tracks `pixels × layers × blur samples`, which is exactly what the
presets trade against (`docs/ARCHITECTURE.md`). A render can override `scale`, `mb`,
`fps`, `crf` and `format`: `scale` and `mb`, like the preset's `shutter` and `aa`, pass
through `resolve_quality`, which clamps to a positive scale, at least one blur sample
and a shutter inside 0–1. `fps` and `crf` change the frame count and the bitrate
rather than the image, and are handled by the estimator and the encoder respectively.

### What an estimate tells you

`POST /estimate` takes `{scene|scene_path, quality, scale?, mb?, fps?, format?}` and
returns `{frames, width, height, pixels, work_units, estimated_seconds,
estimated_bytes}`. The arithmetic is in `src/animforge/optimize.py` and is entirely
heuristic:

- `frames` is `round(duration × fps)`, at least 1; `width`/`height` are the scene size
  times `scale`, so `pixels` equals their product.
- `work_units` is `frames × blur_samples × pixels/1e6 × (1 + 0.1 × layers)`, where
  `blur_samples` is `1 + (mb - 1) × shutter`. `estimated_seconds` is work units times
  0.02.
- `estimated_bytes` is `pixels × frames × bytes_per_pixel_frame`, with per-format
  constants in the module and CRF scaling of `2 ** ((reference_crf - crf) / 6)` for
  `mp4` and `webm` only. Formats without a CRF (`gif`, `mov`, `png`) ignore it.

Treat the numbers as a way to compare plans, not as a promise. A verification render
of the example in the next section estimated 552,960 bytes for a GIF and produced an
11,239-byte file, because flat colours compress far better than the per-pixel constant
assumes. The estimate is right about rankings and wrong about absolutes.

### Delivery targets

`GET /delivery` returns six opinionated starts. Each carries a format, a quality
preset, a width and frame-rate ceiling, a CRF where the format uses one, and notes:

| id | Label | Format | Quality | Max width | Max fps | CRF |
|---|---|---|---|---|---|---|
| `web` | Web player | `webm` | `preview` | 1280 | 30 | 32 |
| `social` | Social feed | `mp4` | `standard` | 1080 | 30 | 23 |
| `broadcast` | Broadcast master | `mov` | `high` | 1920 | 60 | none |
| `archive` | Archive | `mov` | `ultra` | 3840 | 60 | none |
| `mobile` | Mobile app | `mp4` | `draft` | 720 | 30 | 26 |
| `email` | Email | `gif` | `draft` | 600 | 15 | none |

A target is a ceiling, not a guarantee: `POST /optimize_export` with
`{scene|scene_path, target, max_mb?, max_seconds?, max_width?}` projects a scene onto
the target's limits and returns `{target, recommended, alternatives, estimate, notes}`.
`recommended` is a plan of `{quality, format, scale, fps, crf, mb}`, where `mb` here is
file size in decimal megabytes, not blur samples.

### The optimisation ladder

When the target's own defaults do not fit the constraints, the search degrades in a
fixed order, stated once in `_iter_candidates` so the notes can explain it: raise the
CRF first, then lower the frame rate, then shrink the render scale, and only then step
down to a cheaper quality preset. Concretely, quality steps down through
`ultra → high → standard → preview → draft`; CRF tries the target's value then offsets
of 4, 8 and 12 capped at 51; frame rates descend from the scene rate capped by the
target, then 24, 15, 12, 10, 8, 6; and scale multiplies by 0.85 per step down to a
floor of 0.25. Candidates are generated highest fidelity first, so the first one that
fits the budget wins and everything cheaper becomes an `alternatives` entry with a
label and a sentence saying what it trades. If nothing fits, the smallest plan is
returned with a note saying so rather than a silent failure.

### From frames to a file

`POST /render` takes `{scene|scene_path, quality, backend, format, out, fps, crf,
scale, mb, jobs}` and hands it to `run_render` in `src/animforge/pipeline.py`, which
resolves quality, renders frames through `renderer.py` on a backend from
`backends.py`, and pipes them into the encoder chosen by `exporters.py`. `GET
/encoders` reports each format's availability and, when one is missing, the reason —
usually ffmpeg lacking the codec — so an unavailable format is a fact to check rather
than an error to discover mid-render. `jobs` above one renders frames in parallel to
temporary PNGs and replays them from disk, because out-of-order parallel writes cannot
stream into a single encoder pipe.

The response reports `path`, `frames`, `bytes`, `scene`, `quality`, `scale`,
`motion_blur`, `backend`, `width`, `height`, `fps` and `elapsed_seconds`. `width` and
`height` are the output raster, so a `draft` render of a 640×360 scene comes back at
320×180. `elapsed_seconds` is wall-clock and varies by machine; the rest are
reproducible for a given scene and settings.

## Worked example: one keyframe to a GIF

This walk follows a single keyframe from a block to an encoded GIF. Every JSON
document below was compiled, estimated and rendered while writing this guide, and the
numbers are from that run.

### 1. The block graph

A 640×360, one-second pulse: a rounded rect that drops from `y = 240` to `y = 140`
and springs into place. The keyframe at `t = 0.6` carries the easing, because easing
belongs to the keyframe being arrived at.

```json
{
  "version": 1,
  "scene": {
    "name": "pulse",
    "width": 640,
    "height": 360,
    "fps": 30,
    "duration": 1,
    "background": "#0b0f14"
  },
  "nodes": [
    {
      "id": "kf0",
      "type": "anim.keyframe",
      "x": 0,
      "y": 0,
      "params": {"property": "y", "t": 0, "value": 240}
    },
    {
      "id": "kf1",
      "type": "anim.keyframe",
      "x": 0,
      "y": 80,
      "params": {"property": "y", "t": 0.6, "value": 140, "easing": "back_out"}
    },
    {
      "id": "trk",
      "type": "anim.track",
      "x": 200,
      "y": 40,
      "params": {"property": "y", "easing": "linear"}
    },
    {
      "id": "shape",
      "type": "shape.rect",
      "x": 400,
      "y": 40,
      "params": {
        "name": "pulse",
        "x": 320,
        "y": 200,
        "w": 120,
        "h": 120,
        "radius": 16,
        "color": "#3ddc97",
        "z": 0
      }
    },
    {"id": "out", "type": "scene.output", "x": 600, "y": 40, "params": {}}
  ],
  "edges": [
    {"id": "e1", "from": "kf0", "fromPort": "out", "to": "trk", "toPort": "keyframes"},
    {"id": "e2", "from": "kf1", "fromPort": "out", "to": "trk", "toPort": "keyframes"},
    {"id": "e3", "from": "trk", "fromPort": "out", "to": "shape", "toPort": "keyframes"},
    {"id": "e4", "from": "shape", "fromPort": "out", "to": "out", "toPort": "layers"}
  ]
}
```

The node coordinates (`"x": 400, "y": 40`) place the block on the canvas and never
reach the compiler. The `scene.output` node and edge `e4` are not read either; they
exist so the graph looks like a finished document in the editor.

### 2. Compile

`POST /compile` with `{"graph": <the document above>}` returns `ok: true`, no warnings,
and this scene. Note the two changes the compiler made to the track: the first
keyframe gained `"easing": "linear"` from the track default, and `z` came back as a
float.

```json
{
  "name": "pulse",
  "width": 640,
  "height": 360,
  "fps": 30,
  "duration": 1,
  "background": "#0b0f14",
  "layers": [
    {
      "type": "rect",
      "name": "pulse",
      "z": 0.0,
      "x": 320,
      "y": 200,
      "w": 120,
      "h": 120,
      "radius": 16,
      "color": "#3ddc97",
      "tracks": {
        "y": [
          {"t": 0.0, "value": 240, "easing": "linear"},
          {"t": 0.6, "value": 140, "easing": "back_out"}
        ]
      }
    }
  ]
}
```

The block is now data: a layer with static geometry, and one track whose keys are
sorted by time. This document is the interchange format, so from here nothing needs to
know about nodes or edges.

### 3. What the keyframe does

Sampling that track with `sample_track` shows the arriving easing at work. `back_out`
overshoots, so the rect passes its destination and settles back rather than easing
into it:

| t (s) | sampled y | note |
|---|---|---|
| 0.0 | 240 | start, first keyframe |
| 0.15 | 158.259 | most of the distance in the first quarter |
| 0.3 | 131.23 | halfway in time, already past the target of 140 |
| 0.45 | 133.586 | settling back toward 140 |
| 0.6 | 140 | final keyframe |

At `t = 0.3` the local progress is 0.5 and `back_out(0.5)` is 1.087697, so the value
is `240 + (140 − 240) × 1.087697 = 131.23`. Put `back_out` on the keyframe at `t = 0`
instead and the in-between values become a plain linear ramp, because the easing
would be attached to a segment that does not exist.

### 4. Estimate

`POST /estimate` with `{"scene": <above>, "quality": "draft", "format": "gif"}`
returns the cost before any pixels are made:

```json
{
  "frames": 30,
  "width": 320,
  "height": 180,
  "pixels": 57600,
  "work_units": 1.9008,
  "estimated_seconds": 0.038016,
  "estimated_bytes": 552960
}
```

Thirty frames at 30 fps for one second, halved in each dimension by the `draft` scale,
one layer, no motion blur (one sample). The byte figure is the heuristic discussed
above; the real file is much smaller because the scene is flat colour.

### 5. Render

`POST /render` with the scene path and the settings the estimate was priced at:

```json
{
  "scene_path": "pulse.scene.json",
  "quality": "draft",
  "format": "gif",
  "out": "renders/pulse.gif"
}
```

Both paths are resolved against the server's working directory, so the scene has to
sit where the server was started.

The response, with `elapsed_seconds` omitted because it varies by machine:

```json
{
  "path": "renders/pulse.gif",
  "frames": 30,
  "bytes": 11239,
  "scene": "pulse",
  "quality": "draft",
  "scale": 0.5,
  "motion_blur": 1,
  "backend": "cpu",
  "width": 320,
  "height": 180,
  "fps": 30.0
}
```

`pipeline.py` resolved `draft` to scale 0.5 with one blur sample, rendered thirty
`320×180` frames on the CPU backend, and `GifEncoder` wrote them as a `GIF89a` file.
The frame count is the same number the estimate predicted; the byte count is not, and
that gap is the honest limit of a heuristic that cannot see how compressible your
scene is.

From block to file, four documents changed hands: the graph, the scene, the estimate
and the render result. Only the scene mattered to more than one stage.
