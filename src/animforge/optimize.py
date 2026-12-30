"""Render cost estimation and delivery-target optimisation.

Pure functions: no rendering, no ffmpeg, no network. The only I/O is reading a scene
file when a path is given (through :func:`animforge.scene.load_scene`).

Everything below is a HEURISTIC. The constants were tuned by hand against small
reference renders so that relative comparisons (this plan versus that plan) are
sensible; they are not measurements of the machine that will run the render, and
absolute numbers can be off by a large factor. Treat the output as guidance for
choosing between options, not as a promise about wall-clock time or file size.

Heuristic constants
-------------------
``SECONDS_PER_WORK_UNIT``
    0.02 seconds of render time per work unit. One work unit is one megapixel of
    output raster sampled once for one motion-blur subframe of one frame, scaled by
    the scene's layer count (see ``LAYER_COST``). This lands a 3 s, 1080p30,
    standard-quality clip at roughly ten seconds of CPU work, which matches the
    order of magnitude seen from the numpy backends.

``LAYER_COST``
    0.1 extra work units per layer, i.e. a fixed 1.0 base cost plus 10% per layer.
    Cost grows with layer count but less than linearly because fill rate dominates.

``MOTION_BLUR_SAMPLES``
    A render with ``mb`` samples and shutter fraction ``s`` costs ``1 + (mb - 1) * s``
    unit samples per frame: the blur only pays for the part of the frame interval the
    virtual shutter is open. ``mb = 1`` (blur off) is exactly 1.

``BYTES_PER_PIXEL_FRAME``
    Compressed output bytes per output pixel per frame, per container:
    gif 0.32 (256-colour palette, cheap per pixel but no inter-frame gain),
    mp4 0.025 (H.264 at CRF 23), webm 0.020 (VP9 at CRF 32),
    mov 0.45 (ProRes 422 HQ, near-lossless intermediate),
    png/apng 1.10 (lossless), jpeg 0.045, unknown formats 0.03.

``REFERENCE_CRF``
    The CRF each of those byte figures was measured at. Bytes scale as
    ``2 ** ((reference - crf) / 6)``, so a higher CRF (coarser quantisation) yields a
    smaller file: six CRF points roughly halve or double the bitrate. Formats without
    a CRF (gif, mov, png) ignore the crf argument.

``MB_BYTES``
    One "MB" of output is 1,000,000 bytes, so ``max_mb`` uses the same decimal
    megabytes shown by file managers and download dialogs (and is therefore a
    slightly stricter limit than a MiB would be).

Ambiguities resolved here (documented for reviewers)
----------------------------------------------------
* ``width``/``height`` in an estimate are the rendered raster size, i.e. the scene
  size multiplied by the quality preset's ``scale`` (``ultra`` supersamples 2x). That
  keeps ``pixels == width * height`` true and matches ``renderer.estimate_cost``.
* ``optimize_export`` reports file size in the ``mb`` field of a plan, as the contract
  requires, which is unrelated to the ``mb`` (motion-blur sample count) key in the
  quality presets.
* Alternative plans reuse the recommended plan's keys and add ``label`` and ``note``
  so a UI can render them without guessing; the recommended plan has exactly the six
  contracted keys.
"""
from __future__ import annotations

from typing import Any, Dict, Iterator, List, Optional, Tuple

from .delivery import get_target
from .quality import resolve_quality
from .scene import Scene, load_scene

SECONDS_PER_WORK_UNIT = 0.02
LAYER_COST = 0.1

BYTES_PER_PIXEL_FRAME: Dict[str, float] = {
    "gif": 0.32,
    "mp4": 0.025,
    "webm": 0.020,
    "mov": 0.45,
    "png": 1.10,
    "apng": 1.10,
    "jpg": 0.045,
    "jpeg": 0.045,
}
DEFAULT_BYTES_PER_PIXEL_FRAME = 0.03

REFERENCE_CRF: Dict[str, float] = {"mp4": 23.0, "webm": 32.0}

MB_BYTES = 1000 * 1000

# Degradation ladder used by optimize_export, most detailed preset first.
QUALITY_LADDER: Tuple[str, ...] = ("ultra", "high", "standard", "preview", "draft")
MIN_SCALE = 0.25
SCALE_STEP = 0.85
# Frame rates tried, descending. The scene's own rate capped by the target comes first.
FPS_STEPS: Tuple[int, ...] = (24, 15, 12, 10, 8, 6)
CRF_STEPS: Tuple[int, ...] = (0, 4, 8, 12)  # offsets added to the target's base CRF


