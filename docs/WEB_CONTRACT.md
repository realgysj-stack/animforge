# Web Studio Contract

Authoritative interface spec for the AnimForge web studio (`web/`). Every file in the
studio is implemented against this document. If something here conflicts with a
comment elsewhere, this document wins.

## 1. Hard rules

1. **No build step, no dependencies, no CDN.** Plain ES modules and CSS. Nothing is
   fetched from the network at runtime except the AnimForge HTTP API on the same origin.
2. **No globals.** Modules communicate through imports and the event bus. The only
   global read is `window.ANIMFORGE_API` (optional API base URL string, default `""`).
3. **ES module syntax only.** `export function name(...)`, `export const name = ...`,
   `export class Name`. Imports must be relative, end in `.js`, and only import names a
   target module actually exports. The import graph is checked by
   `tests/test_web_modules.py`; a broken import fails CI.
4. **One file per module.** Each agent owns exactly the files named in its brief. Never
   edit another module's file. Never run `git` commands.
5. **DOM safety.** Never assign untrusted text with `innerHTML`. Use `textContent` or
   `dom.el` children. `innerHTML` is allowed only for static markup authored in the file
   itself.
6. **Accessibility.** Interactive controls are real `<button>`, `<input>`, `<select>`,
   `<label>` elements, keyboard reachable, with `aria-label` where the label is visual
   only. No click handlers on bare `<div>` without `role="button"` and `tabindex="0"`.
7. **Resize-safe.** All layout uses flex/grid with `min-width: 0` where needed. Nothing
   may overflow its panel horizontally; wide content scrolls in its own container.
8. **Comments** explain why, not what. No commented-out code. No `TODO` left behind.
9. **Style.** 2-space indent, semicolons, single quotes in JS. Python: 4 spaces, PEP 8,
   `from __future__ import annotations`, type hints on public functions.
10. **No secrets, no telemetry, no analytics, no external fonts** (system font stack).

## 2. File map

```
web/
  index.html
  favicon.svg
  styles/tokens.css          (given)
  styles/base.css
  styles/layout.css
  styles/components.css
  styles/compose.css
  styles/code.css
  styles/render.css
  styles/responsive.css
  styles/preview-live.css
  styles/review.css
  styles/agent.css
  styles/templates.css
  styles/device.css
  js/app.js                  (given: shell, routing, mounting)
  js/core/bus.js             (given)
  js/core/store.js           (given)
  js/core/api.js             (given)
  js/core/dom.js             (given)
  js/core/format.js          (given)
  js/core/icons.js
  js/core/keys.js
  js/ui/tabs.js
  js/ui/toast.js
  js/ui/modal.js
  js/ui/field.js
  js/ui/slider.js
  js/ui/table.js
  js/ui/sparkline.js
  js/ui/tooltip.js
  js/ui/empty.js
  js/ui/menu.js
  js/ui/tree.js
  js/ui/split.js
  js/compose/stage.js
  js/compose/toolbar.js
  js/compose/graph.js
  js/compose/node-types.js
  js/compose/editor.js
  js/compose/edges.js
  js/compose/palette.js
  js/compose/inspector.js
  js/compose/compile.js
  js/compose/preview.js
  js/compose/templates.js
  js/compose/gizmo.js
  js/compose/hit-test.js
  js/compose/timeline.js
  js/compose/tracks.js
  js/compose/keyframes.js
  js/compose/history.js
  js/compose/scene-io.js
  js/code/stage.js
  js/code/toolbar.js
  js/code/editor.js
  js/code/highlight.js
  js/code/registry.js
  js/code/langs/<lang>.js    (one file per language)
  js/code/snippets.js
  js/code/json-editor.js
  js/code/validate.js
  js/render/stage.js
  js/render/mode.js
  js/render/toolbar.js
  js/render/settings.js
  js/render/estimate.js
  js/render/queue.js
  js/render/progress.js
  js/render/optimize.js
  js/render/formats.js
  js/render/targets.js
  js/render/report.js
  js/render/history.js
  js/preview/live.js
  js/review/notes.js
  js/review/panel.js
  js/agent/operations.js
  js/agent/panel.js
```

