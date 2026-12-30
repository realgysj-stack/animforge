# Web Studio Guide

AnimForge Studio is the browser front end for the animation engine. It has three stages
that share one document state: **Compose** builds a motion design as a block graph,
**Code** turns the resulting scene into a runnable REST client in 24 languages, and
**Render** exports it with cost estimates, delivery targets and a job queue.

This guide is for people using the studio and for developers extending it. The normative
interface spec is [docs/WEB_CONTRACT.md](WEB_CONTRACT.md); where this guide and the
contract disagree, the contract wins.

## Starting the studio

```bash
pip install -e .
animforge web
```

`animforge web` starts the REST server and serves the studio from the same origin, so the
browser talks only to the AnimForge API it was built against. The default bind is
`127.0.0.1:8770`; the command prints the studio URL and opens a tab unless you pass
`--no-browser`.

```bash
animforge web --host 0.0.0.0 --port 9000 --no-browser
```

Options, as accepted by the `web` subcommand:

| Option | Default | Effect |
|---|---|---|
| `--host` | `127.0.0.1` | Interface the server binds to |
| `--port` | `8770` | TCP port for the API and the studio |
| `--no-browser` | off | Do not open a browser tab |

Open `http://127.0.0.1:8770/`. The studio is plain ES modules and CSS: no build step, no
bundler, no CDN, no runtime dependencies beyond the API on the same origin. The Python
side that serves it lives in `src/animforge/webapp.py` and the routes in
`src/animforge/server.py`.

Requirements are Python 3.9+, `numpy` and `pillow`. Optional extras change what the
studio can do, not whether it starts:

- `ffmpeg` on `PATH` unlocks MP4, WebM and ProRes export. GIF, APNG and PNG sequences
  work without it.
- A CUDA-capable CuPy (or the torch shim) unlocks the GPU backend. Without one the
  engine runs on CPU.

## The shell

Every stage loads inside a common shell built by `web/js/app.js`.

### Header and stage navigation

The header carries the AnimForge brand, the stage navigation, a spacer, the API status
indicator and a slot for stage-level actions. The stage nav holds three buttons:
**Compose**, **Code**, **Render**. The active button carries `aria-current="page"` and the
`stage-nav__btn--active` class, and the body gets `data-route` with the active route id.

Routes are hash routes: `#/compose`, `#/code`, `#/render`. Loading a URL with a valid
hash opens that stage; anything else falls back to Compose. Switching stages unmounts the
previous stage and mounts the new one, but the shared store keeps the scene, graph,
selection and render settings, so work is never lost by navigating. A skip link jumps to
the main landmark.

### API status

The status pill polls `GET /health` on load and every 15 seconds. It shows one of:

- `API <version>` with the online styling when health succeeds and reports a version,
- `API online` when health succeeds without a version,
- `API offline` when the request cannot reach the server,
- `API error` when the server answers with an HTTP error.

The tooltip explains that the API is reachable, or tells you to start it with
`animforge web`. Compose and Code keep working while the API is down, because graph
compilation and scene validation run in the browser. Render, the delivery targets and the
format table need the server; the estimate falls back to a local calculation when the
server is unreachable.

### Layout

The stages use the layout containers from section 13 of the contract, styled by
`web/styles/*.css`.

- **Compose**: toolbar across the top; palette, graph canvas and inspector in three
  columns; the preview band spans the width above the timeline; the timeline sits at the
  bottom.
- **Code**: toolbar across the top; language sidebar, editor and output/validation panel
  in three columns; status bar at the bottom.
- **Render**: toolbar across the top; settings rail, work column and side rail; history
  band at the bottom.

Below 1100px the compose inspector collapses under the graph and the render side column
stacks; below 820px every stage becomes a single column and the timeline scrolls.

## Stage 1: Compose

Compose is a visual block graph. Shapes, animation tracks, keyframes and the scene output
node live on an infinite canvas; you wire them port to port, and the graph is compiled
into scene JSON as you work.

### Canvas navigation

The canvas supports several ways to move around:

- Drag the background to pan. Hold **Space** while dragging to pan from anywhere,
  including over a node.
- Scroll to zoom between 25% and 200%, anchored on the cursor.
- Use the canvas HUD buttons for zoom in, zoom out and **Fit**, which frames the whole
  graph.
