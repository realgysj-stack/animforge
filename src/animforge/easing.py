"""Easing functions. All map t in [0,1] -> [0,1]."""
import math

def _clamp01(t):
    return 0.0 if t < 0.0 else (1.0 if t > 1.0 else t)

def linear(t): return _clamp01(t)

def ease_in(t):
    t = _clamp01(t); return t * t

def ease_out(t):
    t = _clamp01(t); return 1.0 - (1.0 - t) ** 2

def ease_in_out(t):
    t = _clamp01(t)
    return 2 * t * t if t < 0.5 else 1 - 2 * (1 - t) ** 2

def cubic_in(t):
    t = _clamp01(t); return t ** 3

def cubic_out(t):
    t = _clamp01(t); return 1 - (1 - t) ** 3

def cubic_in_out(t):
    t = _clamp01(t)
    return 4 * t ** 3 if t < 0.5 else 1 - 4 * (1 - t) ** 3

def expo_out(t):
    t = _clamp01(t)
    return 1.0 if t >= 1.0 else 1 - 2 ** (-10 * t)

def back_out(t, s=1.70158):
    t = _clamp01(t) - 1
    return 1 + (s + 1) * t ** 3 + s * t ** 2

def elastic_out(t):
    t = _clamp01(t)
    if t in (0.0, 1.0):
        return t
    c4 = (2 * math.pi) / 3
    return 2 ** (-10 * t) * math.sin((t * 10 - 0.75) * c4) + 1

def bounce_out(t):
    t = _clamp01(t)
    n1, d1 = 7.5625, 2.75
    if t < 1 / d1:
        return n1 * t * t
    if t < 2 / d1:
        t -= 1.5 / d1; return n1 * t * t + 0.75
    if t < 2.5 / d1:
        t -= 2.25 / d1; return n1 * t * t + 0.9375
    t -= 2.625 / d1
    return n1 * t * t + 0.984375

def step(t):
    return 0.0 if _clamp01(t) < 1.0 else 1.0

def smoothstep(t):
    t = _clamp01(t); return t * t * (3 - 2 * t)

EASINGS = {
    "linear": linear, "ease_in": ease_in, "ease_out": ease_out,
    "ease_in_out": ease_in_out, "cubic_in": cubic_in, "cubic_out": cubic_out,
    "cubic_in_out": cubic_in_out, "expo_out": expo_out, "back_out": back_out,
    "elastic_out": elastic_out, "bounce_out": bounce_out, "step": step,
    "smoothstep": smoothstep,
}

def get(name):
    if callable(name):
        return name
    try:
        return EASINGS[name]
    except KeyError:
        raise ValueError(
            "unknown easing %r (available: %s)" % (name, ", ".join(sorted(EASINGS)))
        ) from None
