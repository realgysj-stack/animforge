# The AnimForge Block Graph

Reference for the graph format the web studio edits and `animforge.compiler` turns
into a scene. It describes the JSON document, the node catalogue, the compile
algorithm, the validation surface, the editor conventions and what survives a
round trip.

Sources of truth, in order: `src/animforge/compiler.py` for behaviour,
`src/animforge/blocks.py` for the catalogue the server reports, and
`docs/WEB_CONTRACT.md` §7.2–§7.4 for the agreed interface. `web/js/compose/compile.js`
and `web/js/compose/node-types.js` mirror the Python pair so the studio can compile
and preview without a round trip; where this document gives a rule, both
implementations are expected to obey it.

## 1. Document shape

A graph is a single JSON object with four keys, all required by the studio's
parser (`parseGraph` in `web/js/compose/graph.js`). The skeleton below is
structural only: it has no layers, so it is the one shape in this document that
deliberately does not compile.

```json
{
  "version": 1,
  "scene": { "name": "card", "width": 1280, "height": 720, "fps": 30,
             "duration": 3, "background": "#0b0f14" },
  "nodes": [],
  "edges": []
}
```

| Key | Type | Required | Meaning |
| --- | --- | --- | --- |
| `version` | integer | yes | Graph format version. Only `1` is accepted; the parser rejects anything else. |
| `scene` | object | yes | Scene header, copied into the compiled scene (§4). |
| `nodes` | array of node objects | yes | Blocks. Order matters: it decides default `z` and diagnostic order. |
| `edges` | array of edge objects | yes | Wires between ports. |

`compile_scene` itself never reads `version`, and tolerates a missing `nodes`,
`scene` or `edges`; the studio's parser is the strict gate. Files written by the
editor always carry all four keys.

### 1.1 Nodes

```json
{ "id": "n1", "type": "shape.rect", "x": 80, "y": 60, "params": { } }
```

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | non-empty string | yes | Unique within the graph. Referenced by edges, and used as the layer name when `params.name` is empty. |
| `type` | string | yes | A catalogue type from §3. Unknown types are inert rather than fatal (§4, step 8). |
| `x`, `y` | number | yes | Canvas position of the node's top-left corner, in graph pixels. Never compiled. |
| `params` | object | yes | Node parameters, keyed per §3. Missing keys take catalogue defaults in the editor; the compiler just sees what is present. |

Canvas coordinates are presentation only. A graph whose nodes all sit at `0,0`
compiles identically to the same graph laid out neatly, so graphs can be
regenerated or re-laid-out without touching the animation.

Duplicate ids are rejected on import. The compiler does not police them, and the
result is ambiguous: every `shape.*` node still emits a layer, while id lookups take
the first node carrying an id and animation targeted at a duplicated shape id lands
on the last such layer. Keep ids unique.

### 1.2 Edges

```json
{ "id": "e1", "from": "n2", "fromPort": "out", "to": "n1", "toPort": "keyframes" }
```

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | non-empty string | yes | Unique within the graph. |
| `from` | node id | yes | Source node, must exist. |
| `fromPort` | port id | yes | An output port of the source type. |
| `to` | node id | yes | Target node, must exist. |
| `toPort` | port id | yes | An input port of the target type. |

Wiring is typed by node, not by port name. The compiler decides what an edge
means from the `type` of its two endpoints and never inspects `fromPort` or
`toPort`; the editor is what enforces that `out` goes to `keyframes` or `layers`.
An edge naming a port that does not exist will still compile if its endpoints make
sense, which is why hand-written graphs should be checked in the studio.

Edges with a missing endpoint are skipped silently by the compiler.

## 2. Scene header

`graph.scene` becomes the compiled scene's metadata unchanged — every key is copied,
including ones the engine ignores. The engine then fills anything absent:

| Field | Type | Engine default | Rule |
| --- | --- | --- | --- |
| `name` | string | source filename | The compiler substitutes `"scene"` when the value is absent or empty, so compiled scenes always carry a name. |
| `width` | number | 1920 | Integer 8..8192. |
| `height` | number | 1080 | Integer 8..8192. |
| `fps` | number | 30 | 1..240. |
| `duration` | number | 3 | Seconds, `0 < duration <= 3600`. |
| `background` | colour | black | Hex string or `[r,g,b]` / `[r,g,b,a]` with channels 0–255. |

