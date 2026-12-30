"""The render pipeline shared by the CLI, REST server, MCP server and plugins."""
from __future__ import annotations

import copy
import os
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from .backends import get_backend
from .exporters import default_output, get_encoder
from .quality import resolve_quality
from .renderer import Renderer
from .scene import load_scene


class PipelineError(RuntimeError):
    pass


def _read_png_dir(directory):
    from PIL import Image
    names = sorted(f for f in os.listdir(directory) if f.endswith(".png"))
    for name in names:
        with Image.open(os.path.join(directory, name)) as im:
            yield np.asarray(im.convert("RGB"), dtype=np.uint8)


def _render_parallel(renderer, scene, quality, out_dir, jobs, progress=None):
    """Render frames with a thread pool, writing PNGs in order. Returns count."""
    from PIL import Image
    q = quality
    total = scene.frame_count
    done = {"n": 0}

    def work(i):
        frame = renderer.render_frame(scene, i / scene.fps, q)
        Image.fromarray(frame, "RGB").save(os.path.join(out_dir, "frame_%05d.png" % i))
        done["n"] += 1
        if progress:
            progress(done["n"], total)
        return i

    with ThreadPoolExecutor(max_workers=max(1, jobs)) as pool:
        list(pool.map(work, range(total)))
    return total


def run_render(scene, out=None, quality="standard", backend="auto", fmt="mp4",
               fps=None, crf=None, scale=None, mb=None, jobs=1, progress=None,
               quiet=False):
    """Render a scene and write it out. Returns a result dict."""
    scene = load_scene(scene)
    if fps is not None:
        scene = copy.copy(scene)
        scene.fps = float(fps)
    q = resolve_quality(quality, scale=scale, mb=mb)

    encoder = get_encoder(fmt)
    ok, reason = encoder.available()
    if not ok and fmt != "png":
        raise PipelineError("cannot write %s: %s" % (fmt, reason))

    out = out or default_output(scene, encoder)
    w = max(1, int(round(scene.width * q["scale"])))
    h = max(1, int(round(scene.height * q["scale"])))

    started = time.time()
    renderer = Renderer(backend)
    opts = {"fps": scene.fps, "crf": crf, "quality": q["preset"], "width": w, "height": h}

    tmpdir = None
    try:
        if jobs and int(jobs) > 1 and scene.frame_count > 1:
            tmpdir = tempfile.mkdtemp(prefix="animforge_")
            _render_parallel(renderer, scene, q, tmpdir, int(jobs), progress)
            frames = _read_png_dir(tmpdir)
        else:
            frames = renderer.frames(scene, q, progress=progress)
        result = encoder.encode(frames, out, scene, opts)
    finally:
        if tmpdir:
            import shutil
            shutil.rmtree(tmpdir, ignore_errors=True)

    result.update({
        "scene": scene.name,
        "quality": q["preset"],
        "scale": q["scale"],
        "motion_blur": q["mb"],
        "backend": renderer.backend.name,
        "width": w,
        "height": h,
        "fps": scene.fps,
        "elapsed_seconds": round(time.time() - started, 3),
    })
    return result