`(given)` files are frozen: read them, never edit them.

## 3. Design tokens

All styling uses the custom properties in `styles/tokens.css`. Never hardcode a colour.
Key tokens: `--af-bg`, `--af-bg-elev`, `--af-bg-sunken`, `--af-surface`, `--af-surface-2`,
`--af-border`, `--af-border-strong`, `--af-text`, `--af-text-dim`, `--af-text-mute`,
`--af-accent`, `--af-accent-strong`, `--af-accent-soft`, `--af-ok`, `--af-warn`,
`--af-danger`, `--af-info`, `--af-stage-1`, `--af-stage-2`, `--af-stage-3`, `--af-radius-sm`,
`--af-radius-md`, `--af-radius-lg`, `--af-space-1`..`--af-space-8`, `--af-font-sans`,
`--af-font-mono`, `--af-shadow-1`, `--af-shadow-2`, `--af-header-h`, `--af-timeline-h`,
`--af-focus`. Sizes use `rem`/`px`; spacing uses the space tokens.

Colour space: dark UI, slate base, amber accent for stage 1 (compose), cyan for stage 2
(code), violet for stage 3 (render). Text contrast must stay ≥ 4.5:1 on its own surface.

Class naming: `af-<block>`, elements `af-<block>__<element>`, modifiers
`af-<block>--<modifier>`. A module only styles its own block. Stage areas use
`af-compose__*`, `af-code__*`, `af-render__*`.

## 4. Root DOM

`web/index.html` provides:

- `#app-header` — brand, `#stage-nav`, `#server-status`, `#header-actions`
- `main#main` — three `<section class="stage" data-stage="...">`: `#stage-compose`,
  `#stage-code`, `#stage-render` (all `hidden` except the active one)
- `#toast-root`, `#modal-root`

`app.js` calls `mount(root)` on the active stage module and `unmount()` on the previous
one. Stage modules own everything inside their section. `app.js` also sets
`document.body.dataset.route` to the active route.

## 5. Core modules (given, frozen)

### `core/bus.js`
```js
export const bus = { on(type, fn), once(type, fn), off(type, fn), emit(type, detail) };
```
`on` returns an unsubscribe function.

### `core/store.js`
```js
export function getState();                 // current frozen-ish state object
export function setState(patch);            // shallow merge, emits 'state:change' {state, patch}
export function setPath(path, value);       // dotted path write, emits 'state:change'
export function select(path);               // dotted path read
export function subscribe(fn);              // fn(state) on every change; returns unsubscribe
export function resetState();
```

### `core/api.js`
```js
export const API_BASE;
export async function get(path);            // GET, JSON, throws ApiError
export async function post(path, body);     // POST JSON, throws ApiError
export class ApiError extends Error { status; payload; }
export const api = {
  health(), presets(), encoders(), backends(), schema(), tools(), blocks(),
  validate(sceneOrOpts), render(body), compile(graph), optimize(body), estimate(body),
  deliveryTargets(),
};
```
All methods return parsed JSON. `validate` accepts `{scene}` or `{scene_path}`.

### `core/dom.js`
```js
export function el(tag, attrs = {}, ...children);  // attrs: class/className, text, style obj,
                                                   // dataset obj, on:{event:fn}, aria-*/other attrs
export function qs(sel, root = document);
export function qsa(sel, root = document);
export function clear(node);
export function on(node, type, fn, opts);
export function frag(...children);
export function svg(tag, attrs = {}, ...children); // namespaced SVG element
```

