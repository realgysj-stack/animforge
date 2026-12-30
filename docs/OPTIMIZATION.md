# Export optimisation

AnimForge can tell you what an export will cost before you render it, and it can pick an
export plan that fits a size or time budget for you. Both come from
`animforge.optimize`, a module of pure functions: no rendering, no ffmpeg, no network.

Everything in this document describes heuristics. `optimize.estimate_render` multiplies
hand-tuned constants together; it does not measure your machine, your scene's content or
your viewer's bandwidth. Use the numbers to compare plans against each other. Do not use
them as a promise about wall-clock time, file size or perceived quality.

## What drives render cost

Cost is a product of four things, in rough order of leverage:

1. Frames. `frames = round(duration * fps)`. Doubling the frame rate doubles the frames
   and therefore the cost.
2. Pixels. Output raster size is the scene size multiplied by the quality preset's
   `scale`, so `pixels = width * height`. Cost grows with area, not with linear
   dimension: going from 720p to 1080p is about 2.25x the pixels. `ultra` supersamples
   2x, which is 4x the pixels on its own.
3. Motion-blur samples. A frame with `mb` subframe samples and shutter fraction `s`
   costs `1 + (mb - 1) * s` unit samples. At the presets' `shutter` of 0.5 that makes
   `mb=2` cost 1.5 samples, `mb=4` cost 2.5 and `mb=8` cost 4.5. Blur is expensive
   because it re-renders the frame several times.
4. Layers. `1 + 0.1 * layer_count`, so a five-layer scene costs 1.5x a one-layer scene.
   Sublinear because fill rate on the pixel grid dominates, not the per-shape work.

The compute backend is the fifth factor and it is not in the estimate. `SECONDS_PER_WORK_UNIT`
is calibrated to the numpy CPU backends; a working CuPy or PyTorch CUDA backend can be far
faster than the estimate suggests. Treat `estimated_seconds` as a CPU-order-of-magnitude
figure.

`animforge.renderer.estimate_cost` exposes a separate, cruder relative cost used by the CLI
to warn about long renders: `frame_count * mb * pixels * max(1, layers) / 1e9`. It uses the
raw `mb` sample count rather than the effective shutter-weighted samples, so it disagrees
with `estimate_render` in the third digit. Prefer `estimate_render`.

## What drives file size

1. Codec and container. The dominant factor, and the reason a ProRes master is roughly
   18x the bytes of the same pixels in H.264 (0.45 versus 0.025 bytes per pixel per
   frame in the model).
2. CRF, for codecs that take one. The model scales bytes as
   `2 ** ((reference_crf - crf) / 6)`, so every 6 CRF points roughly halves or doubles
   the bitrate and every 4 points moves it by about 0.63x.
3. Resolution. Bytes are per output pixel, so area scaling applies here too.
4. Frame rate. Bytes are per frame, so they scale linearly with fps.
5. Content. This is where the model gives up. There is no term for how much of the frame
   moves, how much noise or gradient is present, or how well the palette survives
   quantisation. A static title card and a full-screen particle field at the same
   resolution, fps and CRF get the same estimate. Real encoders will not agree, and GIF
   will diverge most because palette quantisation depends entirely on the image.

## Quality presets

| Preset | Scale | AA | `mb` | `shutter` | Effective samples | Relative cost | Use when |
|---|---|---|---|---|---|---|---|
| `draft` | 0.5 | off | 1 | 0.5 | 1.00 | 0.17 | Blocking a scene, timing a cut, bundle-size-critical assets. Hard edges, half res. |
| `preview` | 0.75 | on | 1 | 0.5 | 1.00 | 0.38 | Reviewing motion and layout with clean edges but no blur cost. Web delivery default. |
| `standard` | 1.0 | on | 2 | 0.5 | 1.50 | 1.00 | Default. Full res, AA, light motion blur. Most social and general-purpose output. |
| `high` | 1.0 | on | 4 | 0.5 | 2.50 | 1.67 | Fast motion where blur banding would show, and master-quality deliverables. |
| `ultra` | 2.0 | on | 8 | 0.5 | 4.50 | 12.00 | Supersampled archive masters and anything that will be re-graded or re-framed. Slowest by a wide margin. |