def _blur_samples(quality: Dict[str, Any]) -> float:
    """Effective motion-blur subframe samples for a resolved quality preset."""
    return 1.0 + (int(quality["mb"]) - 1) * float(quality["shutter"])


def estimate_render(scene: Any, quality: Any = "standard", **overrides: Any) -> Dict[str, Any]:
    """Estimate the cost of rendering ``scene`` at ``quality``.

    ``scene`` is a scene dict, a :class:`~animforge.scene.Scene`, or a path to a scene
    JSON file. ``quality`` is a preset name or preset dict; ``overrides`` may set
    ``scale``, ``mb``, ``shutter``, ``aa`` (handled by
    :func:`animforge.quality.resolve_quality`), plus ``fps`` (frames per second to
    assume) and ``format`` / ``crf`` (export container and quality, which only affect
    the byte estimate).

    Returns ``frames, width, height, pixels, work_units, estimated_seconds,
    estimated_bytes``. All figures are heuristics; see the module docstring.
    """
    sc = load_scene(scene)

    fmt = str(overrides.pop("format", None) or "mp4").lower().lstrip(".")
    fps = overrides.pop("fps", None)
    crf = overrides.pop("crf", None)

    q = resolve_quality(quality, **overrides)
    scale = float(q["scale"])

    fps_value = float(sc.fps if fps is None else fps)
    if not 1 <= fps_value <= 240:
        raise ValueError("fps must be between 1 and 240, got %r" % (fps,))

    width = max(1, int(sc.width * scale))
    height = max(1, int(sc.height * scale))
    pixels = width * height
    frames = max(1, int(round(sc.duration * fps_value)))

    samples = _blur_samples(q)
    layer_factor = 1.0 + LAYER_COST * len(sc.layers)
    work_units = frames * samples * (pixels / 1e6) * layer_factor
    seconds = work_units * SECONDS_PER_WORK_UNIT

    per_pixel = BYTES_PER_PIXEL_FRAME.get(fmt, DEFAULT_BYTES_PER_PIXEL_FRAME)
    if crf is not None and fmt in REFERENCE_CRF:
        per_pixel *= 2.0 ** ((REFERENCE_CRF[fmt] - float(crf)) / 6.0)
    bytes_estimate = int(round(pixels * frames * per_pixel))

    return {
        "frames": frames,
        "width": width,
        "height": height,
        "pixels": pixels,
        "work_units": round(work_units, 6),
        "estimated_seconds": round(seconds, 6),
        "estimated_bytes": bytes_estimate,
    }


def _quality_ladder(base: str) -> List[str]:
    """Presets from ``base`` down to ``draft``; unknown names fall back to draft-only."""
    key = (base or "standard").lower()
    if key not in QUALITY_LADDER:
        return ["draft"]
    return list(QUALITY_LADDER[QUALITY_LADDER.index(key):])


def _scale_steps(start: float) -> List[float]:
    """Descending scale factors from ``start`` down to MIN_SCALE (or ``start`` itself)."""
    floor = min(MIN_SCALE, start)
    steps: List[float] = []
    value = start
    while True:
        rounded = round(value, 4)
        if not steps or rounded < steps[-1] - 1e-9:
            steps.append(rounded)
        if value <= floor + 1e-9:
            break
        value = max(floor, value * SCALE_STEP)
    return steps


def _fps_steps(cap: float) -> List[float]:
    """Descending frame rates: the scene rate capped by the target, then common ones."""
    steps = [round(float(cap), 2)]
    for fps in FPS_STEPS:
        if fps < cap - 1e-9:
            steps.append(float(fps))
    return steps


def _crf_steps(base: Optional[float]) -> List[Optional[float]]:
    """CRF values to try, least destructive first, or ``[None]`` for CRF-less formats."""
    if base is None:
        return [None]
    steps: List[Optional[float]] = []
    for offset in CRF_STEPS:
        value = min(51, int(base) + offset)
        if value not in steps:
            steps.append(value)
    return steps