The studio's `normaliseScene` fills `1280x720`, 30 fps, 3 s and `#0b0f14` for new
graphs, so a freshly created graph never relies on engine defaults.

## 3. Node catalogue

Seven types, in catalogue order. `GET /blocks` returns them as
`{"version": 1, "nodes": [...]}`, each entry carrying `type`, `label`, `category`,
`stage`, `description`, `params`, `inputs` and `outputs`. The table below summarises
types and ports; parameters follow.

| Type | Label | Category (Python / JS) | Inputs | Outputs |
| --- | --- | --- | --- | --- |
| `scene.output` | Scene Output | scene / output | `layers` (multiple) | — |
| `shape.rect` | Rectangle | shape / shape | `keyframes` (multiple) | `out` |
| `shape.ellipse` | Ellipse | shape / shape | `keyframes` (multiple) | `out` |
| `shape.polygon` | Polygon | shape / shape | `keyframes` (multiple) | `out` |
| `shape.line` | Line | shape / shape | `keyframes` (multiple) | `out` |
| `anim.track` | Animation Track | animation / anim | `keyframes` (multiple) | `out` |
| `anim.keyframe` | Keyframe | animation / anim | — | `out` |

Port ids are exactly `keyframes`, `layers` and `out`; those are the strings that
belong in `fromPort` / `toPort`. Every input is `multiple: true`, so an input port
accepts any number of edges. The editor still refuses duplicate edges (same four
endpoints) and self-connections.

The `category` string is display-only and is spelled differently in the two
catalogues (`scene`/`animation` in `blocks.py`, `output`/`anim` in
`node-types.js`). Nothing compiles from it; it selects the palette group and the
node header accent.

### 3.1 Parameters shared by every `shape.*` node

| Param | Type | Default | Constraints | Notes |
| --- | --- | --- | --- | --- |
| `name` | string | `""` | — | Layer name; falls back to the node id. |
| `x` | number | 640 | step 1 | Layer origin. Rect and ellipse are centred here. |
| `y` | number | 360 | step 1 | Layer origin. |
| `color` | color | `#ffffff` | — | Hex colour. |
| `opacity` | number | 1.0 | 0..1, step 0.01 | |
| `rotation` | number | 0.0 | step 1 | Degrees, clockwise. |
| `z` | number | 0.0 | step 1 | Paint order; node index when omitted. |

### 3.2 Shape geometry

#### `shape.rect`

| Param | Type | Default | Constraints |
| --- | --- | --- | --- |
| `w` | number | 480 | min 0, step 1 |
| `h` | number | 280 | min 0, step 1 |
| `radius` | number | 0 | min 0, step 1 |

#### `shape.ellipse`

| Param | Type | Default | Constraints |
| --- | --- | --- | --- |
| `rx` | number | 200 | min 0, step 1 |
| `ry` | number | 200 | min 0, step 1 |

#### `shape.polygon`

| Param | Type | Default | Constraints |
| --- | --- | --- | --- |
| `points` | points | `[[640, 200], [800, 480], [480, 480]]` | Three or more `[x, y]` pairs, as offsets from the layer origin. |
| `scale` | number | 1 | min 0, step 0.1 |

#### `shape.line`

| Param | Type | Default | Constraints |
| --- | --- | --- | --- |
| `x1` | number | 540 | step 1 |
| `y1` | number | 360 | step 1 |
| `x2` | number | 740 | step 1 |
| `y2` | number | 360 | step 1 |
| `width` | number | 4 | min 0, step 1 |

### 3.3 `anim.track`

| Param | Type | Default | Options |
| --- | --- | --- | --- |
| `property` | enum | `x` | The 16 animatable properties in §3.5. |
| `easing` | enum | `linear` | The 13 easing names in §3.6. Default easing for keyframes on this track that omit one. |

Input `keyframes` (multiple), output `out`.

### 3.4 `anim.keyframe`

| Param | Type | Default | Constraints |
| --- | --- | --- | --- |
| `property` | enum | `x` | 16 animatable properties; must match the parent track's when both name one. |
| `t` | number | 0 | min 0, step 0.01, seconds. |
| `value` | number | 0 | step 1. The compiler only requires a non-null value, so colour tracks written by hand may use a hex string or `[r,g,b,a]` list even though the catalogue declares a number. |
| `easing` | enum | `linear` | 13 easing names. |

No inputs, output `out`.

### 3.5 Animatable properties