Relative cost is `scale² * effective_samples`, normalised to `standard`. It is derived from
the documented constants, not measured, and it excludes the layer factor, which is the same
for every preset and therefore cancels out. Figures are approximate because the estimate
truncates the scaled raster size to whole pixels.

## Delivery targets

`delivery.py` defines six opinionated starting points. Each is a starting point, not a
contract with the destination.

| id | label | format | quality | max_width | max_fps | crf | notes |
|---|---|---|---|---|---|---|---|
| `web` | Web player | webm | preview | 1280 | 30 | 32 | WebM/VP9 plays in every current browser and keeps files small. Cap width at 1280 unless the layout is full-bleed. |
| `social` | Social feed | mp4 | standard | 1080 | 30 | 23 | Platforms re-encode uploads, so ship a slightly higher bitrate than you need. Keep the first frame legible; it becomes the thumbnail on most feeds. |
| `broadcast` | Broadcast master | mov | high | 1920 | 60 | none | ProRes is an intermediate: expect large files and no visible compression. Render at the delivery frame rate to avoid cadence conversion later. |
| `archive` | Archive | mov | ultra | 3840 | 60 | none | Ultra supersamples 2x and is the slowest preset by a wide margin. Pair with a PNG sequence when the footage will be re-graded. |
| `mobile` | Mobile app | mp4 | draft | 720 | 30 | 26 | Bundle size dominates here; draft quality is usually enough at 720p. Short loops compress better than long one-shot clips. |
| `email` | Email | gif | draft | 600 | 15 | none | GIF has a 256-colour palette; flat colours survive, gradients band. Keep clips under about five seconds and 600px wide. |

The `crf` field is `None` for the three targets whose container has no CRF. Those plans
carry `"crf": null` and the estimator ignores the argument for them.

## How the estimate model works

`estimate_render(scene, quality="standard", **overrides)` returns
`frames, width, height, pixels, work_units, estimated_seconds, estimated_bytes`.
The overrides are `scale`, `mb`, `shutter`, `aa` (passed through `resolve_quality`) plus
`fps`, `format` and `crf`.

```
width, height  = max(1, int(scene.width * scale)), max(1, int(scene.height * scale))
pixels         = width * height
frames         = max(1, round(scene.duration * fps))
samples        = 1 + (mb - 1) * shutter
layer_factor   = 1 + LAYER_COST * len(scene.layers)
work_units     = frames * samples * (pixels / 1e6) * layer_factor
estimated_seconds = work_units * SECONDS_PER_WORK_UNIT
estimated_bytes   = round(pixels * frames * bytes_per_pixel_frame)
```

`bytes_per_pixel_frame` starts from the per-format constant and is then multiplied by
`2 ** ((reference_crf - crf) / 6)` when a `crf` was supplied and the format is one of the
two with a reference. `fps` must be between 1 and 240 or the call raises `ValueError`.

The constants, all heuristics:

| Constant | Value | Meaning |
|---|---|---|
| `SECONDS_PER_WORK_UNIT` | 0.02 | Seconds per work unit. One work unit is one megapixel sampled once for one motion-blur subframe of one frame, scaled by the layer factor. Lands a 3 s 1080p30 standard clip at roughly ten seconds of CPU work. |
| `LAYER_COST` | 0.1 | Extra work units per layer, on top of a fixed 1.0 base. |
| `BYTES_PER_PIXEL_FRAME` | gif 0.32, mp4 0.025, webm 0.020, mov 0.45, png 1.10, apng 1.10, jpg/jpeg 0.045 | Compressed bytes per output pixel per frame at the reference CRF. |
| `DEFAULT_BYTES_PER_PIXEL_FRAME` | 0.03 | Used for any format not in the table above. |
| `REFERENCE_CRF` | mp4 23.0, webm 32.0 | The CRF each byte figure was measured at. Formats without an entry ignore `crf`. |
| `MB_BYTES` | 1 000 000 | One "MB" of output is a decimal megabyte, matching file managers, so `max_mb` is slightly stricter than a MiB limit. |