def _iter_candidates(
    sc: Scene,
    tgt: Dict[str, Any],
    width_cap: int,
) -> Iterator[Tuple[Dict[str, Any], Dict[str, Any]]]:
    """Yield (plan, estimate) pairs, highest fidelity first, cheapest last.

    Degradation order, stated once so the plan notes can explain it: raise the CRF,
    then lower the frame rate, then shrink the render scale, and only then step down
    to a cheaper quality preset.
    """
    fmt = tgt["format"]
    fps_steps = _fps_steps(min(float(sc.fps), float(tgt["max_fps"])))
    crf_steps = _crf_steps(tgt["crf"])
    for quality in _quality_ladder(tgt["quality"]):
        preset_scale = float(resolve_quality(quality)["scale"])
        start = min(preset_scale, width_cap / float(sc.width))
        for scale in _scale_steps(start):
            for fps in fps_steps:
                for crf in crf_steps:
                    est = estimate_render(sc, quality, scale=scale, fps=fps,
                                          format=fmt, crf=crf)
                    plan = {
                        "quality": quality,
                        "format": fmt,
                        "scale": scale,
                        "fps": fps,
                        "crf": crf,
                        "mb": round(est["estimated_bytes"] / MB_BYTES, 2),
                    }
                    yield plan, est


def _fits(est: Dict[str, Any], max_mb: Optional[float], max_seconds: Optional[float],
          width_cap: int) -> bool:
    if est["width"] > width_cap:
        return False
    if max_mb is not None and est["estimated_bytes"] > max_mb * MB_BYTES:
        return False
    if max_seconds is not None and est["estimated_seconds"] > max_seconds:
        return False
    return True


def _shape(plan: Dict[str, Any]) -> Tuple[Any, ...]:
    return (plan["quality"], plan["scale"], plan["fps"], plan["crf"])


def _alt_note(label: str, plan: Dict[str, Any], est: Dict[str, Any],
              max_mb: Optional[float], max_seconds: Optional[float]) -> str:
    """One sentence explaining what an alternative trades and whether it fits."""
    crf = "" if plan["crf"] is None else ", CRF %s" % _num(plan["crf"])
    misses = []
    if max_mb is not None and est["estimated_bytes"] > max_mb * MB_BYTES:
        misses.append("the %s MB budget" % _num(max_mb))
    if max_seconds is not None and est["estimated_seconds"] > max_seconds:
        misses.append("the %s s time budget" % _num(max_seconds))
    if misses:
        why = "exceeds %s but keeps more detail" % " and ".join(misses)
    else:
        why = "fits the limits"
    return ("%s: %s at %dx%d, %s fps%s, about %s MB and %s s; %s."
            % (label, plan["quality"], est["width"], est["height"],
               _num(plan["fps"]), crf, _num(plan["mb"]),
               _num(round(est["estimated_seconds"], 2)), why))


def _num(value: Any) -> str:
    """Compact number formatting for notes: 12.0 -> '12', 0.75 -> '0.75'."""
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, (int, float)):
        if float(value).is_integer():
            return str(int(value))
        return ("%.2f" % float(value)).rstrip("0").rstrip(".")
    return str(value)


