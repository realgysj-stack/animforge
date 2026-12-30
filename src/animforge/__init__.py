"""AnimForge - headless animation renderer.

Public surface:
    animforge.scene.load_scene(path_or_dict)
    animforge.renderer.Renderer(backend="auto").render(scene, quality="standard")
    animforge.exporters.EXPORTERS
"""
__version__ = "0.3.0"

from .scene import Scene, load_scene, SceneError  # noqa: F401
from .renderer import Renderer, RenderError  # noqa: F401
from .quality import QUALITY_PRESETS, resolve_quality  # noqa: F401
from .backends import available_backends, get_backend  # noqa: F401

__all__ = [
    "Scene", "load_scene", "SceneError", "Renderer", "RenderError",
    "QUALITY_PRESETS", "resolve_quality", "available_backends", "get_backend",
    "__version__",
]