- Select nodes by clicking; **Shift+click** adds to the selection, and **Escape** clears
  it. Drag a selected node to move it (the whole selection moves together).

Nodes are DOM elements over an SVG edge layer, so text stays crisp and edges are real
bezier paths.

### Adding nodes

The palette on the left lists the node catalog in three groups, Shapes, Animation and
Output: shapes (`shape.rect`, `shape.ellipse`, `shape.polygon`, `shape.line`), animation
(`anim.track`, `anim.keyframe`) and the scene output (`scene.output`). Each entry shows
its label and a short description.

Click a palette entry, or focus it and press **Enter**, to add that node. New nodes are
placed on a grid pattern near the top-left of the graph, so a run of adds does not stack
on one spot. The palette filter narrows the list by text.

### Wiring keyframes to shapes

Connections are made by dragging from one port to another; the canvas shows a preview
edge while you drag and creates the edge when you release over a compatible port. Outputs
connect to inputs only, and a node cannot connect to itself.

There are two wiring styles, and they compile to the same scene model:

1. **Direct.** Drag a keyframe's `out` port onto a shape's `keyframes` input. Keyframes
   attached straight to a shape form an implicit track, grouped by the keyframe's
   `property`. This is the shortest path for a one-property accent.
2. **Through a track.** Drag keyframes into an `anim.track` node's `keyframes` input,
   then drag the track's `out` port onto the shape's `keyframes` input. The track owns
   the animated property, and every keyframe under it either matches that property or
   omits `property` to inherit it.

The compiler enforces the rules that make this unambiguous: a keyframe under a track
cannot declare a different property, two tracks cannot produce the same property on the
same layer, keyframes need a numeric `t` and a `value`, a track needs at least one
keyframe, and every easing name must be known. Disconnected keyframes and tracks are
warnings rather than errors.

The `scene.output` node collects layers through its `layers` input; it has no output
port. Scene metadata (name, width, height, fps, duration, background) comes from the
graph's scene block, validated with the engine's ranges: size 8 to 8192, fps 1 to 240,
duration greater than 0 and at most 3600 seconds.

### The inspector

Selecting a node fills the inspector on the right with typed fields generated from the
node catalog: number and int fields, text, colour pickers, enum selects, booleans and
point editors, with min, max, step, label and help text where the catalog provides them.
Fields are grouped into general, transform, geometry, style and timing sections, and
empty groups are skipped.

Edits write through the graph helpers and announce a `graph:change`, so the canvas, the
preview and the compiler all see the change. Deleting a node from the inspector also
removes the edges that referenced it.

### Timeline and keyframes

The timeline below the preview lists one lane per layer property, with a keyframe diamond
for each key on the track. It is the fastest way to retime animation:

- Drag anywhere on the ruler, or drag the playhead itself, to scrub. The preview redraws
  the compiled scene at the playhead time.
- Drag a keyframe diamond horizontally to change that keyframe's `t`. The move is clamped
  to the scene duration and snapped to three decimals.
- Use the `+` and `−` buttons to zoom the time axis; **Ctrl/Cmd+wheel** zooms around the
  pointer, and **Shift+wheel** scrolls horizontally.
- With the playhead focused, **Left/Right** move one frame, **Shift+Left/Right** move ten
  frames, and **Home/End** jump to the start and end.

Keyframe values, times and easings are also editable as fields on `anim.keyframe` nodes
through the inspector, which is the precise route when you know the numbers. Times are in
seconds along the scene timeline, and easing names are drawn from the engine's fixed list:
`linear`, `ease_in`, `ease_out`, `ease_in_out`, `cubic_in`, `cubic_out`, `cubic_in_out`,
`expo_out`, `back_out`, `elastic_out`, `bounce_out`, `smoothstep`, `step`.

### Compiling and reading errors

Compilation is local. `web/js/compose/compile.js` mirrors the Python compiler rule for
rule, so a graph that compiles in the studio compiles identically on the server. The
stage compiles on every committed graph change after a short debounce, and the
**Compile** button (`#af-compose-run`) forces a compile immediately.

A successful compile updates the status line with the layer count, duration and any
warning count, and feeds the preview and timeline. A failed compile puts a red status in
the toolbar and lists every error under the preview, each prefixed with the node id that
caused it, for example a message about `n2` needing a numeric `t`. Fix the node the error
names; the next change recompiles automatically. Warnings do not block the compile, but a track
with no keyframes is dropped, so treat that warning as a real omission.

