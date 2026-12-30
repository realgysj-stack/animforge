"""Compile a block graph into an AnimForge scene dictionary (contract §7.4).

The compiler is pure: no I/O, no rendering. It accepts the ``graph`` object that
the web studio keeps in state and returns

    {"ok": bool, "scene": dict | None, "errors": [{"node", "message"}], "warnings": [str]}

``errors`` carry the id of the node that caused them, or ``None`` when the problem
belongs to the graph or to the scene header rather than to one node. ``scene`` is
``None`` whenever ``ok`` is false, so callers never have to guess how much of an
invalid scene is usable.

Only the node type names from the catalogue are known here (see ``SHAPE_PREFIX``,
``TRACK_TYPE`` and ``KEYFRAME_TYPE``); the module deliberately does not import
``.blocks`` so that the catalogue and the compiler stay independently testable.
Compiled layers are handed to :class:`animforge.scene.Scene` at the end, which
makes engine-level complaints (bad colours, missing geometry, unrenderable
values) surface as compile errors instead of failing later during rendering.
"""
from __future__ import annotations

import math
from typing import Any, Dict, Iterable, List, Optional, Tuple

from .easing import EASINGS
from .scene import ANIMATABLE, Scene, SceneError

SHAPE_PREFIX = "shape."
SHAPES = ("rect", "ellipse", "polygon", "line")
# Shape nodes the web studio renders but the Python renderer cannot: its SDF
# rasteriser has no perspective projection or depth sorting. They are named here
# so compiling one is a clear error instead of a silently missing layer.
WEB_ONLY_SHAPES = {
    "mesh3d": "a mesh3d layer renders in the browser studio only; the Python renderer draws the 2D primitives",
    "image": "an image layer renders in the browser studio only; the Python renderer has no bitmap compositor",
}
TRACK_TYPE = "anim.track"
KEYFRAME_TYPE = "anim.keyframe"

MIN_SIZE = 8
MAX_SIZE = 8192
MIN_FPS = 1
MAX_FPS = 240
MAX_DURATION = 3600.0


class CompilerError(ValueError):
    """A single node cannot be compiled.

    Raised by the per-node helpers and caught by :func:`compile_scene`, which
    turns it into one entry in the returned ``errors`` list. The optional
    ``node`` attribute names the node responsible when known.
    """

    def __init__(self, message: str, node: Optional[str] = None):
        super().__init__(message)
        self.node = node


def _number(value: Any) -> Optional[float]:
    """Coerce a JSON-ish value to a finite float, or return ``None``.

    Booleans are rejected (``True`` is not a timeline position), and numeric
    strings are accepted because HTML form fields hand us text.
    """
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        result = float(value)
    elif isinstance(value, str) and value.strip():
        try:
            result = float(value)
        except ValueError:
            return None
    else:
        return None
    return result if math.isfinite(result) else None


def _property_name(value: Any) -> Optional[str]:
    """Normalise a ``property`` param to a non-empty string, else ``None``."""
    if isinstance(value, str):
        text = value.strip()
        return text or None
    return None


def _params(node: Dict[str, Any]) -> Dict[str, Any]:
    """The node's ``params`` object; empty when absent or malformed."""
    params = node.get("params")
    return params if isinstance(params, dict) else {}


def _shape_kind(node_type: Any) -> Optional[str]:
    """The shape suffix for a ``shape.*`` node type, else ``None``."""
    if isinstance(node_type, str) and node_type.startswith(SHAPE_PREFIX):
        kind = node_type[len(SHAPE_PREFIX):]
        return kind if kind in SHAPES else None
    return None