`color`, `h`, `opacity`, `radius`, `rotation`, `rx`, `ry`, `scale`, `w`, `width`,
`x`, `x1`, `x2`, `y`, `y1`, `y2` — the `ANIMATABLE` set from
`src/animforge/scene.py`, sorted. Anything else is a compile error (§5).

### 3.6 Easings

`back_out`, `bounce_out`, `cubic_in`, `cubic_in_out`, `cubic_out`, `ease_in`,
`ease_in_out`, `ease_out`, `elastic_out`, `expo_out`, `linear`, `smoothstep`,
`step` — from `src/animforge/easing.py`, sorted.

## 4. Compile algorithm

`compile_scene(graph)` returns `{"ok", "scene", "errors", "warnings"}`. Errors are
`{"node": <id or null>, "message": <text>}`; warnings are plain strings. `scene` is
`null` whenever `ok` is false, so a single error suppresses all output and callers
never see a half-compiled scene.

Steps run in this order. Order is observable: it decides which of several problems
is reported, and whether a property was already "taken".

1. **Envelope check.** `graph` must be an object; `nodes` must be a list of objects;
   `scene` must be an object; `edges`, if present, must be a list. Each failure
   adds an error with `node: null` and compilation continues with what is usable.
2. **Scene header ranges.** `width`, `height`, `fps` and `duration` are range-checked
   with the engine's own limits (§2). Only keys that are present are checked, so an
   omitted `width` is legal here and defaulted later by the engine.
3. **Node index.** Build an id → node map, first occurrence winning. `null` ids are
   skipped.
4. **Layer per shape.** Every node whose type starts with `shape.` and names one of
   `rect`, `ellipse`, `polygon`, `line` becomes one scene layer, in node order:
   - `type` is the suffix;
   - `name` is `params.name` when it is a non-empty string, else the node id;
   - `z` is `params.z` when it is not null, else the node's **index in the `nodes`
     array** (counting every node type, not just shapes);
   - every other param is copied verbatim, except null values, which are dropped so
     an untouched inspector field cannot shadow an engine default.
   A `params` that is not an object, or a `z` that is not numeric, is an error on
   that node and the node contributes no layer. Note that shape nodes become layers
   whether or not they are wired to anything, and `scene.output` plays no part in
   compilation.
5. **Track resolution.** `resolve_tracks` walks the edges and classifies:
   - `anim.keyframe` → `shape.*` forms an *implicit track*, grouped by the
     keyframe's own `property` (so all keyframes wired to the same shape with the
     same property collect into one group; a null property gets its own group and is
     an error later);
   - `anim.track` → `shape.*` attaches that track to the layer;
   - `anim.keyframe` → `anim.track` feeds that track.
   Edges referencing unknown nodes are ignored; edges into anything else are
   ignored. Attachments come out in a stable order: shapes in node order, then that
   shape's tracks in node order, then its implicit groups ordered by the graph
   position of their first keyframe. Animation nodes that reach no shape are collected as orphans.
6. **Per-attachment checks**, in this order:
   - a track's `easing`, when present and non-empty, must be a known easing; it
     becomes the default for its keyframes;
   - a track must declare a `property`;
   - a track with no keyframes produces a warning and is dropped without reserving
     its property;
   - keyframes wired straight to a shape must each declare a `property`;
   - the property must be animatable;
   - the property must not already have a track on this layer (duplicate detection);
   - every keyframe under a track whose own `property` is present must equal the
     track's property.
7. **Keyframe normalisation.** Each usable keyframe yields `{"t", "value",
   "easing"}`: `t` must coerce to a finite number (booleans rejected, numeric
   strings accepted), `value` must be present, and easing resolves as the
   keyframe's own easing → the track's default easing → `linear`, and must be a
   known name. The list is sorted by `t` ascending; equal times keep edge order.
   Only if at least one keyframe survives is `layer.tracks[property]` written.
8. **Inert nodes.** Non-shape, non-animation types — including unknown type strings —
   are ignored. They produce neither a layer nor an error. A graph containing only
   `scene.output` therefore compiles down to zero layers and fails at step 10.
9. **Orphan warnings.** Every track or keyframe node that reached no shape produces
   a warning. Warnings never affect `ok`.