The byte constants are the weakest part of the model. They were tuned against small
reference renders to make relative comparisons sensible, and a single flat constant cannot
represent how a real encoder behaves across content. Expect the byte estimate to be off by
a large factor for unusual material; expect the seconds estimate to be off by a large
factor on a GPU backend or a loaded machine.

## How the advisor picks a plan

`optimize_export(scene, target="web", **constraints)` accepts `max_mb`,
`max_seconds` and `max_width` (all optional, all must be numbers greater than zero),
resolves the target, and walks a candidate ladder looking for the first plan that satisfies
every limit. Because the ladder is ordered highest fidelity first, that first fit is the
best-quality plan that fits.

The ladder degrades in exactly one order, stated in `_iter_candidates`:

1. Raise CRF. The offsets in `CRF_STEPS`, 0, 4, 8 and 12, are tried from the target's
   base CRF, capped at 51.
2. Lower frame rate. The scene rate capped by the target's `max_fps` is tried first, then
   whichever of `FPS_STEPS` (24, 15, 12, 10, 8, 6) are below it.
3. Shrink render scale. Starting at `min(preset_scale, width_cap / scene.width)` and
   multiplying by `SCALE_STEP` 0.85 each step down to `MIN_SCALE` 0.25.
4. Step down the quality preset, along `QUALITY_LADDER`
   (`ultra, high, standard, preview, draft`), starting from the target's own preset.

The nesting is preset, then scale, then fps, then CRF, so every CRF and frame-rate and
scale option of a preset is exhausted before the preset changes. Formats without a CRF
collapse step 1 to a single `null` candidate.

The ladder starts at the target's preset, which has a practical consequence: `social`
(standard) can fall back through preview and draft, but `web` (preview) can only fall back
to draft, and `mobile` and `email` are already at draft and cannot step down at all. For
those two, only CRF, fps and scale are available as levers.

The returned payload has `target`, `recommended` (exactly `quality, format, scale, fps,
crf, mb`), up to three `alternatives` (the same six keys plus `label` and `note`), the
`estimate` for the recommendation, and `notes`. The alternative labels are "Higher
fidelity" for the best plan that did not fit, "Smaller and faster" for cheaper plans that
do fit, and "Smallest available" or "Target default" as fillers.

If nothing fits, the recommendation is the cheapest plan the ladder can produce and the
last note says so plainly, including how many frames and what the plan came to. That is a
signal that the limits are wrong, not that the render will be small.

### Worked example

Scene `examples/scenes/title_card.json` — 1280x720, 30 fps, 3 s, 4 layers — against the
`web` target with no constraints:

```json
{
  "target": "web",
  "recommended": {
    "quality": "preview", "format": "webm", "scale": 0.75,
    "fps": 30.0, "crf": 32, "mb": 0.93
  },
  "alternatives": [
    {
      "quality": "preview", "format": "webm", "scale": 0.75,
      "fps": 30.0, "crf": 36, "mb": 0.59,
      "label": "Smaller and faster",
      "note": "Smaller and faster: preview at 960x540, 30 fps, CRF 36, about 0.59 MB and 1.31 s; fits the limits."
    },
    {
      "quality": "preview", "format": "webm", "scale": 0.75,
      "fps": 30.0, "crf": 40, "mb": 0.37,
      "label": "Smaller and faster",
      "note": "Smaller and faster: preview at 960x540, 30 fps, CRF 40, about 0.37 MB and 1.31 s; fits the limits."
    }
  ],
  "estimate": {
    "frames": 90, "width": 960, "height": 540, "pixels": 518400,
    "work_units": 65.3184, "estimated_seconds": 1.306368,
    "estimated_bytes": 933120
  },
  "notes": [
    "Web player: Balanced VP9 for inline playback on a marketing site.",
    "Render scale 0.75 (960x540) kept.",
    "CRF 32 kept from the target.",
    "Format webm kept from the web target.",
    "Estimated 0.93 MB and 1.31 s for 90 frames, within the limits.",
    "Smaller and faster: preview at 960x540, 30 fps, CRF 36, about 0.59 MB and 1.31 s; fits the limits.",
    "Smaller and faster: preview at 960x540, 30 fps, CRF 40, about 0.37 MB and 1.31 s; fits the limits."
  ]
}
```