def collect_keyframes(
    keyframes: Iterable[Dict[str, Any]], default_easing: str = "linear"
) -> Tuple[List[Dict[str, Any]], List[Tuple[Optional[str], str]]]:
    """Normalise keyframe nodes into scene keyframes.

    ``keyframes`` is an iterable of keyframe node objects. Each returned key is
    ``{"t": float, "value": any, "easing": str}`` with ``easing`` resolved from
    the keyframe itself, then ``default_easing``, and the list is sorted by
    ``t`` (rule 7). Keys that cannot be compiled are reported instead of raised:
    the second value is a list of ``(node_id, message)`` pairs.
    """
    keys: List[Dict[str, Any]] = []
    issues: List[Tuple[Optional[str], str]] = []
    for node in keyframes:
        node_id = node.get("id")
        params = _params(node)
        t = _number(params.get("t"))
        if t is None:
            issues.append((node_id, "keyframe 't' must be a number"))
            continue
        if params.get("value") is None:
            issues.append((node_id, "keyframe needs a 'value'"))
            continue
        easing = params.get("easing") or default_easing or "linear"
        if not isinstance(easing, str) or easing not in EASINGS:
            issues.append((node_id, "unknown easing %r" % (easing,)))
            continue
        keys.append({"t": t, "value": params["value"], "easing": easing})
    keys.sort(key=lambda key: key["t"])
    return keys, issues


def resolve_tracks(graph: Dict[str, Any]) -> Dict[str, List[Any]]:
    """Resolve the animation half of a graph without validating it.

    Returns ``{"attachments", "orphan_tracks", "orphan_keyframes"}``.

    Each attachment is ``{"shape", "node", "property", "keyframes"}``: the shape
    node id it belongs to, the ``anim.track`` node id (``None`` for an implicit
    track made of keyframes wired straight to the shape), the track's declared
    property (``None`` when the track omits it, or for keyframes grouped without
    one) and the keyframe node ids feeding it. Attachments are ordered by shape
    node, then track node, then first keyframe, so diagnostics are stable.
    ``orphan_*`` list animation nodes that reach no shape, in graph order.
    """
    empty: Dict[str, List[Any]] = {
        "attachments": [], "orphan_tracks": [], "orphan_keyframes": [],
    }
    if not isinstance(graph, dict):
        return empty

    nodes = [node for node in (graph.get("nodes") or []) if isinstance(node, dict)]
    edges = [edge for edge in (graph.get("edges") or []) if isinstance(edge, dict)]

    index: Dict[Any, Dict[str, Any]] = {}
    order: Dict[Any, int] = {}
    for position, node in enumerate(nodes):
        node_id = node.get("id")
        if node_id is None or node_id in index:
            continue
        index[node_id] = node
        order[node_id] = position

    track_keys: Dict[Any, List[Any]] = {}
    track_shapes: Dict[Any, List[Any]] = {}
    direct: Dict[Tuple[Any, Optional[str]], List[Any]] = {}

    for edge in edges:
        source = index.get(edge.get("from"))
        target = index.get(edge.get("to"))
        if source is None or target is None:
            continue
        source_id = source.get("id")
        target_id = target.get("id")
        source_type = source.get("type")
        if _shape_kind(target.get("type")):
            if source_type == KEYFRAME_TYPE:
                key = (target_id, _property_name(_params(source).get("property")))
                bucket = direct.setdefault(key, [])
                if source_id not in bucket:
                    bucket.append(source_id)
            elif source_type == TRACK_TYPE:
                shapes = track_shapes.setdefault(source_id, [])
                if target_id not in shapes:
                    shapes.append(target_id)
        elif target.get("type") == TRACK_TYPE and source_type == KEYFRAME_TYPE:
            bucket = track_keys.setdefault(target_id, [])
            if source_id not in bucket:
                bucket.append(source_id)

    attachments: List[Dict[str, Any]] = []
    shape_ids = [nid for nid, node in index.items() if _shape_kind(node.get("type"))]
    shape_ids.sort(key=lambda nid: order[nid])
    for shape_id in shape_ids:
        track_ids = [tid for tid, shapes in track_shapes.items() if shape_id in shapes]
        track_ids.sort(key=lambda tid: order[tid])
        for track_id in track_ids:
            attachments.append({
                "shape": shape_id,
                "node": track_id,
                "property": _property_name(_params(index[track_id]).get("property")),
                "keyframes": list(track_keys.get(track_id, [])),
            })
        groups = [(key[1], keys) for key, keys in direct.items() if key[0] == shape_id]
        groups.sort(key=lambda group: order[group[1][0]])
        for prop, keys in groups:
            attachments.append({
                "shape": shape_id, "node": None, "property": prop, "keyframes": list(keys),
            })

    used_tracks = {a["node"] for a in attachments if a["node"] is not None}
    used_keys = {kf for a in attachments for kf in a["keyframes"]}
    orphan_tracks = sorted(
        (nid for nid, node in index.items()
         if node.get("type") == TRACK_TYPE and nid not in used_tracks),
        key=lambda nid: order[nid],
    )
    orphan_keys = sorted(
        (nid for nid, node in index.items()
         if node.get("type") == KEYFRAME_TYPE and nid not in used_keys),
        key=lambda nid: order[nid],
    )
    return {
        "attachments": attachments,
        "orphan_tracks": orphan_tracks,
        "orphan_keyframes": orphan_keys,
    }


