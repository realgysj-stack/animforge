# AnimForge

A headless animation renderer you can drive from a shell, an HTTP request, an MCP
client, or an AI agent. Scenes are JSON. Output is PNG sequences, MP4, WebM,
ProRes, GIF or APNG. Rendering runs on CPU, or on GPU when CUDA array libraries
are present.

```
animforge render examples/scenes/title_card.json --quality high --format mp4 -o out/title.mp4
```

## Why it is built this way

- **One capability surface, four front doors.** Every action is a named tool with
  a JSON schema. The CLI, the REST server and the MCP server all call the same
  registry, so nothing drifts out of sync and plugins extend all three at once.
- **Deterministic graphics, not sampling.** Shapes are rasterised from signed
  distance fields with analytic edge coverage, so anti-aliasing costs almost
  nothing and frames are reproducible.
- **Honest capability reporting.** Backends and encoders are probed, never
  assumed. `animforge backends` tells you whether a GPU is actually usable and
  why not; `animforge encoders` does the same for every format.
- **Agents are first class.** An AI agent writes code in whichever language it is
  strongest at, and everything interoperates through REST and MCP rather than
  forcing one language on a team.

## Install

```
pip install -e .
animforge --version
```

Requires Python 3.9+, `numpy`, `pillow`. `ffmpeg` on PATH unlocks MP4, WebM and
ProRes; GIF and APNG work without it.

## Quickstart

```bash
animforge presets                       # quality presets and what they cost
animforge encoders                      # export formats, with availability
animforge backends                      # cpu/gpu probe
animforge validate examples/scenes/bars.json
animforge render examples/scenes/bars.json --quality preview --format gif -o out/bars.gif
```

## Quality presets

| Preset | Scale | AA | Motion blur samples | Use for |
|---|---|---|---|---|
| `draft` | 0.5 | no | 1 | timing and blocking passes |
| `preview` | 0.75 | yes | 1 | review with clients |
| `standard` | 1.0 | yes | 2 | default delivery |
| `high` | 1.0 | yes | 4 | smooth motion for final |
| `ultra` | 2.0 | yes | 8 | archival, 2x supersampled |

Override any dimension directly with `--scale`, `--mb`, `--fps`, `--crf`.

## Compute backends

`--backend auto` (default) uses a GPU when one is genuinely available, otherwise
CPU. `cpu` uses numpy. `gpu` uses CuPy on CUDA; a PyTorch CUDA shim is used if
CuPy is absent. If neither is installed, `gpu` fails with the reason instead of
silently falling back, so a render farm never thinks it used a GPU when it did
not.

Install CUDA support with the wheel matching your driver, for example
`pip install cupy-cuda12x`.

## Export formats

| Format | Encoder | Notes |
|---|---|---|
| `mp4` | libx264 | universal playback, CRF follows the quality preset |
| `webm` | libvpx-vp9 | web delivery |
| `mov` | prores_ks | ProRes 422 HQ, editing master |
| `gif` | Pillow | palette quantised, no ffmpeg needed |
| `apng` | Pillow | lossless animation |
| `png` | Pillow | numbered frames in a directory |

Odd frame dimensions are padded by at most one pixel before encoding, because
yuv420p and yuv422 require even sizes.

`--jobs N` renders frames across N threads before encoding, which helps on
multi-core boxes for long scenes.

## Scene format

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
2. `rect` and `ellipse` are centred on `x, y`. `polygon` points and `line`
   coordinates are offsets from `x, y`.
3. `z` controls paint order, low to high. Ties follow declaration order.
4. Easings attach to the arriving keyframe, so an easing on the first keyframe of
   a track has no effect.
5. Geometry fields must be present statically even when a track animates them.
6. Animatable properties: `x`, `y`, `opacity`, `rotation`, `scale`, `radius`,
   `w`, `h`, `rx`, `ry`, `width`, `x1`, `y1`, `x2`, `y2`, `color`.

Easings: `linear`, `ease_in`, `ease_out`, `ease_in_out`, `cubic_in`, `cubic_out`,
`cubic_in_out`, `expo_out`, `back_out`, `elastic_out`, `bounce_out`, `smoothstep`,
`step`.

`animforge schema` prints this as machine readable structure.

## Shapes

| Type | Fields |
|---|---|
| `rect` | `w`, `h`, `radius` |
| `ellipse` | `rx`, `ry` |
| `polygon` | `points` (3+ `[x, y]` pairs) |
| `line` | `x1`, `y1`, `x2`, `y2`, `width` |

All shapes accept `rotation` in degrees. Gradients, text and video textures are
not implemented; this renderer deliberately covers motion graphics primitives
and nothing it cannot render correctly.

## REST server

```bash
animforge serve --port 8770
curl -s localhost:8770/health
curl -s -X POST localhost:8770/render \
  -H 'Content-Type: application/json' \
  -d '{"scene_path":"examples/scenes/spinner.json","quality":"high","format":"mp4","out":"out/spin.mp4"}'
```

Endpoints: `GET /health /presets /encoders /backends /tools /schema`,
`POST /render`, `POST /tools/<name>`.

## MCP server

```bash
animforge mcp-info     # prints a ready mcpServers config block
animforge mcp          # JSON-RPC over stdio
```

Tools exposed over MCP: `render_animation`, `list_quality_presets`,
`list_encoders`, `list_backends`, `validate_scene`, `describe_scene_schema`, plus
anything a plugin registers.

## Plugins

A plugin is a directory with `plugin.json` and a `plugin.py` exposing
`register(api)`. Discovery looks at `./plugins`, `~/.animforge/plugins`, and any
path in `ANIMFORGE_PLUGINS`.

```python
def register(api):
    api.add_tool("my_tool", "Does a thing",
                 {"type": "object", "properties": {}},
                 lambda args: {"ok": True})
```

`api` can add tools, quality presets and encoders. A broken plugin is reported
and skipped; it cannot take the CLI down.

### Bundled: polyglot

The `polyglot` plugin routes each AI model family to the language its output is
strongest in and generates complete runnable clients in that language.

```bash
animforge tool polyglot_route --args '{"model":"gpt-5"}'          # -> csharp
animforge tool polyglot_snippet --args '{"language":"rust"}'      # runnable Rust client
animforge tool polyglot_languages
```

Routing lives in `plugins/polyglot/languages.json` and is a heuristic default,
not a benchmark. Edit it to match your own measurements. Sixteen languages ship
with runnable clients; the rest are listed with the REST contract they should
target.

## Skills and swarm

- `skills/` is an installable skill pack for AI agents: rendering, scene
  authoring, language routing, and swarm orchestration.
- `swarm/` sets up `/swarm` in agent CLIs and can run a render batch in parallel
  without an agent at all.

```bash
bash swarm/setup_swarm.sh
python3 swarm/run_swarm.py --scenes examples/scenes --quality preview
```

## Tests

```bash
python3 -m unittest discover -s tests -v
```

## Licence

MIT.