### `core/format.js`
```js
export function fmtBytes(n);        // "1.4 MB"
export function fmtNum(n, digits);  // thousands separated
export function fmtDuration(sec);   // "1.2 s" / "2 m 05 s"
export function fmtPercent(x);      // 0.42 -> "42%"
export function clamp(x, lo, hi);
```

## 6. State shape

```js
{
  route: 'compose' | 'code' | 'render',
  scene: { ...AnimForge scene JSON... },
  graph: { version: 1, scene: {...}, nodes: [...], edges: [...] },
  selection: { nodeId: null, layerName: null },
  playhead: { time: 0, playing: false },
  code: { lang: 'python', mode: 'client' | 'scene' | 'snippet', source: '' },
  render: { preset: 'standard', format: 'mp4', backend: 'auto', scale: null,
            mb: null, crf: null, fps: null, jobs: 1, out: '', target: 'web' },
  server: { online: false, version: '', backends: [], encoders: [], presets: [],
            delivery: [], blocks: null },
  ui: { zoom: 1, panX: 0, panY: 0, tool: 'select', composeTab: 'graph' | 'timeline' }
}
```

Bus event types (payload in parentheses):
`state:change` (state, patch), `scene:change` (scene), `graph:change` (graph),
`selection:change` (selection), `playhead:change` (playhead), `route:change` (route),
`server:status` (server), `render:queued` (job), `render:progress` (job),
`render:done` (job), `render:error` (job), `toast` ({kind, message}),
`compile:done` ({ok, scene, errors, warnings}), `code:change` ({lang, source}).

## 7. Data models

### 7.1 Scene JSON
Defined by `src/animforge/scene.py` and printed by `GET /schema`. Shapes `rect`,
`ellipse`, `polygon`, `line`; `x`,`y` are layer origin, rect/ellipse are centred there;
`z` paint order; animatable props `x y opacity rotation scale radius w h rx ry width x1 y1
x2 y2 color`; tracks are `{"<prop>": [{"t","value","easing"}]}`. Easings: `linear`,
`ease_in`, `ease_out`, `ease_in_out`, `cubic_in`, `cubic_out`, `cubic_in_out`, `expo_out`,
`back_out`, `elastic_out`, `bounce_out`, `smoothstep`, `step`.

### 7.2 Block graph
```json
{
  "version": 1,
  "scene": {"name":"card","width":1280,"height":720,"fps":30,"duration":3,"background":"#0b0f14"},
  "nodes": [
    {"id":"n1","type":"shape.rect","x":80,"y":60,
     "params":{"name":"card","x":640,"y":300,"w":520,"h":180,"radius":28,"color":"#161b22","z":0}},
    {"id":"n2","type":"anim.keyframe","x":80,"y":260,
     "params":{"property":"y","t":0,"value":340,"easing":"back_out"}}
  ],
  "edges": [{"id":"e1","from":"n2","fromPort":"out","to":"n1","toPort":"keyframes"}]
}
```
`nodes[].x/y` are canvas positions only (never compiled). Edge ports are the `id` values
from the node catalog. Node ids are unique strings; edges reference existing nodes.

### 7.3 Node catalog (`GET /blocks`)
```json
{"version":1,"nodes":[{"type":"shape.rect","label":"Rectangle","category":"shape",
  "stage":1,"description":"...","params":{"x":{"type":"number","default":640,"label":"X"},
  "color":{"type":"color","default":"#ffffff"},"points":{"type":"points"}},
  "inputs":[{"id":"keyframes","label":"Keyframes","multiple":true}],
  "outputs":[{"id":"out","label":"Layer"}]}]}
```
Param types: `number`, `int`, `string`, `text`, `color`, `enum` (with `options`), `points`,
`bool`. Optional keys: `min`, `max`, `step`, `options`, `label`, `help`.

