# Offline Mode

The studio is plain ES modules and CSS, so it runs from static hosting with no Python
process behind it. This document describes what that mode can do, how the studio decides
between the browser and the server, and where the boundary between them falls.

Everything below was read from `web/js/core/api.js`, `web/js/core/local/engine.js`,
`web/js/core/local/catalog.js`, `web/js/render/stage.js` and `web/js/app.js`.

## How the studio chooses a mode

`web/js/core/api.js` keeps a module-level mode that starts as `probing`. Every API call
goes through `serverThenLocal(serverCall, localCall)`:

1. If the mode is already `local`, the local handler runs and no request is made.
2. Otherwise the server call is attempted. A success marks the mode `server`.
3. If the request fails in a way that means "no server here", the mode becomes `local`
   and the local handler runs.
4. Any other failure is re-thrown, so a real API error still surfaces.

A failure counts as "no server here" when it is a network `TypeError`, or an `ApiError`
with status `404`, `501` or `0`. That is what a static host produces for an endpoint it
does not have. A validation error from a running server keeps its status and is not
masked by a local answer.

`apiMode()` returns `probing`, `server` or `local`, and `onModeChange(fn)` subscribes to
changes. `web/js/app.js` calls `api.health()` on load; when the mode is local the header
status reads `Browser engine` and carries the `server-status--local` class instead of an
error state.

The mode is per page load. Nothing is cached across reloads, so starting the server and
reloading is enough to switch back to server mode.

## What each endpoint does offline

| Call | Local behaviour | Shape |
|---|---|---|
| `api.health()` | `localHealth()` | `{ok: true, mode: 'local', name: 'AnimForge browser studio', version: 'browser', backend: 'canvas', formats: ['webm', 'png', 'png-sequence'], note}` |
| `api.presets()`, `encoders()`, `backends()`, `schema()`, `tools()`, `deliveryTargets()` | Static catalogue in `core/local/catalog.js` | Same field names as the server responses |
| `api.blocks()` | No local entry | Throws `ApiError` status `0`: the catalogue has no `/blocks` data |
| `api.validate(input)` | `validateSceneLocal()` | `{ok, mode: 'local', errors, warnings}` |
| `api.render(body)` | `renderScene()` in `core/local/engine.js` | Render result, or an error object |
| `api.compile(graph)` | Browser compiler from `compose/compile.js` | Local compile result |
| `api.estimate(body)` | `estimateRender()` | `{ok, mode: 'local', frames, fps, width, height, duration, seconds, bytes: null, bytes_low, bytes_high, pixels, note}` |
| `api.optimize(body)` | `optimizeExport()` | Always an error: `no_local_optimiser` |
| `api.frame(body)` | `renderFrame()` | `{ok: true, mode: 'local', dataUrl, time, width, height, frames: 1}` |

`api.frame` posts to `/render/frame`, which is not a route in `src/animforge/server.py`.
With a server running it therefore receives a 404, falls back to the browser, and returns
a canvas PNG either way.

The static catalogue covers presets, encoders, backends, delivery targets, tools and the
scene schema. It deliberately reports the browser's encoder availability rather than a
Python install's: MP4, MOV, GIF and APNG are marked unavailable with the reason, while
WebM and PNG are available.

## What genuinely works in the browser

`renderScene(body, options)` accepts these formats. `options` may carry `onProgress`
and an abort `signal`.

| Format value | Mechanism | Result |
|---|---|---|
| `webm` (also `webm-vp9`, `webm-vp8`) | `canvas.captureStream(fps)` recorded with `MediaRecorder`, trying VP9, then VP8, then plain WebM | Blob of type `video/webm`, `out` named after the scene, `frames`, `duration`, `bytes` |
| `png` | `canvas.toDataURL('image/png')` at `body.time` (default 0) | `dataUrl` plus `out`, `format: 'png'`, `bytes` derived from the data URL length, `frames: 1` |
| `png-sequence` (also `png_sequence`, `frames`) | Every frame drawn and encoded with `canvas.toBlob`, packed into a store-only ZIP | ZIP blob as `out`, member names `frame_00000.png` upwards, `format: 'png-sequence'`, `bytes` |

WebM recording is paced in real time because `MediaRecorder` timestamps follow wall-clock
time; a scene of three seconds takes about three seconds to record. The bitrate request is
`width * height * fps * 0.12` bits per second. The returned `note` states that the file was
recorded in real time and that MP4 needs the server.

Request limits applied by `plan()` in the engine:

| Setting | Accepted range | Fallback |
|---|---|---|
| `fps` | 1 to 120, rounded | scene `fps`, then 30 |
| `scale` | 0.1 to 4 | 1 |
| Output width and height | Longest side capped at 4096 px | Scaled down proportionally |

The frame count is `round(duration * fps)`. A scene without a positive duration returns
`empty_timeline`; a missing scene returns `invalid_scene`.

In the render stage, a finished local job keeps the blob on the job and the queue row
offers a Download button, which saves the file through `downloadBlob`. Only results that
carry a `blob` can be saved this way: WebM and PNG-sequence do, a single PNG returns a
data URL instead.

## What requires the Python server

These formats and features need `animforge web` running locally or on a server you
control. The browser engine returns an explicit error rather than a substitute.

| Feature | Why the browser cannot do it | Error |
|---|---|---|
| `mp4`, `gif`, `apng`, `mov`, `mkv` | Encoders in `src/animforge/exporters.py` use ffmpeg or Pillow, neither of which exists in a page | `format_requires_server`, listing `webm`, `png`, `png-sequence` |
| Any other format name | Not in the browser engine's supported set | `unknown_format` |
| `POST /optimize_export` | No browser equivalent exists; `optimizeExport()` always refuses | `no_local_optimiser` with a note that the browser can only re-render at a different scale or fps |
| GPU backend | No CuPy or Torch in a browser; the local catalogue reports `gpu` unavailable | Not offered locally |
| `scene_path` inputs, registry tools, MCP | Server-side concepts with no browser equivalent | No local handler |

The Python-side requirements are the same as for the renderer: `ffmpeg` on `PATH` for
MP4, WebM and ProRes, Pillow for GIF, APNG and PNG sequences. The studio does not encode
media itself on the server either; it calls `POST /render`.

## Running the server for full exports

```bash
pip install -e .
animforge web
```

`animforge web` starts the REST server and serves the studio from the same origin. The
default bind is `127.0.0.1:8770`; the command prints the URL and opens a tab unless you
pass `--no-browser`.

```bash
animforge web --host 0.0.0.0 --port 9000 --no-browser
```

When the page can reach that server, the header reads `API <version>` and every call goes
to the server first. If the server stops, a reload puts the page back into local mode.

## Troubleshooting: "API offline" on GitHub Pages

The static deployment has no API, so `/health` does not resolve to an endpoint. A 404 or
501, a response with no status, or a network failure is treated as "no server here": the
client switches to local mode and the header reads `Browser engine`. Rendering, estimates,
the format table and the scene catalogue continue to work.

If the header shows `API offline`, the health call failed with an error that was neither a
network `TypeError` nor a `404`, `501` or `0` status. Check, in order:

1. The browser console and the network tab for the `/health` request. A blocked request,
   a TLS or mixed-content failure, or an extension intercepting it appears here.
2. Whether a proxy or host is answering `/health` with a status such as 5xx. Those are
   shown as errors rather than triggering the local fallback.

A status of `API error` rather than `API offline` means the server answered with a status
code the client treated as a real error. The message shown comes from the response's
`error` field.