10. **Scene validation.** The metadata copy plus the layer list is handed to
    `animforge.scene.Scene`, which enforces geometry (a rect needs `w` and `h`, an
    ellipse `rx`/`ry`, a polygon 3+ points, a line all four endpoints), colour
    syntax, a non-empty layer list, animatable track keys and per-keyframe `t` and
    `value`. A failure becomes one error with `node: null` and the message
    `scene is invalid: <engine message>`.
11. **Result.** `ok` is `not errors`; `scene` is the compiled dict when `ok`, else
    `null`.

### 4.1 Property inheritance

- A keyframe on a track inherits the track's `property` when its own is absent or
  empty. Present and different is an error, never a silent override.
- A keyframe inherits the track's `easing` when its own is absent or empty.
- Keyframes wired directly to a shape have no track, so they must name their
  property and their easing defaults to `linear`.
- A track's default easing is not carried into the scene as a track-level setting;
  it is materialised into each keyframe during compilation.

### 4.2 Duplicate detection

Per layer, per property, at most one track. Whichever attachment is processed first
claims the property; a later one — an explicit track, or a direct keyframe grouping
— is an error naming the later node. A dropped empty track does not claim anything.
A claim survives even if all of that attachment's keyframes later fail, because the
check precedes keyframe normalisation.

### 4.3 Warning messages

Exactly three shapes, all prefixed with the node id:

| Message | Cause |
| --- | --- |
| `node <id>: track '<property>' has no keyframes and was dropped` | `anim.track` attached to a shape with nothing wired into it. |
| `node <id>: track is not connected to any shape` | `anim.track` reaching no shape. |
| `node <id>: keyframe is not connected to any shape` | `anim.keyframe` reaching no shape, directly or via a track. |

## 5. Validation rules and error messages

Two layers of validation. The studio's importer (`parseGraph`) rejects malformed
documents before they reach a graph; `compile_scene` reports problems as errors and
never throws for bad content.

### 5.1 Import-time (studio parser)

Thrown as `Error`, aborting the import:

| Message | Cause |
| --- | --- |
| `graph JSON is not valid JSON: <detail>` | Text did not parse. |
| `graph must be a JSON object, got <type>` | Top level not an object. |
| `unsupported graph version <v> (expected 1)` | `version` missing or not 1. |
| `graph.nodes must be an array` | Missing or wrong type. |
| `graph.edges must be an array` | Missing or wrong type. |
| `graph.nodes[i] must be an object` | Non-object entry. |
| `graph.nodes[i].id must be a non-empty string` | Missing or empty id. |
| `graph.nodes[i] duplicates node id "<id>"` | Repeated id. |
| `node "<id>" needs a string type` | `type` missing or not a string. |
| `graph.edges[i] must be an object` | Non-object entry. |
| `graph.edges[i].id must be a non-empty string` | Missing or empty edge id. |
| `graph.edges[i] duplicates edge id "<id>"` | Repeated edge id. |
| `edge "<id>" needs a string <field>` | Any of `from`, `fromPort`, `to`, `toPort` missing or empty. |
| `edge "<id>" references missing node "<id>"` | Dangling endpoint. |

Import also normalises canvas coordinates (non-finite becomes 0) and scene metadata
(missing or non-positive numbers fall back to defaults), so a parsed graph is always
well-formed structurally.

### 5.2 Compile-time errors

Each is one entry in `errors`. `<node>` in the table is the `node` field.

| Message | `<node>` | Cause |
| --- | --- | --- |
| `graph must be an object` | null | Top level not an object. |
| `graph nodes must be a list` | null | `nodes` not an array. |
| `graph nodes must be objects` | null | Some `nodes` entries are not objects; the rest still compile. |
| `graph scene must be an object` | null | `scene` not an object. |
| `graph edges must be a list` | null | `edges` present but not an array. |
| `scene <width\|height> must be a number` | null | Non-numeric header value. |
| `scene <width\|height> must be between 8 and 8192` | null | Out of range. |
| `scene fps must be a number` | null | Non-numeric `fps`. |
| `scene fps must be between 1 and 240` | null | Out of range. |
| `scene duration must be a number` | null | Non-numeric `duration`. |
| `scene duration must be in (0, 3600] seconds` | null | Out of range. |
| `params must be an object` | shape id | Shape `params` is not an object. |
| `z must be a number` | shape id | `z` present but not numeric. |
| `unknown easing '<value>'` | track or keyframe id | Easing not in §3.6. |
| `track needs a 'property'` | track id | Track attached to a shape with no property. |
| `keyframe needs a 'property' when connected directly to a shape` | keyframe id | Implicit-track keyframe with no property. One error per keyframe in the group. |
| `property '<p>' is not animatable` | track id, or first keyframe of the group | Not in §3.5. |
| `property '<p>' already has a track on this layer` | track id, or first keyframe of the group | Duplicate of a property already claimed. |
| `keyframe property '<own>' does not match track property '<track>'` | keyframe id | Conflicting explicit properties. |
| `keyframe 't' must be a number` | keyframe id | `t` absent, non-numeric or non-finite. |
| `keyframe needs a 'value'` | keyframe id | `value` absent or null. |
| `scene is invalid: <engine message>` | null | Post-assembly `Scene` rejection, e.g. `scene is invalid: scene needs a non-empty 'layers' list` or a missing `w`/`h`. |

