"""Tool registry: the single capability surface shared by CLI, MCP and REST.

Every capability is a named tool with a JSON schema. The CLI exposes them as
`animforge tool <name>`, the MCP server as `tools/call`, and plugins add more
by registering handlers.
"""
from __future__ import annotations

import json
import os

from .backends import available_backends
from .exporters import encoder_report, ENCODERS
from .plugins import Tool, discover_plugins
from .pipeline import PipelineError, run_render
from .quality import QUALITY_PRESETS
from .scene import SCENE_SCHEMA, load_scene


class Registry:
    def __init__(self):
        self.tools = {}
        self.plugins = []
        self.plugin_errors = []

    def add_tool(self, tool):
        if tool.name in self.tools:
            raise ValueError("duplicate tool name %r" % tool.name)
        self.tools[tool.name] = tool
        return tool

    def get(self, name):
        if name not in self.tools:
            raise KeyError("unknown tool %r (available: %s)"
                           % (name, ", ".join(sorted(self.tools))))
        return self.tools[name]

    def call(self, name, args=None):
        return self.get(name).call(args or {})

    def list(self):
        return [t.spec() for t in sorted(self.tools.values(), key=lambda t: t.name)]


# -- builtin handlers -------------------------------------------------------
def _render_animation(args):
    scene = args.get("scene")
    path = args.get("scene_path") or args.get("scene")
    if scene is None and not path:
        raise ValueError("render_animation needs 'scene' (object) or 'scene_path'")
    target = scene if isinstance(scene, dict) else path
    return run_render(
        target,
        out=args.get("out"),
        quality=args.get("quality", "standard"),
        backend=args.get("backend", "auto"),
        fmt=args.get("format", "mp4"),
        fps=args.get("fps"),
        crf=args.get("crf"),
        scale=args.get("scale"),
        mb=args.get("mb"),
        jobs=int(args.get("jobs") or 1),
    )


def _list_presets(_args):
    return {"presets": [
        {"name": k, "scale": v["scale"], "aa": v["aa"], "motion_blur": v["mb"],
         "shutter": v["shutter"], "description": v["desc"]}
        for k, v in sorted(QUALITY_PRESETS.items())]}


def _list_encoders(_args):
    return {"encoders": encoder_report()}


def _list_backends(_args):
    return {"backends": available_backends()}


def _validate_scene(args):
    target = args.get("scene") if isinstance(args.get("scene"), dict) else args.get("scene_path")
    if target is None:
        raise ValueError("validate_scene needs 'scene' or 'scene_path'")
    try:
        scene = load_scene(target)
    except Exception as exc:
        return {"valid": False, "error": str(exc)}
    return {"valid": True, "scene": scene.describe()}


def _describe_schema(_args):
    return {"schema": SCENE_SCHEMA}


def _json_object(value, field):
    """Parse a JSON object supplied as a string, e.g. from a shell argument."""
    text = value.strip()
    if not text.startswith("{"):
        raise ValueError("%s needs a JSON object, got %r" % (field, value))
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ValueError("%s is not valid JSON: %s" % (field, exc)) from None
    if not isinstance(parsed, dict):
        raise ValueError("%s must be a JSON object" % field)
    return parsed


def _scene_target(args, tool):
    """Resolve 'scene' (object or inline JSON) / 'scene_path' like other tools do."""
    scene = args.get("scene")
    if isinstance(scene, dict):
        return scene
    if isinstance(scene, str) and scene.strip().startswith("{"):
        return _json_object(scene, "scene")
    path = args.get("scene_path") or (scene if isinstance(scene, str) else None)
    if not path:
        raise ValueError("%s needs 'scene' (object) or 'scene_path'" % tool)
    return path


def _number_arg(args, key, as_int=False):
    """Coerce a CLI string or number, returning None when the key is absent."""
    raw = args.get(key)
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    try:
        return int(float(raw)) if as_int else float(raw)
    except (TypeError, ValueError):
        raise ValueError("%s must be a number, got %r" % (key, raw)) from None


def _quality_arg(args, tool):
    raw = args.get("quality", "standard")
    quality = str(raw if raw is not None else "standard").strip().lower()
    if quality not in QUALITY_PRESETS:
        raise ValueError("%s: unknown quality %r (choose from %s)"
                         % (tool, raw, ", ".join(sorted(QUALITY_PRESETS))))
    return quality


def _compile_scene_graph(args):
    graph = args.get("graph")
    if graph is None:
        raise ValueError("compile_scene_graph needs 'graph' (object)")
    if isinstance(graph, str):
        graph = _json_object(graph, "graph")
    if not isinstance(graph, dict):
        raise ValueError("compile_scene_graph: 'graph' must be an object")
    from . import compiler  # lazy: keeps registry construction dependency-free
    try:
        return compiler.compile_scene(graph)
    except compiler.CompilerError as exc:
        return {"ok": False, "scene": None, "warnings": [],
                "errors": [{"node": getattr(exc, "node", None), "message": str(exc)}]}


