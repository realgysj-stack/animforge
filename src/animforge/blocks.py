"""Node catalog for the AnimForge block graph (web studio contract §7.3, §10).

The catalog is the single source of truth for the composer's palette, inspector
and default node parameters. Node types and ports mirror the compile rules in
§7.4 so the studio never offers a graph the compiler cannot understand.
"""
from __future__ import annotations

import copy
from typing import Any, Dict, List, Optional

from .easing import EASINGS as EASING_NAMES
from .scene import ANIMATABLE as ANIMATABLE_PROPERTIES

# Default canvas geometry: a 1280x720 scene with shapes centred at (640, 360).
SCENE_WIDTH = 1280
SCENE_HEIGHT = 720
SCENE_FPS = 30
SCENE_DURATION = 3.0
SCENE_BACKGROUND = "#0b0f14"
CENTRE_X = SCENE_WIDTH / 2
CENTRE_Y = SCENE_HEIGHT / 2


class BlocksError(ValueError):
    """Raised when a block type is unknown or a catalog lookup fails."""


def _number(default: float, label: str, *, min: Optional[float] = None,
            max: Optional[float] = None, step: Optional[float] = None,
            help: Optional[str] = None) -> Dict[str, Any]:
    spec: Dict[str, Any] = {"type": "number", "default": default, "label": label}
    if min is not None:
        spec["min"] = min
    if max is not None:
        spec["max"] = max
    if step is not None:
        spec["step"] = step
    if help is not None:
        spec["help"] = help
    return spec


def _enum(default: str, label: str, options: List[str],
          help: Optional[str] = None) -> Dict[str, Any]:
    spec: Dict[str, Any] = {
        "type": "enum", "default": default, "label": label, "options": list(options),
    }
    if help is not None:
        spec["help"] = help
    return spec


def _shared_style() -> Dict[str, Any]:
    """Style params common to every shape layer."""
    return {
        "color": {"type": "color", "default": "#ffffff", "label": "Colour"},
        "opacity": _number(1.0, "Opacity", min=0.0, max=1.0, step=0.01),
        "rotation": _number(0.0, "Rotation", step=1.0, help="Degrees, clockwise."),
        "z": _number(0.0, "Z order", step=1.0,
                     help="Paint order; defaults to the node index when compiled."),
    }


def _shared_origin() -> Dict[str, Any]:
    """Layer origin params; rect and ellipse are centred on this point."""
    return {
        "name": {"type": "string", "default": "", "label": "Name",
                 "help": "Layer name; defaults to the node id."},
        "x": _number(CENTRE_X, "X", step=1.0),
        "y": _number(CENTRE_Y, "Y", step=1.0),
    }


def _shape_params(geometry: Dict[str, Any]) -> Dict[str, Any]:
    params: Dict[str, Any] = {}
    params.update(_shared_origin())
    params.update(geometry)
    params.update(_shared_style())
    return params


