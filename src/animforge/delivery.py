"""Delivery targets: opinionated export presets for common destinations.

Each target is a starting point, not a guarantee. `optimize.py` pairs these with a
cost estimate so a caller can see what a choice costs before rendering.
"""
from __future__ import annotations

from typing import Any, Dict, List

DELIVERY_TARGETS: Dict[str, Dict[str, Any]] = {
    "web": {
        "label": "Web player",
        "description": "Balanced VP9 for inline playback on a marketing site.",
        "format": "webm",
        "quality": "preview",
        "max_width": 1280,
        "max_fps": 30,
        "crf": 32,
        "notes": [
            "WebM/VP9 plays in every current browser and keeps files small.",
            "Cap width at 1280 unless the layout is full-bleed.",
        ],
    },
    "social": {
        "label": "Social feed",
        "description": "Square-safe H.264 that survives re-encoding by social platforms.",
        "format": "mp4",
        "quality": "standard",
        "max_width": 1080,
        "max_fps": 30,
        "crf": 23,
        "notes": [
            "Platforms re-encode uploads, so ship a slightly higher bitrate than you need.",
            "Keep the first frame legible; it becomes the thumbnail on most feeds.",
        ],
    },
    "broadcast": {
        "label": "Broadcast master",
        "description": "ProRes 422 HQ at full resolution for editing and grading.",
        "format": "mov",
        "quality": "high",
        "max_width": 1920,
        "max_fps": 60,
        "crf": None,
        "notes": [
            "ProRes is an intermediate: expect large files and no visible compression.",
            "Render at the delivery frame rate to avoid cadence conversion later.",
        ],
    },
    "archive": {
        "label": "Archive",
        "description": "Supersampled master with heavy motion blur for future reuse.",
        "format": "mov",
        "quality": "ultra",
        "max_width": 3840,
        "max_fps": 60,
        "crf": None,
        "notes": [
            "Ultra supersamples 2x and is the slowest preset by a wide margin.",
            "Pair with a PNG sequence when the footage will be re-graded.",
        ],
    },
    "mobile": {
        "label": "Mobile app",
        "description": "Small, loop-friendly file for bundled app assets.",
        "format": "mp4",
        "quality": "draft",
        "max_width": 720,
        "max_fps": 30,
        "crf": 26,
        "notes": [
            "Bundle size dominates here; draft quality is usually enough at 720p.",
            "Short loops compress better than long one-shot clips.",
        ],
    },
    "email": {
        "label": "Email",
        "description": "GIF fallback that renders inside email clients without plugins.",
        "format": "gif",
        "quality": "draft",
        "max_width": 600,
        "max_fps": 15,
        "crf": None,
        "notes": [
            "GIF has a 256-colour palette; flat colours survive, gradients band.",
            "Keep clips under about five seconds and 600px wide.",
        ],
    },
}

TARGET_IDS: List[str] = sorted(DELIVERY_TARGETS)


def get_target(target_id: str) -> Dict[str, Any]:
    """Return a delivery target by id, with its id included."""
    key = (target_id or "").strip().lower()
    if key not in DELIVERY_TARGETS:
        raise ValueError("unknown delivery target %r (choose from %s)"
                         % (target_id, ", ".join(TARGET_IDS)))
    return {"id": key, **DELIVERY_TARGETS[key]}


def targets_json() -> Dict[str, Any]:
    """All targets in the shape served by GET /delivery."""
    return {"targets": [get_target(tid) for tid in TARGET_IDS]}


__all__ = ["DELIVERY_TARGETS", "TARGET_IDS", "get_target", "targets_json"]
