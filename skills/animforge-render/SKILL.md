---
name: animforge-render
description: Renders an existing AnimForge scene JSON to video or frames at a chosen quality preset, compute backend and export format, and reports the outcome; use when a valid scene file already exists and an agent must turn it into an output file.
---

# Rendering a scene

This skill covers the path from a scene file that already exists to a finished output file. Authoring the scene is a separate job. Every command assumes the `animforge` console script is on `PATH` (installed with `pip install -e .` from the repo root).

## 1. Validate first

```
animforge validate scenes/title.json
```

Exits 0 when the scene passes schema and geometry validation, and non-zero with a reason when it does not. Run this before any render: a scene that fails validation wastes the whole frame budget. Done when validation exits 0.

## 2. Read what this host can do

Three read-only commands, all cheap, run before choosing flags:

```
animforge presets
animforge encoders
animforge backends
```

1. `presets` lists the quality presets: draft, preview, standard, high, ultra.
2. `encoders` lists export formats and whether ffmpeg or the encoder behind each one is available here. Only choose a format this command reports as available.
3. `backends` lists cpu and gpu availability, and for gpu the reason it is unavailable (no CUDA array library, no device, driver missing).

## 3. Pick a preset

Each preset sets resolution scale, analytic anti-aliasing and motion-blur sample count.

| Preset | Resolution | Anti-aliasing | Motion-blur samples | Cost | Use for |
| --- | --- | --- | --- | --- | --- |
| draft | 0.5x | off | 1 | lowest | blocking, layout and timing checks |
| preview | 0.75x | on | 1 | low | reviewing motion before committing |
| standard | 1.0x | on | 2 | medium | default delivery |
| high | 1.0x | on | 4 | high | smooth motion, fast moves, rotation |
| ultra | 2.0x | on | 8 | highest | archival master, heavy overshoot |

Raise the preset only when the frame budget allows it. Motion blur is what makes fast motion and spin readable, so scenes with high velocity justify `high` more than static scenes do.

## 4. Render

Full flag set:

```
animforge render scenes/title.json \
  --out out/title.mp4 \
  --quality standard \
  --backend auto \
  --format mp4 \
  --fps 30 \
  --scale 1.0 \
  --mb 2 \
  --encoder libx264 \
  --jobs 1 \
  --json
```

| Flag | Meaning |
| --- | --- |
| `--out` | output path; its extension should match `--format` |
| `--quality` | one of draft, preview, standard, high, ultra |
| `--backend` | `auto`, `cpu` or `gpu` |
| `--format` | export format reported by `animforge encoders` |
| `--fps` | frames per second, overriding the scene value |
| `--scale` | resolution multiplier, overriding the preset value |
| `--mb` | motion-blur samples per frame, overriding the preset value |
| `--encoder` | encoder name for ffmpeg-backed formats, such as `libx264` |
| `--jobs` | worker count, default 1 |
| `--json` | print a machine-readable result |

The short form works because the defaults are sensible:

```
animforge render scenes/title.json --out out/title.mp4
```

That renders at `standard`, `auto` backend, `mp4`. Override only what the job actually needs; `--scale` and `--mb` are the escape hatches when a preset's numbers are wrong but its intent is right.

## 5. Choose preset, backend and format together

| Goal | Preset | Backend | Format |
| --- | --- | --- | --- |
| Check layout and timing while the scene is still in flux | draft | cpu | mp4 |
| Review motion before the final pass | preview | auto | mp4 |
| Default web or social delivery | standard | auto | mp4 |
| Smooth motion, overshoot, fast rotation | high | auto | mp4 |
| Editing or archival master | ultra | gpu | mov, ProRes encoder |
| Silent looping web background | high | auto | webm |
| Loop with alpha over other content | high | auto | apng |
| Short loop where palette limits are acceptable | preview | cpu | gif |
| Frame-accurate QA or compositing hand-off | standard | auto | png |
| Host with no CUDA and ffmpeg missing | draft | cpu | first format `animforge encoders` reports available |

Confirm the exact format and encoder names against `animforge encoders`; availability is host-dependent and a format that is missing there will fail at export time.

## 6. Backend choice

`--backend auto` prefers GPU when CUDA array libraries (CuPy, or Torch with CUDA) are importable, and falls back to CPU otherwise. Guidance:

1. Keep `auto` as the default.
2. Force `cpu` when `backends` reports gpu unavailable, or when you need a reproducible software-only result.
3. Force `gpu` when the host is expected to have CUDA and a silent fallback to CPU would invalidate the measurement. A forced gpu request fails loudly instead of falling back.

## 7. Report the result

With `--json`, read the result object rather than parsing log lines. A complete report states the output path, the format, the quality preset, the backend that actually ran, and the frame count. State any fallback explicitly, such as a gpu request that rendered on cpu. On failure, report the exact command and the error message. Done when the report names an output file that exists, or names the failing command with its error.

## 8. Non-CLI routes

The same render is reachable without the shell, which matters when the caller is an agent tool loop or a client program:

```
animforge tool render_animation --args '{"scene_path":"scenes/title.json","quality":"high","format":"mp4","out":"out/title.mp4"}'
```

Tool arguments mirror the REST `POST /render` body. Use `animforge tools` to list every tool, including ones supplied by plugins. For batch work over many scenes, one validated render command per scene beats a single long invocation: failures stay isolated to the scene that caused them.