### Import and export

The toolbar provides:

- **Import** (`#af-compose-import`) opens a `.json` file picker. The file may be a block
  graph or a scene document; a scene is converted to an equivalent graph, so hand-written
  scene JSON can be opened visually. A file that is neither is rejected with a status
  message rather than a partial load.
- **Export** (`#af-compose-export`) downloads the current block graph as
  `animforge-graph.json`.
- **Examples** opens a menu of bundled graphs: Title card, Spinner and Bar chart. Loading
  one replaces the current graph and status line.

Graph JSON is the editable form; scene JSON is the engine form. Exporting the graph keeps
node ids and canvas positions, which are never compiled. To get scene JSON, use the
Scene JSON mode of the Code stage.

## Stage 2: Code

Code turns the current scene into source you can drop into a project. It has three modes,
chosen from tabs in the toolbar.

### The three modes

| Mode | Tab label | What it shows |
|---|---|---|
| `client` | REST client | A complete, runnable REST client for the selected language: imports, a health check, a `POST /render` call with the scene path, and error handling |
| `snippet` | Snippet | A short excerpt in the same language, 5 to 20 lines, for embedding in existing code |
| `scene` | Scene JSON | The scene document itself in a JSON editor that validates as you type |

Client and snippet source are generated from the shared scene and the current render
settings. The generated client targets `POST /render`, uses `http://127.0.0.1:8770` as
its base URL unless the studio was given an API base with `window.ANIMFORGE_API`,
uses `scene.json` as the scene path, and takes format, quality preset and output path from
the render settings. Nothing is a placeholder: every language ships a full client.

### Languages

All 24 languages are listed in the left sidebar, grouped by family, with a filter box.
The toolbar language menu offers the same set.

| # | Language | Extension | Family |
|---|---|---|---|
| 1 | Bash | `.sh` | scripting |
| 2 | C | `.c` | systems |
| 3 | C# | `.cs` | dotnet |
| 4 | C++ | `.cpp` | systems |
| 5 | Dart | `.dart` | web |
| 6 | Elixir | `.ex` | functional |
| 7 | Go | `.go` | systems |
| 8 | Haskell | `.hs` | functional |
| 9 | Java | `.java` | jvm |
| 10 | JavaScript | `.js` | web |
| 11 | Julia | `.jl` | data |
| 12 | Kotlin | `.kt` | jvm |
| 13 | Lua | `.lua` | scripting |
| 14 | Perl | `.pl` | scripting |
| 15 | PHP | `.php` | web |
| 16 | PowerShell | `.ps1` | scripting |
| 17 | Python | `.py` | scripting |
| 18 | R | `.r` | data |
| 19 | Ruby | `.rb` | scripting |
| 20 | Rust | `.rs` | systems |
| 21 | Scala | `.scala` | jvm |
| 22 | Swift | `.swift` | systems |
| 23 | TypeScript | `.ts` | web |
| 24 | Zig | `.zig` | systems |

Each language module is loaded on demand, so opening the stage does not fetch two dozen
generators. Choosing a language keeps the current scene; picking one while in Scene JSON
mode switches back to generated code, because a language choice asks for a client. A
language that fails to load reports the failure instead of showing stale source.

### Editor

The editor is a textarea over a highlighted `<pre>` with line numbers, driven by the
tokenizer for the selected language. **Tab** inserts two spaces, and the usual selection,
copy and paste behaviour is preserved. Long lines scroll horizontally inside the editor
rather than widening the panel.

### Copy and download

**Copy** puts the current source on the clipboard and confirms with a toast. If the
browser blocks clipboard access, the studio selects the source and tells you to press
your copy shortcut.

**Download** saves the current source as a file. The names follow the mode:

- `animforge-client.<ext>` for a REST client,
- `animforge-snippet.<ext>` for a snippet,
- `scene.json` for Scene JSON mode.

The extension comes from the language registry, so TypeScript downloads as `.ts` and
PowerShell as `.ps1`.

### Scene JSON validation

Scene mode replaces the generated source with the scene document. The editor validates
as you type, in two passes:

