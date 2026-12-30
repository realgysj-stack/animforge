"""Scene model: parse, validate, and sample animated properties at time t."""
from __future__ import annotations

import json
import os
from typing import Any, Dict, List

from . import easing as _easing

SHAPES = {"rect", "ellipse", "polygon", "line"}

DEFAULTS: Dict[str, Dict[str, Any]] = {
    "rect": {"radius": 0.0, "rotation": 0.0, "opacity": 1.0},
    "ellipse": {"rotation": 0.0, "opacity": 1.0},
    "polygon": {"rotation": 0.0, "opacity": 1.0, "scale": 1.0},
    "line": {"rotation": 0.0, "opacity": 1.0},
}

ANIMATABLE = {
    "x", "y", "opacity", "rotation", "scale", "radius",
    "w", "h", "rx", "ry", "width", "x1", "y1", "x2", "y2", "color",
}


class SceneError(ValueError):
    pass


def _hex_to_rgba(value: str):
    v = value.strip().lstrip("#")
    if len(v) in (3, 4):
        v = "".join(c * 2 for c in v)
    if len(v) == 6:
        v += "ff"
    if len(v) != 8:
        raise SceneError("bad hex colour %r" % value)
    return [int(v[i:i + 2], 16) for i in (0, 2, 4, 6)]


def _color(value, what="color"):
    if isinstance(value, str):
        return _hex_to_rgba(value)
    if isinstance(value, (list, tuple)):
        vals = list(value)
        if len(vals) == 3:
            vals.append(255)
        if len(vals) == 4 and all(isinstance(c, (int, float)) for c in vals):
            return [float(c) for c in vals]
    raise SceneError("%s must be [r,g,b] / [r,g,b,a] (0-255) or a hex string, got %r" % (what, value))


def _num(value, what):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise SceneError("%s must be a number, got %r" % (what, value))
    return float(value)


def _apply_easing(ease, local_t):
    return _easing.get(ease or "linear")(max(0.0, min(1.0, local_t)))


def _interp_values(a, b, k):
    if isinstance(a, (list, tuple)) or isinstance(b, (list, tuple)):
        a = a if isinstance(a, (list, tuple)) else [a]
        b = b if isinstance(b, (list, tuple)) else [b]
        n = max(len(a), len(b))
        a = list(a) + [a[-1]] * (n - len(a))
        b = list(b) + [b[-1]] * (n - len(b))
        return [a[i] + (b[i] - a[i]) * k for i in range(n)]
    return a + (b - a) * k


def sample_track(track: List[Dict[str, Any]], t: float, default_ease="linear"):
    """Sample a keyframe list [{t, value, easing}] at time t (seconds)."""
    if not track:
        return None
    keys = sorted(track, key=lambda k: float(k.get("t", 0)))
    if t <= float(keys[0].get("t", 0)):
        return keys[0].get("value")
    if t >= float(keys[-1].get("t", 0)):
        return keys[-1].get("value")
    for i in range(len(keys) - 1):
        k0, k1 = keys[i], keys[i + 1]
        t0, t1 = float(k0.get("t", 0)), float(k1.get("t", 0))
        if t0 <= t <= t1:
            span = (t1 - t0) or 1e-9
            k = _apply_easing(k1.get("easing", default_ease), (t - t0) / span)
            return _interp_values(k0.get("value"), k1.get("value"), k)
    return keys[-1].get("value")


class Layer:
    __slots__ = ("type", "props", "tracks", "easing", "name", "z")

    def __init__(self, data: Dict[str, Any], index: int):
        if not isinstance(data, dict):
            raise SceneError("layer %d must be an object" % index)
        ltype = data.get("type", "rect")
        if ltype not in SHAPES:
            raise SceneError("layer %d: unknown type %r (use %s)"
                             % (index, ltype, ", ".join(sorted(SHAPES))))
        self.type = ltype
        self.name = data.get("name") or "%s_%d" % (ltype, index)
        self.z = float(data.get("z", index))
        self.easing = data.get("easing", "linear")
        if data.get("easing"):
            _easing.get(data["easing"])

        props = {k: v for k, v in data.items()
                 if k not in ("type", "name", "z", "tracks", "easing", "keyframes")}
        # static defaults per shape
        merged = dict(DEFAULTS[ltype])
        merged.update(props)
        if "color" in merged:
            merged["color"] = _color(merged["color"], "layer %s color" % self.name)

        tracks = dict(data.get("tracks") or {})
        for k, v in (data.get("keyframes") or {}).items():
            if k in tracks:
                raise SceneError("layer %s: property %r given as both tracks and keyframes"
                                 % (self.name, k))
            tracks[k] = v
        for key, trk in tracks.items():
            if key not in ANIMATABLE:
                raise SceneError("layer %s: property %r is not animatable" % (self.name, key))
            if not isinstance(trk, list):
                raise SceneError("layer %s: track %r must be a list" % (self.name, key))
            for kf in trk:
                if not isinstance(kf, dict) or "t" not in kf or "value" not in kf:
                    raise SceneError(
                        "layer %s: each keyframe in %r needs 't' and 'value'" % (self.name, key))
        self.props = merged
        self.tracks = tracks
        self._validate_geometry()

    def _validate_geometry(self):
        p = self.props
        need = {
            "rect": ("w", "h"), "ellipse": ("rx", "ry"),
            "polygon": ("points",), "line": ("x1", "y1", "x2", "y2"),
        }[self.type]
        for field in need:
            if field == "points":
                pts = p.get("points")
                if not isinstance(pts, list) or len(pts) < 3:
                    raise SceneError("layer %s: polygon needs 'points' with 3+ [x,y] pairs"
                                     % self.name)
            elif field not in p:
                raise SceneError("layer %s: %s layer needs %r" % (self.name, self.type, field))

    def sample(self, t: float) -> Dict[str, Any]:
        out = dict(self.props)
        for key, trk in self.tracks.items():
            value = sample_track(trk, t, self.easing)
            if key == "color":
                value = _color(value)
            out[key] = value
        return out


