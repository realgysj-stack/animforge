# AnimForge

AnimForge is a headless animation renderer for motion graphics, with a browser studio
built on top of it. Scenes are plain JSON; rendering is deterministic and runs on CPU
with numpy or on a GPU through CuPy. The studio puts the whole workflow in one place:
compose a motion design as a visual block graph, read the runnable REST client for it in
any of 24 languages, then export with size and time estimates, per-target optimisation
and a render queue. The same engine is reachable from a shell, an HTTP request, an MCP
client or an AI agent, so nothing you build in the browser is locked to the browser.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
[![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-blue.svg)](pyproject.toml)
[![Version 0.3.0](https://img.shields.io/badge/version-0.3.0-informational.svg)](pyproject.toml)
[![Tests: unittest](https://img.shields.io/badge/tests-unittest-informational.svg)](#tests)
[![Studio: no build step](https://img.shields.io/badge/studio-no%20build%20step-success.svg)](#the-studio)
[![API: REST and MCP](https://img.shields.io/badge/api-REST%20and%20MCP-blue.svg)](#rest-mcp-and-plugins)

## The studio

A static build of the studio is hosted on GitHub Pages at
<https://realgysj-stack.github.io/animforge/>. That build is fully usable on its own: the
studio detects that no AnimForge API is reachable and renders in the browser with the same
canvas engine the editor preview uses, producing WebM video, PNG stills and zipped PNG frame
sequences. Start `animforge web` locally when you want the full ffmpeg pipeline (MP4, GIF,
APNG, ProRes), the export optimiser or the REST and MCP tools; the studio then talks to that
server instead, on the same origin, with no change in the interface.

`animforge web` starts the REST server and serves the studio from the same origin, so the
browser talks to the API it was built against and nothing is fetched from a CDN. The
front end is plain ES modules and CSS: no bundler, no build step, no runtime dependencies.
Three stages sit behind the header navigation and share one document state, so a change
made in one stage is visible in the next.

### Stage 1: Compose

Compose is a visual block graph for motion design. The left panel is a palette of node
types grouped by category: shapes (`rect`, `ellipse`, `polygon`, `line`), animation tracks
and keyframes, and the scene output node that collects layers. The centre is an infinite
canvas where nodes are dragged into place and wired port to port with bezier edges; the
graph pans by dragging the background or holding space, and zooms between 25% and 200%
around the cursor. Selecting a node fills the right inspector with typed fields for its
parameters, and a colour-coded timeline below the canvas lists the tracks of the compiled
scene with their keyframes. A Canvas 2D preview plays the compiled result at the
playhead. The toolbar compiles the graph, loads a bundled example, and imports or exports
graph JSON.

Compilation happens in the browser, mirroring the Python compiler rule for rule: shapes
become layers, each track owns one animated property, keyframes may feed a track or a
shape directly, and every error names the node that caused it. A graph that compiles in
the studio compiles identically on the server.

### Stage 2: Code

Code turns the current scene into something you can paste into a real project. Pick a
language from the sidebar and the editor shows a complete, runnable REST client for it:
imports, a health check, a `POST /render` call with the scene path, and error handling.
All 24 languages ship a client and a shorter snippet, with syntax highlighting, line
numbers and two-space tab handling. A second mode shows the scene JSON itself in an
editor that validates as you type and reports the failing path, and a third collects
focused snippets such as a `curl` call, an MCP server config block or a CLI invocation.
Switching languages keeps the same scene, so the code always describes what you just
composed.

### Stage 3: Render

Render is the advanced export stage. The settings panel exposes every knob the engine
accepts: quality preset, format, compute backend, and explicit overrides for scale,
motion blur samples, CRF, frame rate, worker count and output path. Next to it, an
estimate panel shows frames, pixel dimensions, working set, predicted duration and
predicted file size for the current settings, computed from the server's `/estimate`
heuristic rather than a guess in the browser. Delivery target cards for web, social,
broadcast, archive, mobile and email each carry a format, quality and resolution ceiling;
choosing one asks `/optimize_export` for a recommendation plus alternatives that fit an
optional size or duration budget. A queue renders one job at a time with live progress,
recent renders stay in memory with their settings, and any finished job can be exported
as a report. The formats table lists every encoder with whether it is actually available
on this machine and why not when it is not.

## Quickstart

```bash
pip install -e .
animforge web
```

Then open <http://127.0.0.1:8770>. The server probes backends and encoders on startup, so
the status indicator in the header tells you immediately what this machine can do. Pass
`--no-browser` to skip opening a tab, or `--port` to move off 8770.

Requirements: Python 3.9+, `numpy`, `pillow`. `ffmpeg` on `PATH` unlocks MP4, WebM and
ProRes; GIF and APNG work without it. For GPU rendering, install the CUDA wheel that
matches your driver, for example `pip install cupy-cuda12x`.

## Command line

The CLI is a thin adapter over the same tool registry the server and MCP server use, so
every capability below exists on all three surfaces.

```bash
animforge presets                       # quality presets and what they cost
animforge encoders                      # export formats, with availability
animforge backends                      # cpu/gpu probe, with reasons
animforge validate examples/scenes/bars.json
animforge render examples/scenes/bars.json --quality preview --format gif -o out/bars.gif
animforge render examples/scenes/title_card.json --quality high --format mp4 -o out/title.mp4
animforge serve --port 8770             # REST API only, no studio tab
animforge tool compile_scene_graph --args "$(cat examples/graphs/title-card.json)"
animforge schema                        # machine readable scene schema
```

`animforge --version` prints the installed version.

## Scene JSON

A scene is the runtime format. Geometry is static in the layer, animation is a map of
property name to keyframes.

```json
{
  "name": "title_card",
  "width": 1280, "height": 720, "fps": 30, "duration": 3.0,
  "background": "#0b0f14",
  "layers": [
    {
      "type": "rect", "x": 640, "y": 300, "w": 520, "h": 180, "radius": 28,
      "color": "#161b22", "z": 0,
      "tracks": {
        "y": [{"t": 0, "value": 340, "easing": "back_out"}, {"t": 0.9, "value": 300}]
      }
    }
  ]
}
```

Rules that matter:

1. Coordinates are pixels, origin top-left, y increases downward.
2. `rect` and `ellipse` are centred on `x, y`. `polygon` points and `line` coordinates are
   offsets from `x, y`.
3. `z` controls paint order, low to high; ties follow declaration order.
4. Easings attach to the arriving keyframe, so an easing on a track's first keyframe has
   no effect.
5. Geometry fields must be present statically even when a track animates them.
6. Animatable properties: `x`, `y`, `opacity`, `rotation`, `scale`, `radius`, `w`, `h`,
   `rx`, `ry`, `width`, `x1`, `y1`, `x2`, `y2`, `color`.

Easings: `linear`, `ease_in`, `ease_out`, `ease_in_out`, `cubic_in`, `cubic_out`,
`cubic_in_out`, `expo_out`, `back_out`, `elastic_out`, `bounce_out`, `smoothstep`, `step`.

Shapes cover `rect` (`w`, `h`, `radius`), `ellipse` (`rx`, `ry`), `polygon` (`points` as
three or more `[x, y]` pairs) and `line` (`x1`, `y1`, `x2`, `y2`, `width`), all with
optional `rotation` in degrees. The web studio adds a `mesh3d` layer type: a lit 3D solid
(`shape` of `cube`, `sphere`, `torus`, `cylinder`, `pyramid`, `cone`, `knot` or `plane`,
with `size` and `rotX`/`rotY`/`rotZ` in degrees) that is projected, depth-sorted and
shaded in the browser. An `image` layer composites a bitmap from a `data:` URL into a
box at the layer origin, animatable like any other layer. The Python renderer draws the
2D primitives only, so `mesh3d` and `image`
scenes are rendered by the studio's local engine. Gradients, text and video textures are deliberately not
implemented: the renderer covers motion graphics primitives and nothing it cannot render
correctly. `examples/scenes/` holds finished scenes; `examples/graphs/` holds the block
graphs that compile down to them.

## Quality presets

| Preset | Scale | AA | Motion blur samples | Use for |
|---|---|---|---|---|
| `draft` | 0.5 | no | 1 | timing and blocking passes |
| `preview` | 0.75 | yes | 1 | review with clients |
| `standard` | 1.0 | yes | 2 | default delivery |
| `high` | 1.0 | yes | 4 | smooth motion for final |
| `ultra` | 2.0 | yes | 8 | archival, 2x supersampled |

Override any dimension directly with `--scale`, `--mb`, `--fps`, `--crf`. Shapes are
rasterised from signed distance fields with analytic edge coverage, so anti-aliasing
costs almost nothing and frames are reproducible.

## Compute backends

`--backend auto` (default) uses a GPU when one is genuinely available, otherwise CPU.
`cpu` uses numpy. `gpu` uses CuPy on CUDA, with a PyTorch CUDA shim when CuPy is absent.
If neither is installed, `gpu` fails with the reason instead of silently falling back, so
a render farm never thinks it used a GPU when it did not. `animforge backends` reports
the probe result for each backend.

## Export formats

| Format | Encoder | Notes |
|---|---|---|
| `mp4` | libx264 | universal playback, CRF follows the quality preset |
| `webm` | libvpx-vp9 | web delivery |
| `mov` | prores_ks | ProRes 422 HQ, editing master |
| `gif` | Pillow | palette quantised, no ffmpeg needed |
| `apng` | Pillow | lossless animation |
| `png` | Pillow | numbered frames in a directory |

Odd frame dimensions are padded by at most one pixel before encoding, because yuv420p and
yuv422 require even sizes. `--jobs N` renders frames across N threads before encoding,
which helps on multi-core boxes for long scenes.

## REST, MCP and plugins

Every action is a named tool with a JSON schema, and the CLI, REST server and MCP server
all call the same registry, so plugins extend all three surfaces at once.

```bash
curl -s localhost:8770/health
curl -s -X POST localhost:8770/render \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"examples/scenes/spinner.json","quality":"high","format":"mp4","out":"out/spin.mp4"}'
```

Endpoints: `GET /health /presets /encoders /backends /tools /schema /blocks /delivery`,
`POST /render /compile /estimate /optimize_export /tools/<name>`, plus the studio itself
at `/`. `animforge mcp-info` prints a ready `mcpServers` config block and `animforge mcp`
speaks JSON-RPC over stdio, exposing `render_animation`, `list_quality_presets`,
`list_encoders`, `list_backends`, `validate_scene`, `describe_scene_schema` and the
compile, estimate and optimise tools.

A plugin is a directory with `plugin.json` and a `plugin.py` exposing `register(api)`.
Discovery looks at `./plugins`, `~/.animforge/plugins` and any path in `ANIMFORGE_PLUGINS`.
The `api` object can add tools, quality presets and encoders; a broken plugin is reported
and skipped, never raised into the CLI. The bundled `polyglot` plugin routes each model
family to the language it tends to write best and generates complete clients, with routing
in `plugins/polyglot/languages.json` as an editable heuristic, not a benchmark.

## Project layout

```
src/animforge/     engine: scene parsing, SDF renderer, backends, exporters,
                   pipeline, compiler, estimator, tool registry, CLI, servers
web/               studio: index.html, styles/, js/{core,ui,compose,code,render}
examples/scenes/   renderable scene JSON
examples/graphs/   block graphs that compile to those scenes
docs/              architecture, studio contract and interface guides
tests/             Python and studio test suites
plugins/           bundled plugins, including polyglot
skills/            installable agent skill pack
swarm/             parallel render batch runner and agent CLI setup
```

## Tests

```bash
python3 -m unittest discover -s tests -v
```

The suite covers the renderer, scene validation, exporters, the tool registry, the HTTP
routes, the studio's served assets and its module import graph. Run it from a checkout
after `pip install -e .`, or with `PYTHONPATH=src` to test without installing.

## Contributing

Bug reports and pull requests are welcome. Before opening a PR, run the test suite and
keep the existing contract documents in step with any interface change. Start with
[CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
for community expectations, and [SECURITY.md](SECURITY.md) for reporting vulnerabilities
privately rather than in a public issue.

Background reading: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the engine
seams, [docs/WEB_UI.md](docs/WEB_UI.md) covers the studio interface,
[docs/STAGES.md](docs/STAGES.md) walks through the three stages,
[docs/HTTP_API.md](docs/HTTP_API.md) documents the REST contract,
[docs/AGENT_GUIDE.md](docs/AGENT_GUIDE.md) is the entry point for agents, and
[docs/WEB_CONTRACT.md](docs/WEB_CONTRACT.md) is the normative studio spec. Examples are
described in [examples/README.md](examples/README.md), the skill pack in
[skills/README.md](skills/README.md) and the swarm runner in [swarm/README.md](swarm/README.md).

## Licence

MIT. See [LICENSE](LICENSE).