1. **Syntax.** Invalid JSON is reported with the line number, and no scene is published.
2. **Rules.** Valid JSON is checked against the scene schema, and every failure is listed
   with its path, for example `duration` or `width`. A blank editor is treated as a
   starting point, not an error.

Valid JSON is published to the shared state even when rule errors remain, so you can keep
editing while other panels see your work; the status bar carries the verdict. When the
scene is valid, the status reads `Valid` and later stages use the edited scene. This is
the mode to use for hand-tuning values the graph does not expose, and for copying scene
JSON out to the CLI or an HTTP request.

## Stage 3: Render

Render is the advanced export stage. It posts the current scene to `POST /render` with
the settings on screen and tracks the result.

### Presets versus overrides

The quality preset is the base decision. Each preset fixes a resolution scale, whether
anti-aliasing is on, and how many motion-blur samples each frame gets:

| Preset | Scale | Anti-aliasing | Motion blur samples |
|---|---|---|---|
| `draft` | 0.5 | off | 1 |
| `preview` | 0.75 | on | 1 |
| `standard` | 1.0 | on | 2 |
| `high` | 1.0 | on | 4 |
| `ultra` | 2.0 | on | 8 |

The overrides are optional and win over the preset where they apply:

- **Scale** replaces the preset's resolution scale.
- **MB** (motion blur samples) replaces the preset's sample count; 1 disables motion blur.
- **CRF** sets the encoder's compression quality, overriding the encoder default.
- **FPS** overrides the scene's frame rate for this render.
- **Jobs** sets how many worker threads render frames in parallel.
- **Out** sets the output path.

Leave an override blank to inherit the preset or encoder default rather than forcing a
zero into the request. Format and backend are separate choices: the format table shows
every encoder the server reports, with availability and the reason when an encoder cannot
run (for example `ffmpeg not found on PATH`), and the backend selector offers `auto`, `cpu`
and `gpu`.

### Reading the estimate

The estimate panel asks `POST /estimate` for the current scene and settings and shows six
figures:

- **Frames**: total frames at the effective frame rate and duration.
- **Output size**: output width by height in pixels, after the preset scale and any scale
  override.
- **Megapixels**: the per-frame pixel count in megapixels.
- **Blur samples**: the motion-blur sample count in effect, which drives render cost.
- **Est. time**: the predicted render time, formatted as seconds or minutes and seconds.
- **Est. size**: the predicted file size, formatted with unit suffixes.

The panel states that these numbers are heuristics derived from scene size and render
settings, not guarantees, so treat them as a way to compare settings rather than a
promise. The panel refreshes when the scene or the render settings change. If the network
request cannot reach the server it falls back to a local calculation and marks the result
with an `offline estimate` badge; that fallback is still an estimate. A server that
answers with an error is reported as an error with a retry button instead of falling
back.

### Delivery targets

The delivery target cards come from `GET /delivery` and cover six destinations:

| Id | Label | Format | Quality | Max width | Max fps |
|---|---|---|---|---|---|
| `web` | Web player | webm | preview | 1280 | 30 |
| `social` | Social feed | mp4 | standard | 1080 | 30 |
| `broadcast` | Broadcast master | mov | high | 1920 | 60 |
| `archive` | Archive | mov | ultra | 3840 | 60 |
| `mobile` | Mobile app | mp4 | draft | 720 | 30 |
| `email` | Email | gif | draft | 600 | 15 |

Each card shows its label, format badge, description, quality and resolution and
frame-rate ceilings, plus notes; the notes explain the trade-off, such as why social
uploads should ship a slightly higher bitrate or why GIF suits email. Selecting a card makes it the active
target, which the advisor and the copied request use. The cards render whatever the
server returns from `GET /delivery`, so a server with different targets shows different
values.

### Applying an advisor recommendation

With a target selected, the advisor calls `POST /optimize_export` with optional
constraints: a maximum file size in decimal megabytes, a maximum estimated render time in
seconds, and a maximum output width. It returns:

- a **recommended** plan with quality, format, scale, fps, CRF and target size in MB,
- two or three **alternatives** that also fit the constraints, or that come closest when
  nothing fits,
- the **estimate** for the recommendation,
- **notes** explaining each step, including when the quality preset had to be stepped
  down to cut cost.

