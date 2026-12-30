# Agent Control Centre

`web/js/agent/operations.js` exposes the scene model as named operations that read and
write the studio's scene store. Every operation returns the same envelope, and every
mutation is validated before it is committed, so a rejected call leaves the scene
unchanged.

The studio mounts the human panel from `web/js/agent/panel.js` at the `agent` route
(`#/agent`, or key `4` on the stage shortcuts). The browser console and agents use
`window.animforge = { version, operations }`, created once when the operations module is
imported. `VERSION` is `2.0.0`.

## Creating the API

```js
import { createOperations } from './operations.js';

const operations = createOperations();            // uses the studio store
const isolated = createOperations({ getState, setState }); // custom state
```

`createOperations(deps)` accepts `getState` and `setState`, defaulting to
`web/js/core/store.js`. A mutating operation validates the next scene with
`validateScene` from `web/js/compose/compile.js`; on success it calls `setState({ scene })`
and emits `scene:change`. On failure it returns an error and writes nothing.

If the store holds no scene, operations start from a default canvas: name `scene`,
1280 by 720, 30 fps, 3 seconds, background `#0b0f14`, no layers.

## Response envelope

```json
{ "ok": true, "data": { } }
```

```json
{
  "ok": false,
  "error": {
    "code": "invalid_argument",
    "message": "unknown layer type 'blob'",
    "where": "type",
    "howToFix": "Use one of the four layer types: rect, ellipse, polygon, line."
  }
}
```

| Error code | Meaning |
|---|---|
| `invalid_argument` | A field is missing, the wrong type, or out of range |
| `unsupported` | The request names a capability the engine does not have, such as a text or 3D layer |
| `unknown_object` | A layer name or keyframe time does not exist in the scene |
| `validation_failed` | The change would produce a scene the engine rejects, or would leave no layers |

`where` names the field or path at fault; `howToFix` is guidance text. Both keys are
always present on the error object.

## Operations

Signatures below match `OPERATION_DOCS` in the module and the argument handling in the
implementations.

| Operation | Signature | Success `data` |
|---|---|---|
| `capabilities` | `capabilities()` | Engine description, layer types, animatable properties, easings, scene limits, output formats, unsupported requests |
| `inspectScene` | `inspectScene()` | `{name, width, height, fps, duration, background, layerCount, trackCount, keyframeCount, layers, validation}` |
| `validateScene` | `validateScene({ autofix? })` | `{ok, errorCount, warningCount, errors, warnings, autofixed, applied, summary}` |
| `listLayers` | `listLayers()` | `{count, layers}` |
| `createObject` | `createObject({ type, name?, x?, y?, w?, h?, rx?, ry?, radius?, points?, x1?, y1?, x2?, y2?, width?, color?, opacity?, rotation? })` | `{id, layer}` |
| `deleteObject` | `deleteObject({ id })` | `{deleted, layerCount}` |
| `modifyObject` | `modifyObject({ id, props })` | `{id, layer}` |
| `setPosition` | `setPosition({ id, value: { x, y } })` | `{id, x, y}` |
| `setRotation` | `setRotation({ id, value })` | `{id, rotation}` |
| `setScale` | `setScale({ id, value })` | `{id, scale}` |
| `setOpacity` | `setOpacity({ id, value })` | `{id, opacity}` |
| `setColor` | `setColor({ id, value })` | `{id, color}` |
| `addKeyframe` | `addKeyframe({ layerId, property, time, value, easing? })` | `{layerId, property, key, replaced, keyCount}` |
| `removeKeyframe` | `removeKeyframe({ layerId, property, time })` | `{layerId, property, time, keyCount, trackRemoved}` |
| `setDuration` | `setDuration({ seconds })` | `{seconds, fps, frames}` |
| `setBackground` | `setBackground({ color })` | `{background}` |
| `reorderObject` | `reorderObject({ id, index })` | `{id, index, z, layerCount}` |
| `exportScene` | `exportScene()` | `{scene, bytes}` |
| `importScene` | `importScene(sceneOrJson)` | `{imported, name, layerCount, duration, fps}` |

### Reading the scene

`inspectScene()` returns counts plus one entry per layer, each with `id`, `type`, `z`,
`x`, `y`, `color`, `opacity`, `geometry`, `trackCount`, `keyframeCount` and `tracks` as
`[{ property, keyCount }]`. Its `validation` block is `{ok, errorCount, warningCount,
errors, warnings}`, where each error is `{where, why, howToFix, autoFixable}` and each
warning describes a non-fatal oddity such as an opacity outside 0..1, an empty track, or a
keyframe beyond the scene duration.

`validateScene({ autofix: true })` replaces unknown easing names with `linear` and
commits the repaired scene when that makes it valid. Only easings are auto-fixed;
everything else is reported with advice. The success data includes `autofixed`, a list of
`{where, from, to}`, and `applied`, whether the repair was written.

`listLayers()` returns the same layer descriptions as `inspectScene()`.

### Editing the scene

`createObject` accepts exactly `rect`, `ellipse`, `polygon` and `line`. A generated name
is used when `name` is omitted; names must be unique and non-empty. A colour value is a
non-empty string such as `#rrggbb`, or an `[r,g,b(,a)]` array. Opacity is 0..1.

