"""Frame renderer.

Rendering model
---------------
Each frame is a float RGB canvas blended layer by layer in z order. A layer's
alpha comes from a signed-distance coverage test evaluated per pixel, which
gives clean analytic anti-aliasing for free at any resolution scale.

Two quality knobs change the cost directly:
  * resolution scale - the grid is generated in document space, so a 0.5 scale
    render evaluates a quarter of the pixels and still lands shapes correctly.
  * motion blur samples - the canvas is averaged over N sub-times spread across
    the shutter window, which is what makes fast motion read smoothly.
"""
from __future__ import annotations

import math
import time

import numpy as np

from . import sdf as _sdf
from .backends import get_backend
from .quality import resolve_quality
from .scene import Scene


class RenderError(RuntimeError):
    pass


def _coverage(xp, dist, px_doc, aa):
    """Convert signed distance (doc units) to alpha coverage in [0,1]."""
    if not aa:
        return (dist <= 0).astype(dist.dtype) if hasattr(dist, "astype") else (dist <= 0) * 1.0
    return xp.clip(0.5 - dist / px_doc, 0.0, 1.0)


class Renderer:
    def __init__(self, backend="auto", plugins=None):
        self.backend = get_backend(backend)
        self.xp = self.backend.xp
        self._plugins = plugins

    # -- public API ---------------------------------------------------------
    def frame_size(self, scene: Scene, quality) -> tuple:
        scale = float(quality["scale"])
        w = max(1, int(round(scene.width * scale)))
        h = max(1, int(round(scene.height * scale)))
        return w, h

    def render_frame(self, scene: Scene, t: float, quality) -> np.ndarray:
        """Render one frame at time t (seconds) and return uint8 HxWx3."""
        q = resolve_quality(quality) if not isinstance(quality, dict) else quality
        w, h = self.frame_size(scene, q)
        mb = int(q["mb"])
        shutter = float(q["shutter"])
        dt = 1.0 / scene.fps
        acc = None
        for i in range(mb):
            if mb == 1:
                ts = t
            else:
                # symmetric sampling around t across the open shutter
                frac = (i + 0.5) / mb - 0.5
                ts = t + frac * shutter * dt
            canvas = self._render_at(scene, max(0.0, ts), q, w, h)
            acc = canvas if acc is None else acc + canvas
        acc = acc / float(mb)
        self.backend.sync()
        out = self.backend.to_numpy(acc)
        return np.clip(out, 0, 255).astype(np.uint8)

    def frames(self, scene: Scene, quality, progress=None):
        q = resolve_quality(quality) if not isinstance(quality, dict) else quality
        n = scene.frame_count
        for i in range(n):
            yield self.render_frame(scene, i / scene.fps, q)
            if progress:
                progress(i + 1, n)

    # -- internals ----------------------------------------------------------
    def _render_at(self, scene, t, q, w, h):
        xp = self.xp
        scale = float(q["scale"])
        px_doc = 1.0 / scale
        aa = bool(q["aa"])

        bg = scene.background
        canvas = xp.zeros((h, w, 3), dtype=xp.float32 if hasattr(xp, "float32") else None)
        canvas = canvas + xp.asarray([bg[0], bg[1], bg[2]], dtype=canvas.dtype) \
            if hasattr(xp, "asarray") else canvas + np.asarray([bg[0], bg[1], bg[2]], np.float32)

        # pixel centres expressed in document coordinates
        xs = (xp.arange(w, dtype=canvas.dtype) + 0.5) * px_doc
        ys = (xp.arange(h, dtype=canvas.dtype) + 0.5) * px_doc
        X, Y = xp.meshgrid(xs, ys, indexing="xy")

        for layer in scene.layers:
            props = layer.sample(t)
            opacity = float(props.get("opacity", 1.0))
            if opacity <= 0.0:
                continue
            if self._degenerate(layer, props):
                continue
            dist = self._distance(layer, props, X, Y, px_doc)
            alpha = _coverage(xp, dist, px_doc, aa) * opacity
            if float(_max_alpha(alpha)) <= 0.0:
                continue
            col = props.get("color", [255, 255, 255, 255])
            a = alpha * (float(col[3]) / 255.0) if len(col) > 3 else alpha
            a3 = a if a.ndim == 3 else a[..., None]
            c = xp.asarray(col[:3], dtype=canvas.dtype) if hasattr(xp, "asarray") \
                else np.asarray(col[:3], np.float32)
            canvas = canvas * (1.0 - a3) + c * a3
        return canvas

    @staticmethod
    def _degenerate(layer, props):
        """Skip shapes with no area: they would otherwise leave a 1px sliver."""
        try:
            if layer.type == "rect":
                return float(props["w"]) <= 0 or float(props["h"]) <= 0
            if layer.type == "ellipse":
                return float(props["rx"]) <= 0 or float(props["ry"]) <= 0
            if layer.type == "line":
                return float(props.get("width", 1.0)) <= 0
            if layer.type == "polygon":
                pts = props["points"]
                a = 0.0
                for i in range(len(pts)):
                    x1, y1 = float(pts[i][0]), float(pts[i][1])
                    x2, y2 = float(pts[(i + 1) % len(pts)][0]), float(pts[(i + 1) % len(pts)][1])
                    a += x1 * y2 - x2 * y1
                return abs(a) < 1e-6
        except (KeyError, TypeError, ValueError):
            return False
        return False

    def _distance(self, layer, props, X, Y, px_doc):
        xp = self.xp
        cx = float(props.get("x", 0.0))
        cy = float(props.get("y", 0.0))
        rot = float(props.get("rotation", 0.0))
        lx, ly = _sdf.rotate_point(X, Y, cx, cy, rot)
        if layer.type == "rect":
            return _sdf.rounded_rect(xp, lx, ly, float(props["w"]), float(props["h"]),
                                     float(props.get("radius", 0.0)))
        if layer.type == "ellipse":
            return _sdf.ellipse(xp, lx, ly, float(props["rx"]), float(props["ry"]))
        if layer.type == "polygon":
            sc = float(props.get("scale", 1.0))
            pts = [(float(p[0]) * sc, float(p[1]) * sc) for p in props["points"]]
            return _sdf.polygon(xp, lx, ly, pts)
        if layer.type == "line":
            sc = float(props.get("scale", 1.0))
            return _sdf.segment(xp, lx, ly,
                                float(props["x1"]) * sc, float(props["y1"]) * sc,
                                float(props["x2"]) * sc, float(props["y2"]) * sc,
                                float(props.get("width", 1.0)))
        raise RenderError("unsupported layer type %r" % layer.type)

    def render(self, scene: Scene, quality="standard", progress=None):
        """Render every frame. Returns (frames, meta)."""
        q = resolve_quality(quality) if not isinstance(quality, dict) else quality
        started = time.time()
        out = list(self.frames(scene, q, progress=progress))
        meta = {
            "scene": scene.name,
            "frames": len(out),
            "width": out[0].shape[1] if out else 0,
            "height": out[0].shape[0] if out else 0,
            "quality": q["preset"],
            "scale": q["scale"],
            "backend": self.backend.name,
            "motion_blur": q["mb"],
            "seconds": round(time.time() - started, 3),
        }
        return out, meta


def _max_alpha(alpha):
    f = getattr(alpha, "max", None)
    if f is None:
        return 0.0
    try:
        v = f()
        return float(v.item()) if hasattr(v, "item") else float(v)
    except Exception:
        return 1.0


def make_frame_grid(scene, quality, xp):
    """Exposed for plugins/tests: pixel-centre coordinate grids in doc space."""
    q = resolve_quality(quality) if not isinstance(quality, dict) else quality
    scale = float(q["scale"])
    px_doc = 1.0 / scale
    w = max(1, int(round(scene.width * scale)))
    h = max(1, int(round(scene.height * scale)))
    xs = (xp.arange(w) + 0.5) * px_doc
    ys = (xp.arange(h) + 0.5) * px_doc
    return xp.meshgrid(xs, ys, indexing="xy"), w, h, px_doc


def estimate_cost(scene, quality):
    """Rough relative cost estimate used by the CLI to warn about long renders."""
    q = resolve_quality(quality) if not isinstance(quality, dict) else quality
    pixels = scene.width * scene.height * (q["scale"] ** 2)
    return scene.frame_count * q["mb"] * pixels * max(1, len(scene.layers)) / 1e9


__all__ = ["Renderer", "RenderError", "estimate_cost", "math"]