class Scene:
    def __init__(self, data: Dict[str, Any], source: str = "<dict>"):
        if not isinstance(data, dict):
            raise SceneError("scene must be a JSON object")
        self.source = source
        self.name = data.get("name") or os.path.splitext(os.path.basename(source))[0] or "scene"
        self.width = int(data.get("width", 1920))
        self.height = int(data.get("height", 1080))
        if not (8 <= self.width <= 8192 and 8 <= self.height <= 8192):
            raise SceneError("width/height must be between 8 and 8192")
        self.fps = float(data.get("fps", 30))
        if not 1 <= self.fps <= 240:
            raise SceneError("fps must be between 1 and 240")
        self.duration = float(data.get("duration", 3.0))
        if not 0 < self.duration <= 3600:
            raise SceneError("duration must be in (0, 3600] seconds")
        self.background = _color(data.get("background", [0, 0, 0, 255]), "background")
        layers = data.get("layers")
        if not isinstance(layers, list) or not layers:
            raise SceneError("scene needs a non-empty 'layers' list")
        self.layers = [Layer(l, i) for i, l in enumerate(layers)]
        self.layers.sort(key=lambda l: l.z)

    @property
    def frame_count(self):
        return max(1, int(round(self.duration * self.fps)))

    def times(self):
        return [i / self.fps for i in range(self.frame_count)]

    def describe(self):
        return {
            "name": self.name, "width": self.width, "height": self.height,
            "fps": self.fps, "duration": self.duration,
            "frames": self.frame_count, "layers": len(self.layers),
            "source": self.source,
        }


def load_scene(path_or_dict) -> Scene:
    if isinstance(path_or_dict, Scene):
        return path_or_dict
    if isinstance(path_or_dict, dict):
        return Scene(path_or_dict)
    if not os.path.exists(path_or_dict):
        raise SceneError("scene file not found: %s" % path_or_dict)
    with open(path_or_dict, "r", encoding="utf-8") as fh:
        try:
            data = json.load(fh)
        except json.JSONDecodeError as exc:
            raise SceneError("%s is not valid JSON: %s" % (path_or_dict, exc)) from None
    return Scene(data, source=path_or_dict)


SCENE_SCHEMA = {
    "name": "string (optional)",
    "width": "int, 8..8192 (default 1920)",
    "height": "int, 8..8192 (default 1080)",
    "fps": "number, 1..240 (default 30)",
    "duration": "seconds, 0 < d <= 3600 (default 3)",
    "background": "[r,g,b] / [r,g,b,a] 0-255 or hex",
    "layers": [{
        "type": "rect | ellipse | polygon | line",
        "name": "string (optional)",
        "z": "paint order, higher paints later",
        "x": "number, layer origin (animatable)",
        "y": "number, layer origin (animatable)",
        "opacity": "0..1 (animatable)",
        "rotation": "degrees (animatable)",
        "scale": "polygon/line scale (animatable)",
        "color": "[r,g,b,a] or hex (animatable)",
        "rect": {"w": "number", "h": "number", "radius": "corner radius"},
        "ellipse": {"rx": "number", "ry": "number"},
        "polygon": {"points": "[[x,y], ...] 3+ points, local space"},
        "line": {"x1": "n", "y1": "n", "x2": "n", "y2": "n", "width": "stroke width"},
        "tracks": {"<prop>": [{"t": "seconds", "value": "any", "easing": "easing name"}]},
    }],
    "easings": sorted(_easing.EASINGS),
}