Values are interpolated with Python `repr`, so strings appear single-quoted inside
the message (`unknown easing 'nope'`). `compile.js` reproduces the same wording for
the studio's inline diagnostics.

## 6. Editor conventions

The composer's graph editor (`web/js/compose/editor.js`, `graph.js`, `edges.js`)
adds presentation rules on top of the format:

- **Coordinates.** `node.x/y` are the node's top-left corner in graph pixels,
  applied as CSS `left`/`top` inside a transformed canvas. Node boxes measure their
  own size once mounted; 180×96 is the fallback used before measurement and for
  off-screen nodes.
- **Viewport.** Pan and zoom from 0.25× to 2×, zoom step 1.2, and "fit" leaves 48 px
  of padding around the graph.
- **Ports.** Inputs render in a left column, outputs in a right column, labelled from
  the catalogue. Dropping an edge calls `addEdge`, which refuses self-links,
  duplicate four-tuples, unknown ports and a second edge into a non-multiple input.
- **Edges** are cubic Bezier curves with horizontal handles whose reach is
  `clamp(0.5 × horizontal gap, 40, 160)`; hit-testing samples 24 points along the
  curve.
- **Ids.** New nodes get `n1`, `n2`, … and new edges `e1`, `e2`, … by scanning for
  the highest existing numeric suffix, so a deleted id is never reused.
- **Mutation.** Graph helpers mutate the caller's graph in place and return it;
  deleting a node also drops every edge attached to it.
- **Layout of imported scenes.** `graphFromScene` lays a converted scene out in
  columns 260 px wide per animated property, rows 96 px apart, with 48 px between
  layer bands, the shape node to the right of its keyframe columns and vertically
  centred on its band.
- **Compilation cadence.** The stage recompiles 150 ms after the last edit, so
  inspector drags do not compile on every keystroke. Compile errors surface inline;
  warnings are advisory and do not block preview.
- **Palette.** Three groups: Shapes (`shape.rect`, `shape.ellipse`, `shape.polygon`,
  `shape.line`), Animation (`anim.track`, `anim.keyframe`), Output (`scene.output`).

## 7. Round-trip guarantees

Two directions, with different strength.

**graph → scene** is exact and total: for any graph that compiles with `ok: true`,
the returned scene is a complete, engine-valid document. Recompiling the same graph
yields the same result, because compilation is pure and every ordering decision
(node order, attachment order, keyframe sort) is deterministic.

**scene → graph → scene** preserves meaning, not structure. `graphFromScene` writes
every value it relies on explicitly — `z`, layer `easing`, and each keyframe's
effective easing — and wires keyframes straight into the shape rather than inventing
track nodes. Consequently `compile(graphFromScene(scene))` reproduces:

- the same layer count and order;
- each layer's `type` and `z`, and its name whenever the layer declared one;
- every non-meta layer property, including unknown keys, which pass through
  `params` untouched;
- each layer's `easing`, preserved as a layer property;
- every track and keyframe, with `t`, `value` and the effective easing per keyframe,
  sorted by `t`.

What changes:

- `anim.track` nodes disappear; their grouping is re-expressed as direct
  keyframes, which the compiler regroups by property. A graph that used explicit
  tracks comes back without them.
- Node and edge ids are regenerated from layer name, property and keyframe index,
  and all canvas coordinates are replaced by the column layout. Two conversions of
  the same scene produce identical output, but a graph does not survive a lap
  unchanged.
- Implicit defaults are made explicit: a keyframe inheriting a layer's non-linear
  easing gains that easing as its own value.