Reading it: the recommended plan is the target's own defaults, unchanged, because they
already fit. The first thing the advisor would trade is CRF — the alternatives are the
same preset, scale and frame rate at CRF 36 and 40. The arithmetic is checkable from the
constants: 518400 pixels x 90 frames x 0.020 bytes = 933120 bytes, and CRF 36 is four
points above the webm reference of 32, so `2 ** (-4/6) = 0.63` and 0.93 MB becomes
0.59 MB. Scale and fps have not moved yet because the ladder only reaches them after CRF
is exhausted.

Give the same scene a budget it cannot meet and the ladder descends further. With
`max_mb=0.002` on `examples/scenes/bars.json` against `social`, the recommendation reaches
`draft` at scale 0.25 and 6 fps, and the notes report both the preset step-down and the
fact that no plan meets the limit.

## Format trade-offs

| Format | Backend | Estimate bytes/pixel/frame | CRF | Strengths | Costs |
|---|---|---|---|---|---|
| `mp4` | ffmpeg, `libx264`, yuv420p, `+faststart` | 0.025 | yes, ref 23 | Universal playback, small files, seekable when faststart applies. Default format when none is given. | Needs ffmpeg and even dimensions (odd frames are padded, not rejected). |
| `webm` | ffmpeg, `libvpx-vp9`, yuv420p | 0.020 | yes, ref 32 | Smallest of the lossy options here, plays in current browsers. | Slower to encode than H.264, no Safari legacy coverage, needs ffmpeg. |
| `mov` | ffmpeg, `prores_ks` profile 3, yuv422p10le | 0.45 | no | Editing and grading intermediate, near-lossless, 10-bit 4:2:2. | Roughly 18x the bytes of mp4 for the same pixels. Not for delivery. |
| `gif` | Pillow, 256-colour adaptive palette, `disposal=2`, `loop=0` | 0.32 | no | Renders in email clients and anywhere an `<img>` goes, no plugin. | Huge for what you get, bands gradients, and the frame delay is quantised to whole milliseconds with a 10 ms floor, so fast motion judders. |
| `apng` | Pillow, RGB, lossless | 1.10 | no | Lossless with alpha, better than GIF on gradients. | Largest practical option; browser support is good but email support is not. |
| `png` | Pillow, numbered frames in a directory | 1.10 | no | Lossless compositing input for a later grade or NLE import. | Not a video file at all; a directory of frames and a lot of bytes. |

Encoding is probed, never assumed. `animforge encoders` and `encoder_report()` report what
this machine can actually write and why anything is missing. GIF, APNG and PNG need Pillow
rather than ffmpeg; the video formats need both ffmpeg and the specific encoder.

The estimate also carries `jpg` and `jpeg` entries at 0.045 bytes per pixel per frame, and
falls back to 0.03 for anything else, even though `exporters.py` ships no JPEG encoder. A
`format` the estimator knows but the writers do not will estimate fine and then fail at
export.

## Recipes

### Web hero loop

```python
optimize_export(scene, "web", max_mb=1.5)
```

The `web` target is VP9 at CRF 32, capped at 1280 px and 30 fps, at `preview` quality —
no motion blur, three-quarter res, clean edges. That is usually the right call for an
inline hero: it decodes cheaply and the blur is wasted at small display sizes. If the
loop is full-bleed, consider raising `max_width` rather than the quality preset. Because
the ladder starts at `preview`, the only preset it can fall back to is `draft`, so a tight
budget will mostly be met by raising CRF and dropping fps.

