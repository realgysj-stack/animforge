"""Signed distance functions for the shape primitives.

Every function takes broadcastable arrays describing pixel positions already
transformed into the shape's local space, and returns a signed distance in the
same units (pixels of the render grid). Negative means inside.

The functions only use a small numpy-compatible surface (abs, sqrt, maximum,
minimum, where, clip, sum over an axis) so the identical code runs on numpy,
CuPy and the torch shim.
"""
from __future__ import annotations

import math


def _len2(xp, ax, ay):
    return xp.sqrt(ax * ax + ay * ay)


def rounded_rect(xp, lx, ly, w, h, radius):
    r = min(max(radius, 0.0), min(w, h) / 2.0)
    hw = w / 2.0
    hh = h / 2.0
    qx = xp.abs(lx) - (hw - r)
    qy = xp.abs(ly) - (hh - r)
    outside = _len2(xp, xp.maximum(qx, 0.0), xp.maximum(qy, 0.0))
    inside = xp.minimum(xp.maximum(qx, qy), 0.0)
    return outside + inside - r


def ellipse(xp, lx, ly, rx, ry):
    rx = max(rx, 1e-6)
    ry = max(ry, 1e-6)
    nx = lx / rx
    ny = ly / ry
    return (_len2(xp, nx, ny) - 1.0) * min(rx, ry)


def polygon(xp, lx, ly, points):
    """Vectorised point-in-polygon signed distance (winding sign)."""
    n = len(points)
    d = (lx - points[0][0]) ** 2 + (ly - points[0][1]) ** 2
    s = xp.full(lx.shape, 1.0, dtype=lx.dtype) if hasattr(xp, "full") else None
    if s is None:  # numpy fallback path is always available but keep it explicit
        s = lx * 0.0 + 1.0
    for i in range(n):
        vix, viy = points[i]
        vjx, vjy = points[(i + 1) % n]
        ex, ey = vjx - vix, vjy - viy
        wx, wy = lx - vix, ly - viy
        t = xp.clip((wx * ex + wy * ey) / (ex * ex + ey * ey or 1e-12), 0, 1)
        bx, by = wx - ex * t, wy - ey * t
        dd = bx * bx + by * by
        d = xp.minimum(d, dd)
        c1 = ly >= viy
        c2 = ly < vjy
        c3 = (ex * wy) > (ey * wx)
        flip = (c1 & c2 & c3) | (~c1 & ~c2 & ~c3) if hasattr(c1, "any") else None
        if flip is not None:
            s = xp.where(flip, -s, s)
    return _sign_of(xp, s) * xp.sqrt(d)


def _sign_of(xp, s):
    # s is +/- 1 per pixel; normalise without needing a sign() on booleans
    return xp.where(s < 0, -1.0, 1.0)


def segment(xp, lx, ly, x1, y1, x2, y2, width):
    bx, by = x2 - x1, y2 - y1
    denom = (bx * bx + by * by) or 1e-12
    t = xp.clip(((lx - x1) * bx + (ly - y1) * by) / denom, 0, 1)
    px = lx - x1 - bx * t
    py = ly - y1 - by * t
    return _len2(xp, px, py) - width / 2.0


def rotate_point(x, y, cx, cy, degrees):
    """Rotate pixel-space deltas (x-cx, y-cy) by -degrees into local space."""
    if not degrees:
        return x - cx, y - cy
    th = math.radians(degrees)
    c, s = math.cos(th), math.sin(th)
    dx, dy = x - cx, y - cy
    return dx * c + dy * s, -dx * s + dy * c