def optimize_export(scene: Any, target: str = "web", **constraints: Any) -> Dict[str, Any]:
    """Pick the best plan for ``target`` that honours the given limits.

    ``constraints`` may contain ``max_mb`` (decimal megabytes), ``max_seconds``
    (estimated render time) and ``max_width`` (output pixels). The returned payload
    matches the contract: a ``recommended`` plan, two or three ``alternatives``, the
    ``estimate`` for the recommendation, and human-readable ``notes`` explaining each
    choice. Unknown targets raise :class:`ValueError`.
    """
    sc = load_scene(scene)
    tgt = get_target(target)

    max_mb = constraints.pop("max_mb", None)
    max_seconds = constraints.pop("max_seconds", None)
    max_width = constraints.pop("max_width", None)
    if constraints:
        raise TypeError("unexpected constraint(s): %s"
                        % ", ".join(sorted(constraints)))
    for name, value in (("max_mb", max_mb), ("max_seconds", max_seconds),
                        ("max_width", max_width)):
        if value is not None:
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError("%s must be a number, got %r" % (name, value))
            if value <= 0:
                raise ValueError("%s must be > 0, got %r" % (name, value))

    width_cap = int(tgt["max_width"] if max_width is None
                    else min(int(tgt["max_width"]), int(max_width)))

    recommended: Optional[Tuple[Dict[str, Any], Dict[str, Any]]] = None
    best_below: Optional[Tuple[Dict[str, Any], Dict[str, Any]]] = None
    cheaper: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
    last: Optional[Tuple[Dict[str, Any], Dict[str, Any]]] = None

    for plan, est in _iter_candidates(sc, tgt, width_cap):
        last = (plan, est)
        if recommended is None:
            if _fits(est, max_mb, max_seconds, width_cap):
                recommended = (plan, est)
            else:
                best_below = (plan, est)
            continue
        if _fits(est, max_mb, max_seconds, width_cap):
            if all(_shape(plan) != _shape(other[0]) for other in cheaper):
                cheaper.append((plan, est))
            if len(cheaper) >= 2:
                break

    satisfiable = recommended is not None
    if not satisfiable:
        # Nothing fits: fall back to the cheapest plan the ladder can offer and say so.
        recommended = last
        best_below = None
    assert recommended is not None  # the ladder always yields at least one candidate
    rec_plan, rec_est = recommended

    notes: List[str] = ["%s: %s" % (tgt["label"], tgt["description"])]

    preset_scale = float(resolve_quality(tgt["quality"])["scale"])
    start_scale = min(preset_scale, width_cap / float(sc.width))
    target_fps = min(float(sc.fps), float(tgt["max_fps"]))

    if rec_plan["quality"] != tgt["quality"]:
        notes.append("Quality preset stepped down from %s to %s to cut render cost."
                     % (tgt["quality"], rec_plan["quality"]))
    if rec_plan["scale"] < start_scale - 1e-9:
        notes.append("Render scale reduced from %s to %s (%dx%d) to fit the limits."
                     % (_num(round(start_scale, 2)), _num(rec_plan["scale"]),
                        rec_est["width"], rec_est["height"]))
    else:
        notes.append("Render scale %s (%dx%d) kept."
                     % (_num(rec_plan["scale"]), rec_est["width"], rec_est["height"]))
    if start_scale < preset_scale - 1e-9:
        notes.append("The %s preset's %s scale would exceed %d px wide, so the render "
                     "is capped there."
                     % (tgt["quality"], _num(preset_scale), width_cap))
    if rec_plan["fps"] < target_fps - 1e-9:
        notes.append("Frame rate lowered from %s to %s fps."
                     % (_num(target_fps), _num(rec_plan["fps"])))
    if tgt["crf"] is not None and rec_plan["crf"] is not None:
        if rec_plan["crf"] > tgt["crf"]:
            notes.append("CRF raised from %s to %s, trading fine detail for bitrate."
                         % (_num(tgt["crf"]), _num(rec_plan["crf"])))
        else:
            notes.append("CRF %s kept from the target." % _num(rec_plan["crf"]))
    notes.append("Format %s kept from the %s target." % (rec_plan["format"], tgt["id"]))
    if max_width is not None and int(max_width) < int(tgt["max_width"]):
        notes.append("Width capped at %d px by max_width (target allows %d)."
                     % (width_cap, int(tgt["max_width"])))

    if satisfiable:
        notes.append("Estimated %s MB and %s s for %d frames, within the limits."
                     % (_num(rec_plan["mb"]),
                        _num(round(rec_est["estimated_seconds"], 2)), rec_est["frames"]))
    else:
        notes.append("No plan meets every limit; the smallest available plan is "
                     "recommended at %s MB and %s s for %d frames. Relax the limits "
                     "or shorten the scene."
                     % (_num(rec_plan["mb"]),
                        _num(round(rec_est["estimated_seconds"], 2)), rec_est["frames"]))

    alternatives: List[Dict[str, Any]] = []

    def add_alt(label: str, entry: Tuple[Dict[str, Any], Dict[str, Any]]) -> None:
        plan, est = entry
        if _shape(plan) == _shape(rec_plan):
            return
        if any(_shape(alt) == _shape(plan) for alt in alternatives):
            return
        alt = dict(plan)
        alt["label"] = label
        alt["note"] = _alt_note(label, plan, est, max_mb, max_seconds)
        alternatives.append(alt)

    if best_below is not None:
        add_alt("Higher fidelity", best_below)
    for entry in cheaper:
        add_alt("Smaller and faster", entry)
    if len(alternatives) < 2 and last is not None and _shape(last[0]) != _shape(rec_plan):
        add_alt("Smallest available", last)
    if len(alternatives) < 2 and best_below is not None:
        add_alt("Target default", best_below)
    for alt in alternatives:
        notes.append(alt["note"])
    alternatives = alternatives[:3]

    return {
        "target": tgt["id"],
        "recommended": rec_plan,
        "alternatives": alternatives,
        "estimate": rec_est,
        "notes": notes,
    }


__all__ = ["estimate_render", "optimize_export"]
