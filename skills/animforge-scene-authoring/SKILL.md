---
name: animforge-scene-authoring
description: Authors AnimForge scene JSON from scratch with correct coordinates, paint order, centring, keyframe timing and easing; use when an agent must create or repair a scene file rather than render an existing one.
---

# Authoring a scene

A scene is one JSON object describing a canvas and a list of shape layers with optional animation. Only four layer types exist: `rect`, `ellipse`, `polygon`, `line`. There is no text layer, so letterforms and icons are built from polygons or supplied as polygon point lists.

## Coordinate space

1. Units are pixels. Origin is the top-left corner, x grows right, y grows down.
2. Canvas limits: `width` and `height` 8 to 8192, `fps` 1 to 240, `duration` greater than 0 and at most 3600 seconds. Defaults are 1920x1080, 30 fps, 3 seconds.
3. `rect` and `ellipse` are centred on `(x, y)`, so a rect with `w: 200, h: 100` at `x: 500, y: 500` spans 400 to 600 horizontally.
4. `polygon` points and `line` coordinates are offsets from `(x, y)`. A triangle `[[0,-96],[56,48],[-56,48]]` at `(400, 400)` is drawn around that centre, and rotating it by `rotation` spins it in place.
5. Colour is `[r,g,b]` or `[r,g,b,a]` with channels 0 to 255, or a hex string with 3, 6 or 8 digits.

## Paint order

Layers paint in ascending `z`, so a higher `z` covers a lower one. A layer with no `z` gets its index in the `layers` array, which makes document order the default back-to-front order. Equal `z` values keep document order. Set `z` explicitly whenever layers overlap and their order matters, rather than relying on array position surviving edits.

## Keyframes

1. A track is a list of keyframes under `tracks`, keyed by property name: `"tracks": {"x": [{"t": 0, "value": 0}, {"t": 1, "value": 400}]}`.
2. `t` is seconds, not frames, and every keyframe needs both `t` and `value`. Convert with `t = frame / fps`.
3. The easing named on a keyframe governs the segment arriving at that keyframe, so put `easing` on the later keyframe of a pair. An easing on the first keyframe has no effect.
4. Before the first keyframe the first value holds; after the last the last value holds. Nothing extrapolates.
5. Animatable properties: `x`, `y`, `opacity`, `rotation`, `scale`, `radius`, `w`, `h`, `rx`, `ry`, `width`, `x1`, `y1`, `x2`, `y2`, `color`. Animating anything else is an error, and so is giving a property both under `tracks` and under `keyframes`.
6. Geometry must still be present as a static property even when a track animates it: a rect needs static `w` and `h`, an ellipse `rx` and `ry`, a polygon 3 or more `points`, a line `x1`, `y1`, `x2`, `y2`. Validation reads the static value, so omit a static `h` and the scene is rejected no matter what the track says.
7. Keep keyframe times inside `0` to `duration`. A final state reached after `duration` is never seen; land it a frame or two early.
8. To grow a centred shape from a fixed edge, animate size and position together with the same easing. A rect whose bottom must stay at 460 animating `h` from 0 to 240 also animates `y` from 460 to 340, because the centre sits half the height above the base.

## Choosing an easing

| Easing | Motion character | Good for |
| --- | --- | --- |
| `linear` | constant speed | rotation loops, scrubbing, mechanical motion |
| `ease_out` | fast start, settles | entrances, arrivals, default choice |
| `ease_in` | slow start, accelerates | exits, departures, things leaving frame |
| `ease_in_out` | soft at both ends | moves between two positions, pulses |
| `cubic_out` | sharper settle than ease_out | snappy entrances |
| `cubic_in_out` | sharper both ends | confident positional moves |
| `expo_out` | very fast then long settle | UI reveals, counters |
| `back_out` | overshoots then returns | playful entrances, growing bars |
| `elastic_out` | springs past and oscillates | attention-seeking accents |
| `bounce_out` | lands with bounces | drops, impacts |
| `smoothstep` | gentle symmetric ramp | fades, subtle drift |
| `step` | holds, then jumps | hard cuts, typewriter reveals |

Match both ends of a loop: a rotation of 0 to 720 degrees over the duration with `linear` returns to the same visual state, and a pulse that returns to its start value with `ease_in_out` on both legs loops without a seam.

## Worked example: title card

Card, title bar and subtitle bar rise and fade in on a stagger. Every track puts its easing on the arriving keyframe.