def _scene_metadata_problems(meta: Dict[str, Any]) -> List[str]:
    """Range-check the scene header exactly like :class:`animforge.scene.Scene`."""
    problems: List[str] = []
    for key in ("width", "height"):
        if key not in meta:
            continue
        size = _number(meta[key])
        if size is None:
            problems.append("scene %s must be a number" % key)
        elif not MIN_SIZE <= int(size) <= MAX_SIZE:
            problems.append(
                "scene %s must be between %d and %d" % (key, MIN_SIZE, MAX_SIZE)
            )
    if "fps" in meta:
        fps = _number(meta["fps"])
        if fps is None:
            problems.append("scene fps must be a number")
        elif not MIN_FPS <= fps <= MAX_FPS:
            problems.append("scene fps must be between %d and %d" % (MIN_FPS, MAX_FPS))
    if "duration" in meta:
        duration = _number(meta["duration"])
        if duration is None:
            problems.append("scene duration must be a number")
        elif not 0 < duration <= MAX_DURATION:
            problems.append(
                "scene duration must be in (0, %g] seconds" % MAX_DURATION
            )
    return problems


def _shape_layer(node: Dict[str, Any], position: int) -> Dict[str, Any]:
    """Turn one ``shape.*`` node into a scene layer (rule 2).

    ``params`` becomes the layer wholesale minus ``name`` (hoisted to the layer
    name) and ``z``; null params are dropped so an untouched inspector field does
    not shadow the engine's default.
    """
    node_id = node.get("id")
    raw_params = node.get("params")
    params = {} if raw_params is None else raw_params
    if not isinstance(params, dict):
        raise CompilerError("params must be an object", node_id)

    layer: Dict[str, Any] = {"type": _shape_kind(node.get("type"))}
    name = params.get("name")
    layer["name"] = name if isinstance(name, str) and name else node_id

    if params.get("z") is None:
        layer["z"] = position
    else:
        z = _number(params["z"])
        if z is None:
            raise CompilerError("z must be a number", node_id)
        layer["z"] = z

    for key, value in params.items():
        if key in ("name", "z") or value is None:
            continue
        layer[key] = value
    return layer