### Social clip

```python
optimize_export(scene, "social", max_mb=8)
```

H.264 at CRF 23, up to 1080 px and 30 fps, at `standard` with light motion blur. Platforms
re-encode uploads, so the target deliberately ships more bitrate than the file needs.
Keep the first frame legible; it becomes the feed thumbnail. `standard` sits mid-ladder,
with `preview` and `draft` below it, so there is room to trade quality if the platform's
limit is tight.

### Broadcast master

```python
optimize_export(scene, "broadcast", max_seconds=600)
```

ProRes 422 HQ in QuickTime at up to 1920 px and 60 fps, `high` quality. There is no CRF,
so the entire trade space is fps and scale — the advisor cannot buy you bytes by
quantising harder, only by rendering fewer pixels or fewer frames. Expect large files by
design; budget for time, not size, and render at the delivery frame rate so no cadence
conversion is needed later.

### Email GIF

```python
optimize_export(scene, "email", max_mb=1)
```

GIF at up to 600 px and 15 fps, `draft` quality. At 0.32 bytes per pixel per frame the
container dominates everything: a 600x400 three-second clip is already far larger than the
same content as H.264, and the estimate will still miss because palette quantisation
depends on the artwork. Flat colours survive, gradients band. Keep it short — the target's
own note says under about five seconds — and prefer `draft`; there is nothing below it.

### Mobile bundle

```python
optimize_export(scene, "mobile", max_mb=0.5)
```

H.264 at CRF 26, up to 720 px and 30 fps, `draft` quality. Bundle size dominates, and
`draft` is already the floor, so the advisor's levers are CRF, fps and scale only. Short
loops compress better than long one-shots, so cut the scene rather than pushing CRF past
the point where the loop reads as blurry.

## Measuring real output against the estimate

The estimate is a hypothesis. Close the loop:

1. Record `estimate.estimated_bytes` next to the byte count the encoder actually returned.
   Every encoder's `encode` returns a dict with `bytes`, and the PNG sequence sums its
   frames.
2. Record the same for `estimated_seconds` against the wall clock of the render, and note
   the backend (`cpu`, `gpu`) with it. Mixing the two backends into one ratio is
   meaningless.
3. Compute actual divided by estimate per format and keep that ratio. It is the correction
   factor that matters, and it is only valid for scenes like the ones you measured —
   content is not in the model, so a ratio from a title card does not transfer to a
   particle field.
4. Feed corrections back into the constants, not into a per-call fudge. `BYTES_PER_PIXEL_FRAME`
   is the place for persistent byte bias at a given CRF, `SECONDS_PER_WORK_UNIT` for
   across-the-board speed bias on your hardware, and `LAYER_COST` for scenes where the
   layer term is clearly too cheap or too dear. Re-derive `REFERENCE_CRF` if you move the
   CRF a constant was measured at, or the `2 ** ((ref - crf) / 6)` scaling will be
   anchored to the wrong point.

## Notes for reviewers and integrators

- `mb` is overloaded. In a quality preset it is the motion-blur sample count; in an
  `optimize_export` plan it is the estimated file size in decimal megabytes, because the
  §7.5 contract requires that key name. They are unrelated.
- `width` and `height` in an estimate are the rendered raster size, i.e. scene size times
  scale, which is what keeps `pixels == width * height` true.
- There are two CRF default tables. `exporters.CRF_BY_PRESET` (draft 28, preview 24,
  standard 20, high 17, ultra 14) is what an encoder uses when no `crf` is passed on a
  direct render. `optimize.REFERENCE_CRF` (mp4 23, webm 32) is the point the byte
  constants were measured at. A plan always carries an explicit `crf`, so the two only
  diverge for callers that bypass the advisor.
- `estimate_render` truncates the scaled raster to whole pixels with `int()`, while
  `Renderer.frame_size` rounds. The two can differ by one pixel per axis on odd sizes.