Names that describe capabilities the engine does not have return `unsupported`, not
`invalid_argument`: among them `text`, `image`, `video`, `sphere`, `cube`, `mesh`,
`model`, `camera`, `light`, `particle`, `group` and `audio`. The message explains the
engine limitation. `capabilities().unsupported` lists broader unsupported requests, each
with a `reason` and a `suggestion`.

`modifyObject` merges static fields onto a layer. It refuses to change `type`, `tracks`,
`keyframes` or `id`; use `addKeyframe` for animation and create a new layer to change
type. Renaming is allowed through `props.name`, subject to the uniqueness rule.

`deleteObject` cannot remove the last layer: the scene needs at least one, so that call
returns `validation_failed`.

`setScale` accepts zero or greater; `setOpacity` accepts 0..1; `setRotation` accepts any
finite number of degrees. `setPosition` sets `x` and `y` together.

`addKeyframe` accepts a property from the animatable list (`x`, `y`, `opacity`,
`rotation`, `scale`, `radius`, `w`, `h`, `rx`, `ry`, `width`, `x1`, `y1`, `x2`, `y2`,
`color`). A keyframe at an existing time replaces it, which sets `replaced: true`. The
easing defaults to `linear` and must be a known name. Keyframes stay sorted by time.
`removeKeyframe` matches the time exactly; removing the last keyframe deletes the track and
sets `trackRemoved: true`.

`reorderObject` moves a layer within the paint order and renumbers every layer's `z` to
match the list. `setDuration` accepts seconds in `(0, 3600]` and reports the resulting
frame count from the scene's fps.

`exportScene` returns the scene object and the length of its JSON text. `importScene`
takes a scene object, JSON text, or `{ json }`, validates it, and commits it only when
valid.

## Worked example

This sequence was run in Node against `createOperations` with injected state, importing
`web/js/agent/operations.js` directly. The responses below are the actual output.

```js
import { createOperations } from './web/js/agent/operations.js';

let state = { scene: null };
const ops = createOperations({
  getState: () => state,
  setState: (patch) => { state = { ...state, ...patch }; },
});

ops.createObject({ type: 'rect', name: 'card', x: 640, y: 360,
  w: 480, h: 280, radius: 24, color: '#161b22' });
ops.setPosition({ id: 'card', value: { x: 640, y: 300 } });
ops.addKeyframe({ layerId: 'card', property: 'y', time: 0, value: 420, easing: 'back_out' });
ops.addKeyframe({ layerId: 'card', property: 'y', time: 0.9, value: 300, easing: 'back_out' });
ops.validateScene({});
console.log(JSON.stringify(ops.exportScene(), null, 2));
```

`createObject` returned:

```json
{
  "ok": true,
  "data": {
    "id": "card",
    "layer": {
      "id": "card",
      "type": "rect",
      "z": 0,
      "x": 640,
      "y": 360,
      "color": "#161b22",
      "opacity": 1,
      "geometry": { "w": 480, "h": 280, "radius": 24 },
      "trackCount": 0,
      "keyframeCount": 0,
      "tracks": []
    }
  }
}
```

The first `addKeyframe` returned:

```json
{
  "ok": true,
  "data": {
    "layerId": "card",
    "property": "y",
    "key": { "t": 0, "value": 420, "easing": "back_out" },
    "replaced": false,
    "keyCount": 1
  }
}
```

`validateScene({})` returned:

```json
{
  "ok": true,
  "data": {
    "ok": true,
    "errorCount": 0,
    "warningCount": 0,
    "errors": [],
    "warnings": [],
    "autofixed": [],
    "applied": false,
    "summary": "scene is valid; 0 warning(s)"
  }
}
```

`exportScene()` returned the committed scene:

```json
{
  "ok": true,
  "data": {
    "scene": {
      "name": "scene",
      "width": 1280,
      "height": 720,
      "fps": 30,
      "duration": 3,
      "background": "#0b0f14",
      "layers": [
        {
          "type": "rect",
          "name": "card",
          "z": 0,
          "x": 640,
          "y": 300,
          "w": 480,
          "h": 280,
          "radius": 24,
          "color": "#161b22",
          "opacity": 1,
          "rotation": 0,
          "tracks": {
            "y": [
              { "t": 0, "value": 420, "easing": "back_out" },
              { "t": 0.9, "value": 300, "easing": "back_out" }
            ]
          }
        }
      ]
    },
    "bytes": 320
  }
}
```

Calling `createObject({ type: 'text' })` in the same session returned `ok: false` with
code `unsupported` and the message `'text' layers are not supported: Text is not a layer
type; the four layer types are rect, ellipse, polygon and line.` The scene was unchanged.

## The panel

`web/js/agent/panel.js` exports `mount(host, opts)`. It uses `opts.operations` when given,
otherwise creates its own operations over the studio store. The panel lists every entry in
`OPERATION_DOCS`, fills the argument box with that entry's example, and runs the real
operation with the JSON from the box. The response is printed as JSON; a parse failure is
reported as panel status because no call was made. It also copies a plain-text API
reference built from `OPERATION_DOCS` and `capabilities()`.

## Limits

- Operations act on one scene in the store. There is no multi-document or undo stack here.
- There is no file access. `importScene` and `exportScene` exchange objects and JSON text
  with the caller.
- Requests outside the 2D shape model are refused rather than approximated. See
  `capabilities().unsupported` for the catalogue and the suggested alternatives.