- Graphs that the compiler rejects — duplicate properties, mismatched keyframes,
  non-animatable properties — have no scene to convert from, so the round trip only
  ever starts from a valid scene.

Conversion refuses, with a readable message, scenes whose layers lack a known
`type`, whose `layers` is not a list, whose track is not a list, or whose keyframe
lacks a numeric `t` or a `value`.

## 8. Examples

All three compile to `ok: true` with no warnings against `compile_scene`.

### 8.1 One shape, no animation

A single rectangle wired to the scene output. Compiles to one layer with the
params copied through and `z` taken from `params.z`.

```json
{
  "version": 1,
  "scene": {
    "name": "card",
    "width": 1280,
    "height": 720,
    "fps": 30,
    "duration": 3,
    "background": "#0b0f14"
  },
  "nodes": [
    {
      "id": "n1",
      "type": "shape.rect",
      "x": 80,
      "y": 60,
      "params": {
        "name": "card",
        "x": 640,
        "y": 300,
        "w": 520,
        "h": 180,
        "radius": 28,
        "color": "#161b22",
        "z": 0
      }
    },
    {
      "id": "n2",
      "type": "scene.output",
      "x": 400,
      "y": 60,
      "params": {}
    }
  ],
  "edges": [
    { "id": "e1", "from": "n1", "fromPort": "out", "to": "n2", "toPort": "layers" }
  ]
}
```

Compiled layer: `{"type": "rect", "name": "card", "z": 0.0, "x": 640, "y": 300,
"w": 520, "h": 180, "radius": 28, "color": "#161b22"}`.

### 8.2 Keyframes wired directly to a shape

Two keyframes on `opacity` with no track node. The compiler groups them into an
implicit track; the second keyframe omits `easing`, so it gets `linear`.

```json
{
  "version": 1,
  "scene": {
    "name": "fade_in",
    "width": 1280,
    "height": 720,
    "fps": 30,
    "duration": 3,
    "background": "#0b0f14"
  },
  "nodes": [
    {
      "id": "n1",
      "type": "shape.ellipse",
      "x": 340,
      "y": 60,
      "params": {
        "name": "dot",
        "x": 640,
        "y": 360,
        "rx": 120,
        "ry": 120,
        "color": "#58a6ff",
        "z": 0
      }
    },
    {
      "id": "n2",
      "type": "anim.keyframe",
      "x": 40,
      "y": 60,
      "params": { "property": "opacity", "t": 0, "value": 0, "easing": "ease_in" }
    },
    {
      "id": "n3",
      "type": "anim.keyframe",
      "x": 40,
      "y": 180,
      "params": { "property": "opacity", "t": 0.8, "value": 1 }
    }
  ],
  "edges": [
    { "id": "e1", "from": "n2", "fromPort": "out", "to": "n1", "toPort": "keyframes" },
    { "id": "e2", "from": "n3", "fromPort": "out", "to": "n1", "toPort": "keyframes" }
  ]
}
```

Compiled track: `"opacity": [{"t": 0.0, "value": 0, "easing": "ease_in"},
{"t": 0.8, "value": 1, "easing": "linear"}]`.

### 8.3 A track with three keyframes

A `y` track with a track-level default easing of `ease_in_out`. The first two
keyframes omit both `property` and `easing`, inheriting the track's; the third
names its property explicitly and overrides the easing.

```json
{
  "version": 1,
  "scene": {
    "name": "rise",
    "width": 1280,
    "height": 720,
    "fps": 30,
    "duration": 3,
    "background": "#0b0f14"
  },
  "nodes": [
    {
      "id": "n1",
      "type": "shape.rect",
      "x": 600,
      "y": 60,
      "params": {
        "name": "card",
        "x": 640,
        "y": 300,
        "w": 520,
        "h": 180,
        "radius": 28,
        "color": "#161b22",
        "z": 0
      }
    },
    {
      "id": "n2",
      "type": "anim.track",
      "x": 320,
      "y": 300,
      "params": { "property": "y", "easing": "ease_in_out" }
    },
    {
      "id": "n3",
      "type": "anim.keyframe",
      "x": 40,
      "y": 240,
      "params": { "t": 0, "value": 420 }
    },
    {
      "id": "n4",
      "type": "anim.keyframe",
      "x": 40,
      "y": 300,
      "params": { "t": 0.6, "value": 300 }
    },
    {
      "id": "n5",
      "type": "anim.keyframe",
      "x": 40,
      "y": 360,
      "params": { "property": "y", "t": 1.2, "value": 340, "easing": "back_out" }
    }
  ],
  "edges": [
    { "id": "e1", "from": "n3", "fromPort": "out", "to": "n2", "toPort": "keyframes" },
    { "id": "e2", "from": "n4", "fromPort": "out", "to": "n2", "toPort": "keyframes" },
    { "id": "e3", "from": "n5", "fromPort": "out", "to": "n2", "toPort": "keyframes" },
    { "id": "e4", "from": "n2", "fromPort": "out", "to": "n1", "toPort": "keyframes" }
  ]
}
```