The panel lists the recommendation first, then the alternatives, with the reason each one
was chosen. **Apply** writes the recommendation into the render settings, so the next
estimate and render use the plan. Applying does not start a render, and it does not edit
the scene; frame rate is a render override.

If no plan fits the constraints, the advisor says so and recommends the cheapest plan it
can offer. Loosen the size or time budget, or lower the target width, and refresh.

### Queue and cancelling

Rendering goes through a serial queue: exactly one job runs at a time, and further jobs
wait as `queued`. Job statuses are `queued`, `running`, `done`, `error` and `cancelled`.
The toolbar badge summarises how many jobs are queued and running, and the queue list
shows each job with its scene, settings and status.

**Render** (`#af-render-start`) enqueues the current scene and settings. Because the REST
render call is synchronous, a job is `running` from the moment it is posted until the
response arrives; progress is a coarse indicator of that request's lifecycle, not a
frame-by-frame feed from the server.

**Cancel** (`#af-render-cancel`) behaves differently by state:

- A `queued` job is cancelled immediately and never starts.
- A `running` job is marked `cancelled` and the browser aborts its request on a
  best-effort basis. The server may not notice in time, so a cancelled render can still
  finish and write its file. Check the output path before assuming nothing was produced.

Finished jobs stay in the in-memory history with their settings, and any job can be
turned into a human-readable report with rows and plain text, which downloads from the
browser.

### Where files are written

Rendering happens on the server, not in the browser. If **Out** is set, the server writes
to that path; when it is blank the server picks a default: a file named after the scene
inside a `renders/` directory relative to the server's working directory, with the
encoder's extension (a PNG sequence gets a frame directory instead).

The response includes the written path, and the studio shows it in the job and the
report. The browser cannot download that file for you: the studio serves the static
front end and the JSON API, and there is no route that exposes render outputs. To collect
the file, open the path on the machine that ran `animforge web`, or render to a location
your own tooling can reach. Downloads from the studio are limited to things it generates
in the browser, such as the graph JSON, generated source and render reports.

## Keyboard shortcuts

Chords use `mod` for Command on macOS and Control elsewhere, as the keymap grammar in
`web/js/core/keys.js` defines it. Most shortcuts are suppressed while typing in an
input, textarea or select; Compose's compile shortcut is explicitly allowed in inputs,
while the stage-switch digits are not.

| Shortcut | Where | Action |
|---|---|---|
| `1`, `2`, `3` | Global | Switch to Compose, Code, Render |
| `mod+Enter` | Compose | Compile the graph |
| `mod+Z` | Compose | Undo |
| `mod+Shift+Z` | Compose | Redo |
| `Space` (hold) + drag | Compose canvas | Pan from anywhere |
| Wheel | Compose canvas | Zoom around the cursor, 25% to 200% |
| `Shift` + click | Compose canvas | Add a node to the selection |
| `Delete` or `Backspace` | Compose canvas | Delete selected nodes |
| `Escape` | Compose canvas | Clear the selection |
| `Left` / `Right` | Compose timeline | Move the playhead one frame |
| `Shift+Left` / `Shift+Right` | Compose timeline | Move the playhead ten frames |
| `Home` / `End` | Compose timeline | Jump to the start or end |
| `Ctrl/Cmd` + wheel | Compose timeline | Zoom the time axis |
| `Shift` + wheel | Compose timeline | Scroll the timeline horizontally |
| `Tab` | Code editor | Insert two spaces |
| `mod+Enter` | Code | Download the current source |

The canvas HUD's zoom and fit controls, the timeline's `+` and `−` buttons and the
toolbar buttons mirror most of these actions for pointer and touch use.

## State and event model

Contributors can treat the studio as one store plus one event bus. Modules import what
they need; nothing hangs off `window` except the optional `window.ANIMFORGE_API` base URL
string.

### Store

`web/js/core/store.js` holds the whole document:

```js
{
  route: 'compose' | 'code' | 'render',
  scene: { ...AnimForge scene JSON... },
  graph: { version: 1, scene, nodes, edges },
  selection: { nodeId, layerName },
  playhead: { time, playing },
  code: { lang, mode, source },
  render: { preset, format, backend, scale, mb, crf, fps, jobs, out, target },
  server: { online, version, backends, encoders, presets, delivery, blocks },
  ui: { zoom, panX, panY, tool, composeTab }
}
```

