"""Quality presets: resolution scale, anti-aliasing and motion-blur samples."""
from __future__ import annotations

# scale  -> supersample factor applied to width/height at render time
# aa     -> analytic edge anti-aliasing on/off
# mb     -> motion blur subframe samples per frame (1 = off)
# shutter-> fraction of frame interval the virtual shutter is open
QUALITY_PRESETS = {
    "draft":    {"scale": 0.5, "aa": False, "mb": 1, "shutter": 0.5,
                 "desc": "Half-res, hard edges. Fast blocking pass."},
    "preview":  {"scale": 0.75, "aa": True, "mb": 1, "shutter": 0.5,
                 "desc": "Three-quarter res with clean edges."},
    "standard": {"scale": 1.0, "aa": True, "mb": 2, "shutter": 0.5,
                 "desc": "Full res, AA, light motion blur. Default."},
    "high":     {"scale": 1.0, "aa": True, "mb": 4, "shutter": 0.5,
                 "desc": "Full res, AA, smooth motion blur."},
    "ultra":    {"scale": 2.0, "aa": True, "mb": 8, "shutter": 0.5,
                 "desc": "2x supersampled, heavy motion blur. Slow, archival."},
}


def resolve_quality(name="standard", **overrides):
    if isinstance(name, dict):
        overrides = {**name, **overrides}
        name = overrides.pop("preset", "standard")
    key = (name or "standard").lower()
    if key not in QUALITY_PRESETS:
        raise ValueError("unknown quality %r (choose from %s)"
                         % (name, ", ".join(sorted(QUALITY_PRESETS))))
    q = dict(QUALITY_PRESETS[key])
    q["preset"] = key
    for k, v in overrides.items():
        if v is not None and k in ("scale", "aa", "mb", "shutter"):
            q[k] = v
    if q["scale"] <= 0:
        raise ValueError("scale must be > 0")
    q["mb"] = max(1, int(q["mb"]))
    q["shutter"] = min(1.0, max(0.0, float(q["shutter"])))
    return q