def _build_catalog() -> Dict[str, Dict[str, Any]]:
    animatable = sorted(ANIMATABLE_PROPERTIES)
    easings = sorted(EASING_NAMES)
    keyframe_output = [{"id": "out", "label": "Keyframe"}]
    shape_input = [{"id": "keyframes", "label": "Keyframes", "multiple": True}]
    shape_output = [{"id": "out", "label": "Layer"}]

    nodes: Dict[str, Dict[str, Any]] = {}

    nodes["scene.output"] = {
        "type": "scene.output",
        "label": "Scene Output",
        "category": "scene",
        "stage": 1,
        "description": "Collects layers into the rendered scene. Scene metadata "
                       "(size, fps, duration) comes from the graph, not this node.",
        "params": {},
        "inputs": [{"id": "layers", "label": "Layers", "multiple": True}],
        "outputs": [],
    }

    nodes["shape.rect"] = {
        "type": "shape.rect",
        "label": "Rectangle",
        "category": "shape",
        "stage": 1,
        "description": "A rectangle centred on its origin, with optional corner radius.",
        "params": _shape_params({
            "w": _number(480.0, "Width", min=0.0, step=1.0),
            "h": _number(280.0, "Height", min=0.0, step=1.0),
            "radius": _number(0.0, "Corner radius", min=0.0, step=1.0),
        }),
        "inputs": copy.deepcopy(shape_input),
        "outputs": copy.deepcopy(shape_output),
    }

    nodes["shape.ellipse"] = {
        "type": "shape.ellipse",
        "label": "Ellipse",
        "category": "shape",
        "stage": 1,
        "description": "An ellipse centred on its origin, sized by its two radii.",
        "params": _shape_params({
            "rx": _number(200.0, "Radius X", min=0.0, step=1.0),
            "ry": _number(200.0, "Radius Y", min=0.0, step=1.0),
        }),
        "inputs": copy.deepcopy(shape_input),
        "outputs": copy.deepcopy(shape_output),
    }

    nodes["shape.polygon"] = {
        "type": "shape.polygon",
        "label": "Polygon",
        "category": "shape",
        "stage": 1,
        "description": "A closed polygon defined by three or more points.",
        "params": _shape_params({
            "points": {"type": "points", "label": "Points",
                       "default": [[CENTRE_X, CENTRE_Y - 160],
                                   [CENTRE_X + 160, CENTRE_Y + 120],
                                   [CENTRE_X - 160, CENTRE_Y + 120]],
                       "help": "Three or more [x, y] pairs in scene space."},
            "scale": _number(1.0, "Scale", min=0.0, step=0.1),
        }),
        "inputs": copy.deepcopy(shape_input),
        "outputs": copy.deepcopy(shape_output),
    }

    nodes["shape.line"] = {
        "type": "shape.line",
        "label": "Line",
        "category": "shape",
        "stage": 1,
        "description": "A straight stroked segment between two points.",
        "params": _shape_params({
            "x1": _number(CENTRE_X - 100, "Start X", step=1.0),
            "y1": _number(CENTRE_Y, "Start Y", step=1.0),
            "x2": _number(CENTRE_X + 100, "End X", step=1.0),
            "y2": _number(CENTRE_Y, "End Y", step=1.0),
            "width": _number(4.0, "Stroke width", min=0.0, step=1.0),
        }),
        "inputs": copy.deepcopy(shape_input),
        "outputs": copy.deepcopy(shape_output),
    }

    nodes["anim.track"] = {
        "type": "anim.track",
        "label": "Animation Track",
        "category": "animation",
        "stage": 1,
        "description": "Groups keyframes into one animated property on a layer.",
        "params": {
            "property": _enum("x", "Property", animatable,
                              help="Animatable layer property this track drives."),
            "easing": _enum("linear", "Default easing", easings,
                            help="Used by keyframes that omit an easing."),
        },
        "inputs": [{"id": "keyframes", "label": "Keyframes", "multiple": True}],
        "outputs": [{"id": "out", "label": "Track"}],
    }

    nodes["anim.keyframe"] = {
        "type": "anim.keyframe",
        "label": "Keyframe",
        "category": "animation",
        "stage": 1,
        "description": "One timed value. Connect to a track, or straight to a shape "
                       "to form an implicit track.",
        "params": {
            "property": _enum("x", "Property", animatable,
                              help="Must match the parent track's property."),
            "t": _number(0.0, "Time", min=0.0, step=0.01, help="Seconds."),
            "value": _number(0.0, "Value", step=1.0),
            "easing": _enum("linear", "Easing", easings),
        },
        "inputs": [],
        "outputs": copy.deepcopy(keyframe_output),
    }

    return nodes


NODE_CATALOG: Dict[str, Dict[str, Any]] = _build_catalog()


def node_types() -> List[str]:
    """Return every catalogued node type, in catalog order."""
    return list(NODE_CATALOG)


def _require(node_type: str) -> Dict[str, Any]:
    try:
        return NODE_CATALOG[node_type]
    except (KeyError, TypeError):
        raise BlocksError(
            "unknown block type %r (known: %s)"
            % (node_type, ", ".join(node_types()))
        ) from None


def default_params(node_type: str) -> Dict[str, Any]:
    """Fresh dict of default parameter values for node_type."""
    node = _require(node_type)
    params: Dict[str, Any] = {}
    for name, spec in node["params"].items():
        if "default" in spec:
            params[name] = copy.deepcopy(spec["default"])
    return params


def catalog_json() -> Dict[str, Any]:
    """The GET /blocks payload: {"version": 1, "nodes": [...]}."""
    return {
        "version": 1,
        "nodes": [copy.deepcopy(NODE_CATALOG[t]) for t in node_types()],
    }
