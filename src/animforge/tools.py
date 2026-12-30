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
