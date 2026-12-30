# Examples

Two kinds of JSON live here. Both describe the same kind of animation; only the shape of
the document differs.

```
examples/
  scenes/   finished scene documents, ready to render
  graphs/   block graphs that compile down to a scene
```

## Scenes (`scenes/`)

A scene is the runtime format: `name`, `width`, `height`, `fps`, `duration`,
`background` and a `layers` array, where each layer carries its geometry, style and an
optional `tracks` map of `{"<property>": [{"t", "value", "easing"}, ...]}`. The schema is
`GET /schema` and `src/animforge/scene.py`. Scenes render as-is:

```
animforge render examples/scenes/title_card.json --quality high --format mp4 -o out/title.mp4
```

## Graphs (`graphs/`)

A graph is the authoring format used by the studio's compose stage and defined by
section 7.2 of `docs/WEB_CONTRACT.md`:

- `scene` — the same metadata block a scene uses (`name`, `width`, `height`, `fps`,
  `duration`, `background`). It supplies the compiled scene's metadata verbatim.
- `nodes` — `{id, type, x, y, params}`. `x`/`y` are canvas coordinates for drawing the
  editor only; they never reach the renderer. `type` is one of `shape.rect`,
  `shape.ellipse`, `shape.polygon`, `shape.line`, `anim.track`, `anim.keyframe`,
  `scene.output`, and `params` holds that type's inputs.
- `edges` — `{id, from, fromPort, to, toPort}`, wired by port id. Every `shape.*` node
  exposes a `keyframes` input and an `out` output, `anim.track` exposes `keyframes` in and
  `out` out, `anim.keyframe` exposes `out`, and `scene.output` collects `layers`.

Animation is wired, not declared inline. Keyframes feed an `anim.track` node (one per
animated property), and the track feeds a shape's `keyframes` port. Keyframes may also
feed a shape directly, in which case they form an implicit track grouped by their
`property` value; `title-card.json` uses that shortcut for the ellipse's opacity.

Each file here is a small, complete animation: `title-card` (a card rising with
`back_out` while a dot fades in), `spinner` (a polygon arc rotating on a linear,
seamlessly loopable track), `bars` (four bars with staggered y and scale keyframes),
`logo-reveal` (a polygon mark popping in plus a line stroke drawing on).

Easing is per keyframe and applies to the segment that ends at that keyframe, matching
`sample_track` in `src/animforge/scene.py`. The expressive easing therefore sits on the
later keyframe of each pair; the first keyframe of a track never needs one.

## Compiling a graph

Compilation is implemented by `compile_scene(graph)` in `src/animforge/compiler.py` and
exposed as the registry tool `compile_scene_graph`, which takes the graph payload and
returns `{ok, scene, errors, warnings}`. Each error names the offending node. The same
function backs `POST /compile` with body `{"graph": ...}`, so the CLI, the MCP server and
the HTTP API all compile a graph the same way.

With the package on the path:

```
PYTHONPATH=src python3 -c "import json; from animforge.compiler import compile_scene; \
print(compile_scene(json.load(open('examples/graphs/title-card.json')))['ok'])"
```

A graph is valid when `ok` is true and `errors` is empty; warnings flag loose keyframes or
tracks that are not wired to a shape and are dropped. A valid graph's `scene` output can be
rendered exactly like any file in `scenes/`.

## How the studio loads them

The compose stage lists entries from `EXAMPLES` in `web/js/compose/scene-io.js`, each
`{id, label, graph}`. Selecting one (the example button in the compose toolbar) replaces
the current graph in the editor with that entry and re-renders the graph canvas, so the
graphs here are the same documents the studio opens. Compiling in the studio runs the
JavaScript mirror of the compiler in `web/js/compose/compile.js`, which follows the same
section 7.4 rules as the Python implementation, and the preview stage draws the resulting
scene.
