"""Plugin loading.

A plugin is a directory containing `plugin.json`:

    {"name": "polyglot", "version": "1.0.0", "api_version": 1,
     "description": "...", "entry": "plugin.py"}

`plugin.py` must define `register(api)` which uses the PluginAPI to add tools,
quality presets, encoders or backends. Nothing is imported until discovered, so
a broken plugin cannot take the CLI down.
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
from typing import Any, Callable, Dict, List

API_VERSION = 1
BUILTIN_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "plugins")


def default_search_paths():
    paths = []
    env = os.environ.get("ANIMFORGE_PLUGINS", "")
    for piece in env.split(os.pathsep):
        if piece.strip():
            paths.append(os.path.abspath(piece.strip()))
    cwd = os.path.join(os.getcwd(), "plugins")
    paths.append(cwd)
    paths.append(os.path.expanduser("~/.animforge/plugins"))
    paths.append(BUILTIN_DIR)
    seen, out = set(), []
    for p in paths:
        if p not in seen and os.path.isdir(p):
            seen.add(p)
            out.append(p)
    return out


class Tool:
    __slots__ = ("name", "description", "input_schema", "handler", "source")

    def __init__(self, name, description, input_schema, handler, source="builtin"):
        self.name = name
        self.description = description
        self.input_schema = input_schema or {"type": "object", "properties": {}}
        self.handler = handler
        self.source = source

    def call(self, args: Dict[str, Any]):
        return self.handler(args or {})

    def spec(self):
        return {"name": self.name, "description": self.description,
                "inputSchema": self.input_schema, "source": self.source}


class PluginAPI:
    """Handed to each plugin's register()."""

    def __init__(self, registry):
        self.registry = registry
        self.warnings: List[str] = []

    def add_tool(self, name, description, input_schema, handler):
        self.registry.add_tool(Tool(name, description, input_schema, handler, source="plugin"))
        return name

    def add_quality(self, name, spec):
        from .quality import QUALITY_PRESETS
        QUALITY_PRESETS[name] = spec
        return name

    def add_encoder(self, encoder_cls):
        from .exporters import ENCODERS
        ENCODERS[encoder_cls.name] = encoder_cls
        return encoder_cls.name


class Plugin:
    def __init__(self, name, version, path, module, description=""):
        self.name = name
        self.version = version
        self.path = path
        self.module = module
        self.description = description

    def info(self):
        return {"name": self.name, "version": self.version, "path": self.path,
                "description": self.description}


class PluginError(Exception):
    pass


def load_plugin(plugin_dir, api):
    manifest_path = os.path.join(plugin_dir, "plugin.json")
    with open(manifest_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)
    if manifest.get("api_version", 1) != API_VERSION:
        raise PluginError("plugin %s targets api_version %s, need %s"
                          % (manifest.get("name"), manifest.get("api_version"), API_VERSION))
    entry = manifest.get("entry", "plugin.py")
    entry_path = os.path.join(plugin_dir, entry)
    if not os.path.isfile(entry_path):
        raise PluginError("plugin %s: entry %s missing" % (manifest.get("name"), entry))
    mod_name = "animforge_plugin_%s" % manifest.get("name", "anon").replace("-", "_")
    spec = importlib.util.spec_from_file_location(mod_name, entry_path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = module
    spec.loader.exec_module(module)
    if not hasattr(module, "register"):
        raise PluginError("plugin %s: plugin.py has no register(api)" % manifest.get("name"))
    module.register(api)
    return Plugin(manifest.get("name", os.path.basename(plugin_dir)),
                  manifest.get("version", "0"), plugin_dir, module,
                  manifest.get("description", ""))


def discover_plugins(registry, paths=None):
    """Load every plugin found. Returns (plugins, errors)."""
    api = PluginAPI(registry)
    plugins, errors = [], []
    for base in (paths if paths is not None else default_search_paths()):
        try:
            entries = sorted(os.listdir(base))
        except OSError:
            continue
        for entry in entries:
            pdir = os.path.join(base, entry)
            if not os.path.isdir(pdir) or not os.path.isfile(os.path.join(pdir, "plugin.json")):
                continue
            try:
                plugins.append(load_plugin(pdir, api))
            except Exception as exc:
                errors.append({"plugin": entry, "path": pdir, "error": str(exc)})
    return plugins, errors