`setState(patch)` shallow-merges and emits `state:change` with `{state, patch}`;
`setPath(path, value)` writes a dotted path and emits the same event; `select(path)` reads
one; `subscribe(fn)` calls back on every change and returns an unsubscribe. Stages write
only the slices they own, which is what lets a scene composed in Compose appear in Code
and Render without an explicit hand-off.

### Bus events

`web/js/core/bus.js` provides `on`, `once`, `off` and `emit`; `on` returns an
unsubscribe function. The contract events are:

| Event | Payload |
|---|---|
| `state:change` | `{state, patch}` |
| `scene:change` | scene |
| `graph:change` | graph |
| `selection:change` | selection |
| `playhead:change` | playhead |
| `route:change` | route |
| `server:status` | server |
| `render:queued` | job |
| `render:progress` | job |
| `render:done` | job |
| `render:error` | job |
| `toast` | `{kind, message}` |
| `compile:done` | `{ok, scene, errors, warnings}` |
| `code:change` | `{lang, source}` |

Stages also coordinate with module-scoped events that are not part of the global
contract, such as `palette:add` from the palette, `compose:compile` from the compose
toolbar, and `render:start` and `render:cancel` from the render toolbar. Treat those as
internal to a stage: subscribe to them only from the module that owns the workflow, and
prefer the contract events for anything crossing a stage boundary.

### Stage lifecycle

Each stage module exports `mount(root)` and returns `{unmount}`. `mount` builds its DOM
inside the section it is given, subscribes to the bus and starts its timers, observers and
submodules; `unmount` removes the DOM, unsubscribes, stops timers and disposes its
submodules. The shell calls `unmount()` on the outgoing stage before mounting the next
one, so a stage must not assume its DOM survives a route change. State that must survive
lives in the store, not in module closures.

Errors thrown while a stage mounts are caught by the shell, which shows a stage error with
a retry button instead of a blank page.

## Troubleshooting

### The header says "API offline"

The browser cannot reach `GET /health`, so the server-backed panels (render, delivery
targets, format table) are unavailable; the estimate falls back to its local
calculation. Start the API with `animforge web` in the repository root and reload. If the studio is hosted separately from the API, set
`window.ANIMFORGE_API` to the API base URL before `js/app.js` loads; it is the only global
the studio reads. If the header says "API error" instead, the server answered with a
failure code: the API response carries the error message, and the server's terminal shows
the request that failed.

Compose still compiles and Code still validates while the API is down, because both run
in the browser, and the estimate panel falls back to a local calculation. Render will
queue a job and fail it with the server's error, so fix the connection first.

### "GPU unavailable" or the GPU backend fails

`GET /backends` reports each backend with an availability flag and a reason. On `auto`
the engine tries the GPU and falls back to CPU, so renders still work; choosing `gpu`
explicitly fails when no CUDA runtime is importable. Install the CuPy wheel that matches
your driver, for example `pip install cupy-cuda12x`, then restart `animforge web` so a
fresh server process picks up the runtime, and check the backend report again. The probe
runs inside that process, so the install must be visible to the interpreter and on its
`PATH` where relevant.

### MP4, WebM or ProRes are unavailable

Those encoders shell out to `ffmpeg`. The format table shows the exact reason, usually
`ffmpeg not found on PATH` or a missing codec. Install `ffmpeg`, make sure it is on the
`PATH` of the process running `animforge web`, and restart the server. GIF, APNG and PNG
sequences encode in Python and work without ffmpeg, so they are a useful fallback for a
preview.

### A render is taking far too long

Check the estimate before starting: the frame count and per-frame cost are what the engine
is committing to, and motion-blur samples multiply that cost. Then, in rough order of
effect:

- Drop to `preview` or `draft`, which cut the resolution scale and blur samples.
- Lower the scale override or the frame rate; both reduce per-frame work.
- Pick a delivery target with a resolution and frame-rate ceiling instead of rendering at
  full size, or cap it with a maximum width in the advisor.
- Shorten the scene, or split it into segments rendered separately.
- Raise **Jobs** to parallelise frames across worker threads. This trades memory for wall
  time, and the queue still runs one job at a time.