Compiled track: `"y": [{"t": 0.0, "value": 420, "easing": "ease_in_out"},
{"t": 0.6, "value": 300, "easing": "ease_in_out"},
{"t": 1.2, "value": 340, "easing": "back_out"}]`.

## 9. Extending with a new node type

Adding a type touches four code paths plus the tests that pin them. The compiler
deliberately does not import the catalogue, so a new type is observed there only
through the constants and the shape/suffix logic.

**`src/animforge/blocks.py`** — add an entry to `_build_catalog()`: `type`, `label`,
`category`, `stage`, `description`, `params`, `inputs`, `outputs`. Build params from
`_number`, `_enum` and the existing helpers so the shapes stay consistent; every
param needs `type` and `label`, and a `default` if the editor may omit it. If the
type animates, reuse `ANIMATABLE_PROPERTIES` and `EASING_NAMES` rather than
hard-coded lists, or it will drift from the engine.

**`web/js/compose/node-types.js`** — add the same entry to `NODE_TYPES`, using the
JS helpers so defaults and constraints match numerically. Add it to
`TOOLBAR_GROUPS` so it appears in the palette, and give its category a
`NODE_ACCENTS` token. If the type is a new shape, also add it to `SHAPE_TYPES` in
`web/js/compose/scene-io.js` and to the layer conversion there.

**`src/animforge/compiler.py`** — a new `shape.*` subtype needs its suffix added to
`SHAPES`, and the engine's `SHAPES`, `DEFAULTS` and `_validate_geometry` in
`src/animforge/scene.py` need the matching entry, or step 10 rejects every instance.
A new non-shape type needs an explicit branch in `resolve_tracks` and in the
attachment loop of `compile_scene`; until then it compiles as an inert node. Keep
`compile.js` in step with the same edits.

**Tests** — update the pinned type lists in `tests/test_blocks.py`
(`EXPECTED_TYPES`), `tests/test_contract.py` (`NODE_TYPES` and the port assertions)
and `tests/test_server_routes.py` (the `/blocks` count and set). Add compiler cases
in `tests/test_compiler.py` for the new type's happy path and its failure modes.
`tests/test_web_modules.py` catches a broken import graph on the JS side; if the
type changes round-trip behaviour, extend `tests/test_compiler.py`'s round-trip
class. Run the full suite, since a catalogue change ripples into the contract tests
as well.

## 10. Deliberate choices

Four decisions are easy to mistake for bugs:

- **Rect and ellipse are centred on `x, y`.** The origin is the shape's centre, not
  its top-left corner, for both shapes. Polygon points and line endpoints are
  offsets from the same origin, so moving `x/y` moves a whole figure without
  touching its geometry.
- **`z` comes from declaration order.** A shape node with no `z` paints according to
  its index in the `nodes` array — counting every node, not just shapes. Reordering
  nodes in the file restacks the artwork, which is why the editor writes an explicit
  `z` when a scene is imported.
- **Easing belongs to the arriving keyframe.** Interpolation from keyframe A to
  keyframe B uses B's easing, not A's: the curve describes how the value reaches its
  destination. The first keyframe's easing therefore never affects sampling, and
  the last keyframe's easing governs the final segment.
- **Polygon points are local offsets.** `points` are `[x, y]` pairs relative to the
  layer origin, matching the engine's local-space rendering, not absolute scene
  coordinates.

One inconsistency to know about: the `shape.polygon` catalogue help text in both
`blocks.py` and `node-types.js` says points are "in scene space", and its default
points are written as if they were absolute coordinates around the scene centre.
They are compiled and rendered as local offsets, so a fresh polygon with its default
origin of 640, 360 draws offset from where the default points suggest. Treat this
document, `scene.py` and the renderer as authoritative, and read the help string as
stale.