def _estimate_render(args):
    scene = load_scene(_scene_target(args, "estimate_render"))
    overrides = {}
    for key in ("scale", "fps"):
        value = _number_arg(args, key)
        if value is not None:
            overrides[key] = value
    mb = _number_arg(args, "mb", as_int=True)
    if mb is not None:
        overrides["mb"] = mb
    fmt = args.get("format")
    if isinstance(fmt, str) and fmt.strip():
        overrides["format"] = fmt.strip().lower()
    from . import optimize  # lazy: keeps registry construction dependency-free
    return optimize.estimate_render(scene, _quality_arg(args, "estimate_render"),
                                    **overrides)


def _optimize_export(args):
    scene = load_scene(_scene_target(args, "optimize_export"))
    raw_target = args.get("target", "web")
    target = str(raw_target if raw_target is not None else "web").strip().lower()
    from . import delivery  # lazy: keeps registry construction dependency-free
    delivery.get_target(target)
    constraints = {}
    max_seconds = _number_arg(args, "max_seconds")
    if max_seconds is not None:
        constraints["max_seconds"] = max_seconds
    for key in ("max_mb", "max_width"):
        value = _number_arg(args, key, as_int=True)
        if value is not None:
            constraints[key] = value
    from . import optimize  # lazy: keeps registry construction dependency-free
    return optimize.optimize_export(scene, target, **constraints)


def _list_delivery_targets(_args):
    from . import delivery  # lazy: keeps registry construction dependency-free
    return delivery.targets_json()


def register_builtins(registry):
    registry.add_tool(Tool(
        "render_animation",
        "Render an animation scene to a file. Accepts an inline scene object or a scene path.",
        {"type": "object", "properties": {
            "scene": {"type": "object", "description": "Inline scene JSON"},
            "scene_path": {"type": "string"},
            "quality": {"type": "string", "enum": sorted(QUALITY_PRESETS)},
            "backend": {"type": "string", "enum": ["auto", "cpu", "gpu"]},
            "format": {"type": "string", "enum": sorted(ENCODERS)},
            "out": {"type": "string"},
            "fps": {"type": "number"}, "crf": {"type": "integer"},
            "scale": {"type": "number"}, "mb": {"type": "integer"},
            "jobs": {"type": "integer"}},
         "anyOf": [{"required": ["scene"]}, {"required": ["scene_path"]}]},
        _render_animation))
    registry.add_tool(Tool("list_quality_presets", "List render quality presets.",
                           {"type": "object", "properties": {}}, _list_presets))
    registry.add_tool(Tool("list_encoders", "List export formats and their availability.",
                           {"type": "object", "properties": {}}, _list_encoders))
    registry.add_tool(Tool("list_backends", "List compute backends and GPU availability.",
                           {"type": "object", "properties": {}}, _list_backends))
    registry.add_tool(Tool("validate_scene", "Validate a scene without rendering it.",
                           {"type": "object", "properties": {
                               "scene": {"type": "object"}, "scene_path": {"type": "string"}}},
                           _validate_scene))
    registry.add_tool(Tool("describe_scene_schema", "Describe the scene JSON schema.",
                           {"type": "object", "properties": {}}, _describe_schema))
    registry.add_tool(Tool(
        "compile_scene_graph",
        "Compile a block graph into a scene without rendering it.",
        {"type": "object", "properties": {
            "graph": {"type": "object", "description": "Block graph JSON"}},
         "required": ["graph"]},
        _compile_scene_graph))
    registry.add_tool(Tool(
        "estimate_render",
        "Estimate render cost for a scene. Accepts an inline scene object or a scene path.",
        {"type": "object", "properties": {
            "scene": {"type": "object", "description": "Inline scene JSON"},
            "scene_path": {"type": "string"},
            "quality": {"type": "string", "enum": sorted(QUALITY_PRESETS)},
            "scale": {"type": "number"}, "mb": {"type": "integer"},
            "fps": {"type": "number"},
            "format": {"type": "string", "enum": sorted(ENCODERS)}},
         "anyOf": [{"required": ["scene"]}, {"required": ["scene_path"]}]},
        _estimate_render))
    registry.add_tool(Tool(
        "optimize_export",
        "Recommend export settings for a delivery target and estimate their cost.",
        {"type": "object", "properties": {
            "scene": {"type": "object", "description": "Inline scene JSON"},
            "scene_path": {"type": "string"},
            "target": {"type": "string",
                       "description": "Delivery target id (see list_delivery_targets)"},
            "max_mb": {"type": "integer"}, "max_seconds": {"type": "number"},
            "max_width": {"type": "integer"}},
         "anyOf": [{"required": ["scene"]}, {"required": ["scene_path"]}]},
        _optimize_export))
    registry.add_tool(Tool("list_delivery_targets", "List delivery targets for export.",
                           {"type": "object", "properties": {}}, _list_delivery_targets))
    return registry


def build_registry(load_plugins=True, plugin_paths=None):
    reg = Registry()
    register_builtins(reg)
    if load_plugins:
        plugins, errors = discover_plugins(reg, plugin_paths)
        reg.plugins = plugins
        reg.plugin_errors = errors
    return reg


def dumps(obj):
    return json.dumps(obj, indent=2, sort_keys=False, default=str)