def compile_scene(graph: Dict[str, Any]) -> Dict[str, Any]:
    """Compile a block graph into ``{ok, scene, errors, warnings}`` per §7.4."""
    errors: List[Dict[str, Any]] = []
    warnings: List[str] = []

    def fail(node: Optional[str], message: str) -> None:
        errors.append({"node": node, "message": message})

    nodes: List[Dict[str, Any]] = []
    meta: Dict[str, Any] = {}
    if not isinstance(graph, dict):
        fail(None, "graph must be an object")
    else:
        raw_nodes = graph.get("nodes")
        if raw_nodes is None:
            raw_nodes = []
        if not isinstance(raw_nodes, list):
            fail(None, "graph nodes must be a list")
            raw_nodes = []
        nodes = [node for node in raw_nodes if isinstance(node, dict)]
        if len(nodes) != len(raw_nodes):
            fail(None, "graph nodes must be objects")
        raw_meta = graph.get("scene")
        if raw_meta is None:
            raw_meta = {}
        if not isinstance(raw_meta, dict):
            fail(None, "graph scene must be an object")
            raw_meta = {}
        meta = raw_meta
        if graph.get("edges") is not None and not isinstance(graph.get("edges"), list):
            fail(None, "graph edges must be a list")

    for problem in _scene_metadata_problems(meta):
        fail(None, problem)

    by_id: Dict[Any, Dict[str, Any]] = {}
    for node in nodes:
        node_id = node.get("id")
        if node_id is not None and node_id not in by_id:
            by_id[node_id] = node

    layers: List[Dict[str, Any]] = []
    layer_by_shape: Dict[Any, Dict[str, Any]] = {}
    for position, node in enumerate(nodes):
        if _shape_kind(node.get("type")) is None:
            node_type = node.get("type")
            kind = node_type[len(SHAPE_PREFIX):] if isinstance(node_type, str) and node_type.startswith(SHAPE_PREFIX) else None
            if kind in WEB_ONLY_SHAPES:
                fail(node.get("id"), WEB_ONLY_SHAPES[kind])
            continue
        try:
            layer = _shape_layer(node, position)
        except CompilerError as exc:
            fail(exc.node or node.get("id"), str(exc))
            continue
        layers.append(layer)
        layer_by_shape[node.get("id")] = layer

    resolved = resolve_tracks(graph)
    taken: Dict[Any, set] = {}
    for attachment in resolved["attachments"]:
        shape_id = attachment["shape"]
        layer = layer_by_shape.get(shape_id)
        if layer is None:
            continue
        track_id = attachment["node"]
        prop = attachment["property"]
        key_nodes = [by_id[kf] for kf in attachment["keyframes"] if kf in by_id]

        default_easing = "linear"
        if track_id is not None:
            raw_easing = _params(by_id[track_id]).get("easing")
            if raw_easing not in (None, ""):
                if not isinstance(raw_easing, str) or raw_easing not in EASINGS:
                    fail(track_id, "unknown easing %r" % (raw_easing,))
                    continue
                default_easing = raw_easing
            if prop is None:
                fail(track_id, "track needs a 'property'")
                continue
            if not key_nodes:
                warnings.append(
                    "node %s: track %r has no keyframes and was dropped" % (track_id, prop)
                )
                continue
        elif prop is None:
            for key_node in key_nodes:
                fail(key_node.get("id"),
                     "keyframe needs a 'property' when connected directly to a shape")
            continue

        if prop not in ANIMATABLE:
            fail(track_id or key_nodes[0].get("id"),
                 "property %r is not animatable" % (prop,))
            continue
        if prop in taken.setdefault(shape_id, set()):
            fail(track_id or key_nodes[0].get("id"),
                 "property %r already has a track on this layer" % (prop,))
            continue
        taken[shape_id].add(prop)

        usable: List[Dict[str, Any]] = []
        for key_node in key_nodes:
            own = _property_name(_params(key_node).get("property"))
            if track_id is not None and own is not None and own != prop:
                fail(key_node.get("id"),
                     "keyframe property %r does not match track property %r" % (own, prop))
                continue
            usable.append(key_node)

        keys, issues = collect_keyframes(usable, default_easing)
        for node_id, message in issues:
            fail(node_id, message)
        if not keys:
            continue
        layer.setdefault("tracks", {})[prop] = keys

    for node_id in resolved["orphan_tracks"]:
        warnings.append("node %s: track is not connected to any shape" % (node_id,))
    for node_id in resolved["orphan_keyframes"]:
        warnings.append("node %s: keyframe is not connected to any shape" % (node_id,))

    scene_data = dict(meta)
    scene_data["layers"] = layers
    if not scene_data.get("name"):
        scene_data["name"] = "scene"
    try:
        Scene(scene_data)
    except (SceneError, TypeError, ValueError) as exc:
        fail(None, "scene is invalid: %s" % (exc,))

    ok = not errors
    return {
        "ok": ok,
        "scene": scene_data if ok else None,
        "errors": errors,
        "warnings": warnings,
    }