Very large renders can exhaust memory before they exhaust patience. If the server returns
an allocation error, reduce scale, blur samples or output width rather than retrying the
same settings. Cancelling in the browser does not guarantee the server stops, so expect a
cancelled job to possibly finish and write a file.

## File map

The studio is one file per module. Paths are relative to the repository root.

| Path | Role |
|---|---|
| `web/index.html` | Root document: header, stage sections, toast and modal roots |
| `web/js/app.js` | Shell: nav, hash routing, stage mounting, API status polling |
| `web/js/core/bus.js` | Event bus used for cross-module signals |
| `web/js/core/store.js` | Document store and `state:change` |
| `web/js/core/api.js` | HTTP client, `ApiError`, endpoint helpers |
| `web/js/core/dom.js` | Element helpers used instead of `innerHTML` for user data |
| `web/js/core/format.js` | Number, byte, duration and percent formatting |
| `web/js/core/keys.js` | Keymap grammar and `install(map)` |
| `web/js/core/icons.js` | Inline SVG icon set |
| `web/js/ui/` | Reusable components: tabs, toast, modal, field, slider, table, sparkline, tooltip, empty, menu, tree, split |
| `web/js/compose/stage.js` | Compose stage composition and compile scheduling |
| `web/js/compose/toolbar.js` | Compile, import, export, examples, graph stats |
| `web/js/compose/palette.js` | Node palette and add events |
| `web/js/compose/editor.js` | Canvas: pan, zoom, node drag, selection, port wiring |
| `web/js/compose/edges.js` | SVG bezier edge rendering |
| `web/js/compose/node-types.js` | Node catalog mirrored from the server |
| `web/js/compose/inspector.js` | Generated parameter fields for the selected node |
| `web/js/compose/graph.js` | Pure graph operations |
| `web/js/compose/compile.js` | Browser compiler mirroring the Python rules |
| `web/js/compose/preview.js` | Canvas 2D preview sampling tracks at the playhead |
| `web/js/compose/timeline.js` | Ruler, lanes, playhead, scrubbing and retiming |
| `web/js/compose/tracks.js` | Track extraction and keyframe helpers |
| `web/js/compose/keyframes.js` | Per-track keyframe editor |
| `web/js/compose/history.js` | Undo and redo snapshots |
| `web/js/compose/scene-io.js` | Graph and scene conversion, file download and read, examples |
| `web/js/compose/gizmo.js`, `hit-test.js` | Transform handles and geometry picking |
| `web/js/code/stage.js` | Code stage composition and source lifecycle |
| `web/js/code/toolbar.js` | Mode tabs, language menu, actions |
| `web/js/code/editor.js` | Highlighted editor with line numbers |
| `web/js/code/highlight.js` | Tokenizer and HTML rendering |
| `web/js/code/registry.js` | The 24 languages and lazy module loading |
| `web/js/code/langs/<id>.js` | One generator per language: `client()` and `snippet()` |
| `web/js/code/snippets.js` | curl, Python, JS, MCP, CLI and scene snippets |
| `web/js/code/json-editor.js` | JSON editor used by Scene JSON mode |
| `web/js/code/validate.js` | Scene rule checks with paths |
| `web/js/render/stage.js` | Render stage composition |
| `web/js/render/toolbar.js` | Start, cancel, queue summary |
| `web/js/render/settings.js` | Settings form and validation |
| `web/js/render/estimate.js` | Estimate panel with local fallback |
| `web/js/render/queue.js` | Serial job queue |
| `web/js/render/progress.js` | Job progress display |
| `web/js/render/optimize.js` | Advisor recommendation and Apply |
| `web/js/render/targets.js` | Delivery target cards |
| `web/js/render/formats.js` | Encoder availability table |
| `web/js/render/report.js` | Render report rows and download |
| `web/js/render/history.js` | Recent renders kept in memory |
| `web/styles/` | Tokens, base, layout, components and one stylesheet per stage |
| `src/animforge/webapp.py` | Static file resolution and content types for the studio |
| `src/animforge/server.py` | HTTP routes, including the studio and the JSON API |
| `src/animforge/cli.py` | The `animforge web` command |

For module signatures, data shapes and endpoint payloads, read
[docs/WEB_CONTRACT.md](WEB_CONTRACT.md). For the engine side, see
[docs/ARCHITECTURE.md](ARCHITECTURE.md); for the command line, see
[the README](../README.md).