Node types (exact): `scene.output`, `shape.rect`, `shape.ellipse`, `shape.polygon`,
`shape.line`, `anim.track`, `anim.keyframe`. Ports:
- every `shape.*`: input `keyframes` (multiple), output `out`
- `anim.track`: params `property`, `easing`; inputs `keyframes` (multiple); output `out`
- `anim.keyframe`: params `property`, `t`, `value`, `easing`; output `out`
- `scene.output`: inputs `layers` (multiple); no output

### 7.4 Compile semantics
`compile_scene(graph)` → `{ok, scene, errors, warnings}`; each error `{node, message}`.

1. Scene metadata comes from `graph.scene`, validated with the same ranges as the engine
   (size 8..8192, fps 1..240, duration 0<d<=3600).
2. Every `shape.*` node becomes one layer: `type` from the suffix, static geometry and
   style from `params`, `name` from `params.name` or the node id, `z` default = node index.
3. Tracks attach through `anim.track` nodes via `track.out -> shape.keyframes`; keyframes
   attach to a track via `keyframe.out -> track.keyframes`, or straight to a shape
   (`keyframe.out -> shape.keyframes`) where they form an implicit track grouped by the
   keyframe's `property`.
4. A track's property comes from the track node; every keyframe under it must either match
   or omit `property` (omitted inherits the track's). Mismatch is an error.
5. Two tracks producing the same property on the same layer is an error.
6. Keyframes need numeric `t` and a `value`; tracks need at least one keyframe; a track
   with no keyframes is a warning and is dropped.
7. Keyframes are sorted by `t`. Easing must be a known easing name (error otherwise).
8. Keyframes and tracks not connected to a shape are warnings, not errors.
9. The compiled scene must validate against `animforge.scene.Scene`. Numeric coercion
   failures are errors naming the node.

### 7.5 Optimise + delivery
`GET /delivery` → `{"targets":[{"id":"web","label":"Web player","description":"...",
"format":"webm","quality":"preview","max_width":1280,"max_fps":30,"crf":32,"notes":["..."]}]}`
with ids `web`, `social`, `broadcast`, `archive`, `mobile`, `email`.

`POST /optimize_export` body `{scene|scene_path, target, max_mb?, max_seconds?,
max_width?}` → `{target, recommended:{quality, format, scale, fps, crf, mb},
alternatives:[{...}], estimate:{frames,width,height,pixels,work_units,
estimated_seconds,estimated_bytes}, notes:[...]}`.

`POST /estimate` body `{scene|scene_path, quality, scale?, mb?, fps?, format?}` →
`{frames,width,height,pixels,work_units,estimated_seconds,estimated_bytes}`.

`POST /compile` body `{graph}` → `{ok, scene?, errors, warnings}`.

## 8. Stage module contract

Every stage module exports exactly `mount(root)` returning `{ unmount() }`. `root` is the
stage `<section>`. `mount` builds DOM inside `root`, subscribes to the bus, and starts any
timers/observers it needs; `unmount` removes its DOM, unsubscribes, stops timers.

Each stage composes its submodules. Submodule signatures are fixed below; the stage module
owns layout containers (`.af-compose__graph`, `.af-compose__inspector`, etc.) and passes
those elements to submodules.

### 8.1 Compose (`js/compose/*.js`)
| Module | Exports |
|---|---|
| `stage.js` | `mount(root)` |
| `toolbar.js` | `mount(el)` → `{unmount, setBusy(bool)}`; buttons: `#af-compose-run` (compile), `#af-compose-import`, `#af-compose-export`, `#af-compose-example` |
| `graph.js` | `createGraph(scene?)`, `addNode(graph,type,x,y,params?)`, `removeNode(graph,id)`, `moveNode(graph,id,x,y)`, `addEdge(graph,from,fromPort,to,toPort)`, `removeEdge(graph,id)`, `getNode(graph,id)`, `nodesOfType(graph,type)`, `edgesInto(graph,nodeId,port)`, `topoOrder(graph)`, `cloneGraph(graph)`, `serialize(graph)`, `parseGraph(json)`, `graphStats(graph)` |
| `node-types.js` | `NODE_TYPES` (map type → def, same shape as catalog), `getType(type)`, `portList(type)`, `defaultParams(type)`, `TOOLBAR_GROUPS` |
| `editor.js` | `mount(el, opts)` → `{unmount, setGraph(graph), getGraph(), render(), fit(), focusNode(id), getView()}`; renders DOM nodes (`div.af-node`) inside a transformed `div.af-graph__layer` and hands the SVG edge layer (`svg.af-graph__edges`) to `edges.js`; pan with background drag or space-drag, wheel zoom 0.25–2 around the cursor, node drag, click select, shift-click multi-select, Delete removes selected node via `graph.removeNode` |
| `edges.js` | `edgePath(from, to, opts)`, `renderEdges(svg, graph, layout, opts)`, `EDGE_STYLE`; `from`/`to` are `{x,y}` anchor points, paths are SVG `d` strings with horizontal bezier control points, each path carries `data-edge-id` and class `af-edge` (plus `af-edge--active`) |
| `palette.js` | `mount(el, opts)` → `{unmount, setFilter(text)}`; lists `TOOLBAR_GROUPS`, emits `palette:add` with `{type}` |
| `inspector.js` | `mount(el)` → `{unmount, setSelection(id)}`; renders fields for the selected node from `NODE_TYPES`, writes through `graph` helpers and emits `graph:change` |
| `compile.js` | `compileGraph(graph)` → `{ok, scene, errors, warnings}`; mirrors §7.4 exactly; `validateScene(scene)` → `{ok, errors}` |
| `preview.js` | `mount(el)` → `{unmount, setScene(scene), seek(t), play(), pause(), isPlaying(), setSize(w,h)}`; draws with Canvas 2D sampling tracks at time t |
| `gizmo.js` | `drawGizmo(ctx, layer, view)`, `hitGizmo(layer, view, x, y)`, `applyDrag(layer, dx, dy, mode)` |
| `hit-test.js` | `rectAt(p, x, y)`, `ellipseAt(p, x, y)`, `polygonAt(p, pts, x, y)`, `lineAt(p, x, y, tol)`, `layerAt(layer, x, y)` |
| `timeline.js` | `mount(el, opts)` → `{unmount, setScene(scene), setTime(t), getTime(), zoom(factor)}`; emits `playhead:change` |
| `tracks.js` | `buildTracks(scene)` → `[{layer, property, keys}]`, `addKeyframe(track, t, value, easing)`, `removeKeyframe(track, index)`, `keysAt(track, t)` |
| `keyframes.js` | `mount(el, opts)` → `{unmount, setTrack(track)}`; edits one track's keys |
| `history.js` | `createHistory(limit)` → `{push(snapshot), undo(), redo(), canUndo(), canRedo(), reset(snapshot)}` |
| `scene-io.js` | `downloadJson(name, obj)`, `readJsonFile(file)`, `sceneFromGraph(graph)`, `graphFromScene(scene)`, `EXAMPLES` (list of `{id,label,graph}`) |

`graphFromScene(scene)` must round-trip: `compileGraph(graphFromScene(s))` reproduces `s`
modulo node ids and default values.

### 8.2 Code (`js/code/*.js`)
| Module | Exports |
|---|---|
| `stage.js` | `mount(root)` |
| `toolbar.js` | `mount(el)` → `{unmount, setLang(id), setMode(mode)}` |
| `editor.js` | `mount(el)` → `{unmount, setValue(text), getValue(), setLanguage(id), revealLine(n)}`; textarea over a highlighted `<pre>`, line numbers, tab inserts two spaces |
| `highlight.js` | `tokenize(source, langId)` → `[{text, kind}]` with kinds `plain, keyword, string, comment, number, type, function, operator, punctuation`; `toHtml(tokens)` → escaped HTML string; `LANGS` (map langId → `{keywords:[], types:[], lineComment, blockComment:[start,end], strings:[]}`) |
| `registry.js` | `LANGUAGES` (array of `{id, label, ext, family}`), `getLanguage(id)`, `loadLanguage(id)` → `Promise<module>` |
| `langs/<id>.js` | default export `{id, label, ext, family, client(opts), snippet(opts)}`; see §8.3 |
| `snippets.js` | `curlSnippet(opts)`, `pythonSnippet(opts)`, `jsSnippet(opts)`, `mcpConfig(opts)`, `cliSnippet(opts)`, `sceneSnippet(scene)` |
| `json-editor.js` | `mount(el)` → `{unmount, setValue(obj), getValue(), validate()}` → `{ok, errors:[{line,message}]}` |
| `validate.js` | `validateScene(scene)` → `{ok, errors:[{path, message}]}`, `SCENE_RULES` (list of `{path, test, message}`) |

`opts` for language clients: `{baseUrl, scenePath, format, quality, out}`. Generated
clients must be complete, runnable files: imports, a `render()` call against
`POST /render` with the scene path, a health check, and error handling. No placeholders
like `YOUR_CODE_HERE`.

### 8.3 Language modules
`web/js/code/langs/<id>.js` default-exports:
```js
export default {
  id: 'csharp', label: 'C#', ext: 'cs', family: 'dotnet',
  client(opts) { return '...full source...'; },   // runnable REST client
  snippet(opts) { return '...short snippet...'; } // 5-20 lines, same language
};
```
Ids required (one file each): `csharp, cpp, c, python, javascript, typescript, rust, go,
java, kotlin, swift, ruby, php, lua, perl, r, julia, haskell, scala, elixir, dart, zig,
bash, powershell`.
`registry.js` lists all 24 with `{id,label,ext,family}` and lazy-imports them.

### 8.4 Render (`js/render/*.js`)
| Module | Exports |
|---|---|
| `stage.js` | `mount(root)` |
| `toolbar.js` | `mount(el)` → `{unmount, setBusy(bool)}`; `#af-render-start`, `#af-render-cancel` |
| `settings.js` | `mount(el)` → `{unmount, getSettings(), setSettings(patch), validate()}`; fields for preset, format, backend, scale, mb, crf, fps, jobs, out |
| `estimate.js` | `mount(el)` → `{unmount, setScene(scene), refresh()}`; shows frames/size/time from `/estimate` with local fallback |
| `queue.js` | `createQueue({onChange})` → `{add(job), cancel(id), list(), clear(), start(), stop()}`; one job at a time, statuses `queued|running|done|error|cancelled` |
| `progress.js` | `mount(el)` → `{unmount, begin(job), update(job), finish(job), fail(job)}` |
| `optimize.js` | `mount(el)` → `{unmount, setScene(scene), refresh(target)}`; renders recommendation + alternatives from `/optimize_export`, apply button writes to render settings |
| `formats.js` | `mount(el)` → `{unmount, refresh()}`; table from `/encoders` with availability and reason |
| `targets.js` | `mount(el)` → `{unmount, refresh(), getSelected()}`; delivery target cards from `/delivery` |
| `report.js` | `buildReport(job)` → `{title, rows:[{label,value}], text}`, `downloadReport(job)` |
| `history.js` | `mount(el)` → `{unmount, add(job), list(), clear()}`; recent renders kept in memory |

## 9. UI component contracts

Each `js/ui/*.js` module exports `mount(el, opts)` → `{unmount, update?(...) }` plus the
helpers listed. Components must use these class names and structure so `components.css`
matches:

- `tabs.js` — `mount(el,{tabs,value,onChange})`, `setValue(id)`; DOM `.af-tabs` >
  `button.af-tab` (+ `.af-tab--active`, `aria-selected`).
- `toast.js` — `mount(root)` → `{unmount, show({kind,message,timeout})}`; `.af-toast`,
  `.af-toast--ok|warn|danger|info`, `.af-toast__msg`, `.af-toast__close`.
- `modal.js` — `mount(root)` → `{unmount, open({title, body, actions}), close()}`;
  `.af-modal-backdrop`, `.af-modal`, `.af-modal__title`, `.af-modal__body`,
  `.af-modal__actions`; focus-trapped, Escape closes.
- `field.js` — `mount(el,{label,type,value,min,max,step,options,help,onChange})`,
  `setValue(v)`, `getValue()`; `.af-field`, `.af-field__label`, `.af-input`,
  `.af-select`, `.af-checkbox`, `.af-field__help`.
- `slider.js` — `mount(el,{label,min,max,step,value,onChange})`, `setValue(v)`;
  `.af-slider`, `.af-slider__label`, `.af-slider__value`, `input[type=range].af-range`.
- `table.js` — `mount(el,{columns,rows,empty})`, `setRows(rows)`; `.af-table` with
  `thead`/`tbody`, `.af-table__empty`, cell classes from `column.className`.
- `sparkline.js` — `mount(el,{values,width,height,label})`, `setValues(values)`; renders
  an SVG `.af-spark` with `polyline.af-spark__line`.
- `tooltip.js` — `attach(el, text)`, `detach(el)`; `.af-tooltip` positioned fixed,
  `role="tooltip"`.
- `empty.js` — `mount(el,{icon,title,message,action})`, `setMessage(msg)`;
  `.af-empty`, `.af-empty__title`, `.af-empty__msg`, `.af-empty__action`.
- `menu.js` — `mount(el,{items,onSelect})`, `open(x,y)`, `close()`; `.af-menu`,
  `.af-menu__item`, `.af-menu__sep`.
- `tree.js` — `mount(el,{items,onSelect})`, `setItems(items)`, `setSelected(id)`;
  `.af-tree`, `.af-tree__item`, `.af-tree__item--selected`, `.af-tree__toggle`.
- `split.js` — `mount(el,{direction,panes})` → `{unmount, setSizes(sizes)}`;
  `.af-split`, `.af-split__pane`, `.af-split__handle`; draggable, keyboard resizable
  (arrow keys on the handle), sizes in percent, min 10%.
- `icons.js` — `icon(name, size)` → SVG element; `ICON_NAMES`; names: `play`, `pause`,
  `stop`, `plus`, `minus`, `trash`, `download`, `upload`, `settings`, `film`, `code`,
  `blocks`, `layers`, `clock`, `check`, `x`, `alert`, `info`, `chevron-right`,
  `chevron-down`, `zoom-in`, `zoom-out`, `fit`, `undo`, `redo`, `copy`, `external`,
  `spark`, `cpu`, `gpu`, `file`.
- `keys.js` — `install(map, opts)` → `{uninstall}`; `isTypingTarget(el)`; combos like
  `'mod+z'`, `'space'`, `'shift+arrowup'`.

## 10. Backend contract

New Python modules in `src/animforge/`:

- `blocks.py` — `NODE_CATALOG` (dict, shape per §7.3), `node_types()`,
  `default_params(type)`, `ANIMATABLE_PROPERTIES`, `EASING_NAMES`, `catalog_json()`.
  Must stay consistent with `scene.ANIMATABLE` and `easing.EASINGS`; a test asserts it.
- `compiler.py` — `compile_scene(graph)` → dict per §7.4/§7.5; `CompilerError`; no I/O.
- `delivery.py` — `DELIVERY_TARGETS` dict with the six ids in §7.5, `targets_json()`,
  `get_target(id)`; validation of ids.
- `optimize.py` — `estimate_render(scene, quality='standard', **overrides)` →
  `{frames,width,height,pixels,work_units,estimated_seconds,estimated_bytes}` and
  `optimize_export(scene, target='web', **constraints)` → §7.5 payload; pure functions,
  documented heuristic constants, no rendering.
- `webapp.py` — `WEB_ROOT` (abs path to repo `web/`), `resolve(path)` → abs file path or
  None (path-traversal safe), `content_type(path)`, `serve(path)` → `(status, headers,
  body_bytes)` with SPA fallback to `index.html` for extension-less paths,
  `is_asset(path)`; no HTTP server of its own.

HTTP routes added by `server.py` (JSON unless noted):
`GET /` and `GET /app/*` → static studio (HTML/CSS/JS/SVG, correct content types, `no-store`
for `index.html`), `GET /blocks`, `GET /delivery`, `POST /compile`, `POST /estimate`,
`POST /optimize_export`. Existing routes unchanged. CORS stays `*`. Errors keep the
`{"error": "..."}` shape with 4xx/5xx.

CLI: `animforge web [--host H] [--port P] [--no-browser]` starts the REST server and
prints the studio URL. `animforge --version` unchanged.

Registry tools added in `tools.py`: `compile_scene_graph`, `estimate_render`,
`optimize_export`, `list_delivery_targets`.

## 11. Quality bar

- Python: `PYTHONPATH=src python3 -m unittest discover -s tests -v` stays green; new
  modules ship tests covering the happy path, boundaries and error paths.
- JS: `node --input-type=module --check < web/js/<file>.js` passes for every file you
  write. Run it before reporting.
- No `console.log` left in shipped code (errors may use `console.warn`).
- Every list/table/panel handles the empty, loading and error states.
- Numbers shown to users are formatted with `format.js`; units are explicit.
- Interactive controls have visible focus states (`:focus-visible`).

## 12. Reporting

Report back to the orchestrator with: files written, the verification command you ran and
its result, any contract ambiguity you resolved, and anything a reviewer must check. Keep
it under 12 lines. Do not report success for something you did not run.

## 13. Stage layout classes (normative)

Stage modules must build their top-level layout with these exact container classes so the
stylesheet can place them. Each container is a plain `<div>` owned by the stage module;
submodules mount inside them.

Shell (built by `app.js`, styled by `layout.css`): `.app-header`, `.app-brand`,
`.app-brand__mark`, `.app-brand__name`, `.app-brand__tag`, `.stage-nav`, `.stage-nav__btn`,
`.stage-nav__btn--active`, `.stage-nav__label`, `.app-header__spacer`, `.app-header__actions`,
`.server-status`, `.server-status--online`, `.server-status--offline`, `.server-status__dot`,
`.server-status__text`, `.app-main`, `.stage`, `.stage-loading`, `.stage-loading__spinner`,
`.stage-error`, `.stage-error__title`, `.stage-error__msg`, `.toast-root`, `.skip-link`.

Compose (`compose.css`): `.af-compose` (grid root), `.af-compose__toolbar`,
`.af-compose__palette`, `.af-compose__graph`, `.af-compose__inspector`,
`.af-compose__timeline`, `.af-compose__preview`.

Code (`code.css`): `.af-code` (grid root), `.af-code__toolbar`, `.af-code__sidebar`,
`.af-code__editor`, `.af-code__output`, `.af-code__status`.

Render (`render.css`): `.af-render` (grid root), `.af-render__toolbar`,
`.af-render__settings`, `.af-render__main`, `.af-render__side`, `.af-render__history`.

Shared panels (`components.css`): `.af-panel`, `.af-panel__header`, `.af-panel__title`,
`.af-panel__actions`, `.af-panel__body`, `.af-panel--flush`, `.af-toolbar`, `.af-toolbar__group`,
`.af-toolbar__spacer`, `.af-badge` (+ `--ok --warn --danger --info`), `.af-kbd`, `.af-mono`,
`.af-hint`, `.af-divider`.

Responsive behaviour: below 1100px the compose inspector collapses under the graph and the
render side column stacks; below 820px every stage becomes a single column with the
timeline scrollable; the stage nav keeps all three tabs visible.
