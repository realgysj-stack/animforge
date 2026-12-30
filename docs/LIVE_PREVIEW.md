# Live Preview

`web/js/preview/live.js` is a playback panel for a compiled scene. It draws through the
same renderer the compose stage uses (`compose/preview.js`) and owns only the clock,
transport controls and frame capture, so the preview cannot drift from what compose
shows.

This document describes the module as it exists. No stage mounts it in the current build;
it is mounted by importing `mount` from `web/js/preview/live.js`.

## Mounting

```js
import { mount } from '../preview/live.js';

const preview = mount(hostElement, { scene, fps: 30, onTime });
preview.setScene(compiledScene);
// preview.unmount() when the host goes away
```

`mount(host, opts)` throws if `host` has no `appendChild`. Options:

| Option | Type | Effect |
|---|---|---|
| `scene` | object | Initial scene, passed to `setScene` |
| `fps` | number | Frame rate used by the step buttons; defaults to 30. It is not read from the scene |
| `onTime` | function | Called as `onTime(time, duration)` after every time change |
| `labels` | object | Overrides for control text: `play`, `pause`, `stepBack`, `stepForward`, `loop`, `speed`, `timeline`, `saveFrame`, `empty` |

The returned handle exposes `unmount`, `setScene`, `refresh`, `play`, `pause`,
`isPlaying`, `seek`, `getTime`, `getDuration`, `stepFrame` and `capture`.

## Controls

| Control | Element | Behaviour |
|---|---|---|
| Play / Pause | `button.af-live__btn--play` | Toggles playback. The label and `aria-label` switch between `Play` and `Pause`, and `aria-pressed` follows the state. Disabled when there is no scene or the duration is zero |
| Previous frame | `button.af-live__btn` | Pauses, then moves back one frame (`1 / fps` seconds) |
| Next frame | `button.af-live__btn` | Pauses, then moves forward one frame |
| Loop | `button.af-live__btn` | Toggles looping, on by default. State is exposed as `aria-pressed` and the class `af-live__btn--on` |
| Speed | `select.af-live__select` | Fixed choices `0.5×`, `1×`, `2×`; the default is `1×` |
| Timeline | `input[type=range].af-live__range` | Scrub position from 0 to the scene duration in steps of 0.001 seconds. Its `aria-valuetext` reads like `1.20 s / 3.00 s` |
| Save frame | `button.af-live__btn--save` | Captures the canvas as a PNG and downloads it (see below) |
| Readout | `span.af-live__time` | Current time and duration, formatted with two decimals |

Playback advances from `requestAnimationFrame` timestamps, not from a fixed frame counter.
A gap longer than 0.25 seconds, such as a backgrounded tab, is clamped so the animation
does not jump. With looping off, playback stops at the duration; pressing Play at the end
restarts from zero.

## Keyboard access

Every control is a native `<button>`, `<select>` or `<input type="range">` with explicit
`aria-label` text, so all of them are reachable with Tab and operable with the browser's
standard key behaviour. The range input supports arrow keys natively. The module adds no
keyboard shortcuts of its own; nothing here binds Space or arrow keys at the document
level.

## Frame capture

`capture()` returns a promise:

```js
{ ok: true, dataUrl, time, width, height }
{ ok: false, error }
```

It reads the canvas the shared renderer created inside the host. It fails rather than
synthesising an image: no canvas mounted, a canvas with no pixel buffer, a refused
`toDataURL`, or a non-PNG result each produce `ok: false` with a reason. A tainted canvas
is reported as `the preview canvas is tainted by cross-origin content`.

The Save frame button runs the same capture, converts the data URL to a blob and downloads
it as `animforge-frame-<time>s.png`, where the decimal point in the time is replaced by a
hyphen. The status line reports `Saved frame at <time> s` or `Frame not saved: <reason>`.

## Limitations

- Playback is wall-clock paced. A scene that cannot be drawn at the display rate drops
  frames rather than slowing the clock.
- The step buttons use the `fps` option, defaulting to 30, not the scene's own frame rate.
  Pass `fps: scene.fps` if the two differ.
- Only three playback speeds are offered; there is no custom rate.
- There is no audio (a scene has no audio track), no in/out loop range and no frame-number
  display.
- Save frame writes a PNG of the current canvas at its display size. It is not a
  render-quality export; use the render stage or the browser engine for that.
- The panel does not persist playhead position or speed between mounts.
