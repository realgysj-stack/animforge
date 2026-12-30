# Architecture

The renderer is one small kernel with four adapters around it. This document
explains the seams so you can extend without reading everything.

## Layers

```
scene JSON --> scene.py (parse, validate, sample tracks at t)
                    |
                    v
              renderer.py  -- signed distance coverage, alpha blend, motion blur
                    |            uses backends.py -> numpy | cupy | torch shim
                    v
              exporters.py -- png sequence | mp4 | webm | prores | gif | apng
                    ^
                    |
              pipeline.py  -- quality resolution, fps override, parallel frames
                    |
      +-------------+-------------+---------------+
      |             |             |               |
    cli.py      server.py    mcp_server.py     plugins.py
```

## Why signed distance fields

A shape contributes an alpha mask derived from its signed distance to the pixel
centre. Coverage is `clamp(0.5 - d / pixel_size, 0, 1)`, which is a linear
approximation of the pixel's area inside the shape. This gives clean edges at any
resolution scale with no supersampling, so `--scale` changes cost linearly rather
than quadratically.

Cost per frame is therefore roughly
`pixels * layers * motion_blur_samples`. That is exactly what the presets trade
against.

## Backend contract

`backends.py` returns an object exposing a numpy-compatible module as `xp`.
The renderer only uses a small subset: `arange`, `meshgrid`, `zeros`, `asarray`,
`sqrt`, `abs`, `minimum`, `maximum`, `clip`, `where`. That subset is what makes
the identical kernel code run on numpy, CuPy, and the bundled torch shim.

A backend that cannot be constructed raises with a specific reason. `auto`
catches that and drops to CPU; an explicit `gpu` request propagates the error.
This is deliberate: silent fallback hides misconfigured render nodes.

## Frames as a stream

Every export path consumes an iterator of `uint8 HxWx3` frames. That keeps
memory flat for long renders and lets video encoders pipe straight into ffmpeg
without touching disk. `--jobs` changes the shape: frames are rendered by a
thread pool into temporary PNGs, then replayed from disk, because out-of-order
parallel writes cannot be streamed to a single encoder pipe.

## The tool registry

`tools.py` builds one registry of named tools, each with a JSON schema and a
handler. `cli.py tool <name>`, `POST /tools/<name>` and MCP `tools/call` are thin
adapters over `registry.call(name, args)`. Adding a capability therefore means
adding one handler, and every surface gains it.

## Plugin lifecycle

`plugins.py` scans search paths for `plugin.json`, loads `entry` with
`importlib`, and calls `register(api)`. The api object mutates shared registries
(tools, quality presets, encoders). Failures are captured per plugin and surfaced
by `animforge plugins`, never raised into the CLI.

## Deliberate limits

- No text, gradients or media textures. Each would need a rasteriser or font
  stack that changes the guarantee that what you render is what you authored.
- Layers are flat; there is no scene graph. Composition is z ordering plus
  per-layer transforms, which covers motion graphics well and stays cheap.
- Motion blur samples the same geometry at several times rather than using true
  velocity vectors. At 8 samples on `ultra` it is visually indistinguishable for
  the shape speeds this renderer targets.