```json
{
  "name": "title_card", "width": 1920, "height": 1080, "fps": 30, "duration": 3.0,
  "background": "#0d1117",
  "layers": [
    {"type": "rect", "name": "card", "z": 0, "x": 960, "y": 540, "w": 1280, "h": 420,
     "radius": 24, "color": [22, 27, 34, 255],
     "tracks": {
       "opacity": [{"t": 0, "value": 0}, {"t": 0.9, "value": 1, "easing": "ease_out"}],
       "y": [{"t": 0, "value": 584}, {"t": 0.9, "value": 540, "easing": "ease_out"}]}},
    {"type": "rect", "name": "title_bar", "z": 1, "x": 960, "y": 470, "w": 720, "h": 64,
     "radius": 8, "color": "#e6edf3",
     "tracks": {
       "opacity": [{"t": 0.3, "value": 0}, {"t": 1.1, "value": 1, "easing": "ease_out"}],
       "y": [{"t": 0.3, "value": 494}, {"t": 1.1, "value": 470, "easing": "ease_out"}]}},
    {"type": "rect", "name": "subtitle_bar", "z": 2, "x": 960, "y": 566, "w": 460, "h": 22,
     "radius": 11, "color": "#8b949e",
     "tracks": {
       "opacity": [{"t": 0.55, "value": 0}, {"t": 1.35, "value": 1, "easing": "ease_out"}],
       "y": [{"t": 0.55, "value": 590}, {"t": 1.35, "value": 566, "easing": "ease_out"}]}}
  ]
}
```

## Worked example: spinner

A polygon triangle rotates about its own centre because its points are offsets from `(x, y)`. Two full turns over two seconds at `linear` closes the loop seamlessly, and the ring pulses back to its start radius with `ease_in_out` on both legs.

```json
{
  "name": "spinner", "width": 800, "height": 800, "fps": 60, "duration": 2.0,
  "background": [13, 17, 23, 255],
  "layers": [
    {"type": "ellipse", "name": "pulse", "z": 0, "x": 400, "y": 400, "rx": 120, "ry": 120,
     "color": "#21262d",
     "tracks": {
       "rx": [{"t": 0, "value": 112}, {"t": 1.0, "value": 132, "easing": "ease_in_out"},
              {"t": 2.0, "value": 112, "easing": "ease_in_out"}],
       "ry": [{"t": 0, "value": 112}, {"t": 1.0, "value": 132, "easing": "ease_in_out"},
              {"t": 2.0, "value": 112, "easing": "ease_in_out"}]}},
    {"type": "polygon", "name": "arrow", "z": 1, "x": 400, "y": 400,
     "points": [[0, -96], [56, 48], [-56, 48]], "color": "#58a6ff",
     "tracks": {"rotation": [{"t": 0, "value": 0}, {"t": 2.0, "value": 720, "easing": "linear"}]}}
  ]
}
```

## Worked example: bar chart build

Three bars grow from a shared baseline at y 460. Each bar keeps its base pinned by animating `h` and `y` with the same easing, and the stagger comes from offset start times. The axis is a line whose coordinates are offsets from a layer origin at `(0, 0)`, so they read as absolute pixels.

```json
{
  "name": "bar_growth", "width": 960, "height": 540, "fps": 30, "duration": 2.5,
  "background": "#0d1117",
  "layers": [
    {"type": "line", "name": "axis", "z": 0, "x": 0, "y": 0,
     "x1": 120, "y1": 460, "x2": 840, "y2": 460, "width": 2, "color": "#30363d"},
    {"type": "rect", "name": "bar_a", "z": 1, "x": 220, "y": 340, "w": 90, "h": 240,
     "radius": 4, "color": "#58a6ff",
     "tracks": {
       "h": [{"t": 0.2, "value": 0}, {"t": 1.0, "value": 240, "easing": "ease_out"}],
       "y": [{"t": 0.2, "value": 460}, {"t": 1.0, "value": 340, "easing": "ease_out"}]}},
    {"type": "rect", "name": "bar_b", "z": 1, "x": 420, "y": 370, "w": 90, "h": 180,
     "radius": 4, "color": "#3fb950",
     "tracks": {
       "h": [{"t": 0.35, "value": 0}, {"t": 1.15, "value": 180, "easing": "cubic_out"}],
       "y": [{"t": 0.35, "value": 460}, {"t": 1.15, "value": 370, "easing": "cubic_out"}]}},
    {"type": "rect", "name": "bar_c", "z": 1, "x": 620, "y": 310, "w": 90, "h": 300,
     "radius": 4, "color": "#d29922",
     "tracks": {
       "h": [{"t": 0.5, "value": 0}, {"t": 1.4, "value": 300, "easing": "back_out"}],
       "y": [{"t": 0.5, "value": 460}, {"t": 1.4, "value": 310, "easing": "back_out"}]}}
  ]
}
```

Because `back_out` is applied to both `h` and `y` in the third bar, the overshoot raises the top edge while the base stays on the axis. Mixed easings between the two tracks would make the bar slide off the baseline.

## Check before handing off

Run `animforge validate SCENE.json` on every scene written. It catches unknown layer types, non-animatable properties, malformed keyframes and missing geometry, and exits non-zero with the offending layer named. Done when validation passes and every animated property that defines size or position still has its static counterpart.
