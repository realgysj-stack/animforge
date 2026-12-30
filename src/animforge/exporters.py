"""Export backends: every format AnimForge can write.

Each encoder takes a stream of uint8 RGB frames and writes its format. Video
encoders pipe raw frames straight into ffmpeg, so no intermediate files are
needed unless you ask for a PNG sequence.

Availability is probed, never assumed: `animforge encoders` reports exactly
what this machine can do and why anything is missing.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from typing import Iterable

import numpy as np

_FFMPEG_INFO = {"checked": False, "path": None, "encoders": set()}


def ffmpeg_path():
    global _FFMPEG_INFO
    if not _FFMPEG_INFO["checked"]:
        path = shutil.which("ffmpeg")
        _FFMPEG_INFO["path"] = path
        if path:
            try:
                out = subprocess.run([path, "-hide_banner", "-encoders"],
                                     capture_output=True, text=True, timeout=30)
                for line in out.stdout.splitlines():
                    parts = line.split()
                    if len(parts) >= 2 and parts[0].startswith("V"):
                        _FFMPEG_INFO["encoders"].add(parts[1])
            except Exception:
                pass
        _FFMPEG_INFO["checked"] = True
    return _FFMPEG_INFO["path"]


def ffmpeg_has_encoder(name):
    ffmpeg_path()
    return name in _FFMPEG_INFO["encoders"]


CRF_BY_PRESET = {"draft": 28, "preview": 24, "standard": 20, "high": 17, "ultra": 14}


class Encoder:
    name = ""
    ext = ""
    kind = "video"          # video | image | sequence
    description = ""
    needs_ffmpeg = True
    needs_even_dimensions = True
    codec = ""

    def available(self):
        if not self.needs_ffmpeg:
            return True, "built in"
        if not ffmpeg_path():
            return False, "ffmpeg not found on PATH"
        if self.codec and not ffmpeg_has_encoder(self.codec):
            return False, "ffmpeg lacks encoder %r" % self.codec
        return True, "ffmpeg %s" % self.codec

    def encode(self, frames: Iterable[np.ndarray], out_path, scene, opts):
        raise NotImplementedError

    # helper -------------------------------------------------------------
    def _ffmpeg_encode(self, frames, out_path, scene, opts, codec_args):
        w, h = _frame_size(frames, opts)
        fps = float(opts.get("fps") or scene.fps)
        cmd = [ffmpeg_path(), "-y", "-loglevel", "error",
               "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", "%dx%d" % (w, h), "-r", "%g" % fps, "-i", "-"]
        # yuv420p and yuv422 need even dimensions; pad by at most one pixel
        # rather than refusing to encode an odd-sized frame.
        if self.needs_even_dimensions:
            cmd += ["-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2"]
        cmd += codec_args
        cmd.append(out_path)
        os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE)
        count = 0
        pipe_error = None
        try:
            for frame in frames:
                if frame.shape[0] != h or frame.shape[1] != w:
                    raise ValueError("frame size mismatch: expected %dx%d got %dx%d"
                                     % (w, h, frame.shape[1], frame.shape[0]))
                try:
                    proc.stdin.write(np.ascontiguousarray(frame, dtype=np.uint8).tobytes())
                except (BrokenPipeError, OSError) as exc:
                    # ffmpeg exited early; its stderr below explains why
                    pipe_error = exc
                    break
                count += 1
        finally:
            try:
                proc.stdin.close()
            except Exception:
                pass
            err = proc.stderr.read().decode("utf-8", "replace")
            code = proc.wait()
        if code != 0:
            detail = err.strip()[:800] or (str(pipe_error) if pipe_error else "no output")
            raise RuntimeError("ffmpeg failed (%d): %s" % (code, detail))
        if count == 0:
            raise RuntimeError("no frames were rendered")
        return {"path": out_path, "frames": count, "bytes": os.path.getsize(out_path)}


def _frame_size(frames, opts):
    w = opts.get("width")
    h = opts.get("height")
    if w and h:
        return int(w), int(h)
    for f in frames:
        return f.shape[1], f.shape[0]
    raise RuntimeError("no frames were rendered")


class Mp4Encoder(Encoder):
    name = "mp4"
    ext = ".mp4"
    codec = "libx264"
    description = "H.264 in MP4. Universal playback, small files."

    def encode(self, frames, out_path, scene, opts):
        preset = opts.get("quality", "standard")
        crf = opts.get("crf") or CRF_BY_PRESET.get(preset if isinstance(preset, str) else "standard", 20)
        faststart = ["-movflags", "+faststart"] if self.codec == "libx264" else []
        return self._ffmpeg_encode(frames, out_path, scene, opts, [
            "-c:v", self.codec, "-preset", "medium", "-crf", str(crf),
            "-pix_fmt", "yuv420p", *faststart])


class WebmEncoder(Mp4Encoder):
    name = "webm"
    ext = ".webm"
    codec = "libvpx-vp9"
    description = "VP9 in WebM. Web-friendly, slower to encode."

    def encode(self, frames, out_path, scene, opts):
        crf = opts.get("crf") or 32
        return self._ffmpeg_encode(frames, out_path, scene, opts, [
            "-c:v", "libvpx-vp9", "-crf", str(crf), "-b:v", "0",
            "-row-mt", "1", "-pix_fmt", "yuv420p"])


class ProResEncoder(Mp4Encoder):
    name = "mov"
    ext = ".mov"
    codec = "prores_ks"
    description = "ProRes 422 HQ in QuickTime. Editing and archive master."

    def encode(self, frames, out_path, scene, opts):
        return self._ffmpeg_encode(frames, out_path, scene, opts, [
            "-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"])


class GifEncoder(Encoder):
    name = "gif"
    ext = ".gif"
    needs_ffmpeg = False
    kind = "image"
    description = "Animated GIF via Pillow palette quantisation."

    def available(self):
        try:
            import PIL  # noqa: F401
            return True, "pillow"
        except Exception as exc:
            return False, "pillow missing: %s" % exc

    def encode(self, frames, out_path, scene, opts):
        from PIL import Image
        fps = float(opts.get("fps") or scene.fps)
        delay = max(10, int(round(1000.0 / fps)))
        imgs = [Image.fromarray(np.asarray(f, dtype=np.uint8), "RGB")
                .convert("P", palette=Image.ADAPTIVE, colors=256) for f in frames]
        if not imgs:
            raise RuntimeError("no frames were rendered")
        os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
        imgs[0].save(out_path, save_all=True, append_images=imgs[1:], duration=delay,
                     loop=0, optimize=False, disposal=2)
        return {"path": out_path, "frames": len(imgs), "bytes": os.path.getsize(out_path)}


class ApngEncoder(GifEncoder):
    name = "apng"
    ext = ".png"
    description = "Animated PNG via Pillow. Lossless, alpha-friendly."

    def encode(self, frames, out_path, scene, opts):
        from PIL import Image
        fps = float(opts.get("fps") or scene.fps)
        delay = max(10, int(round(1000.0 / fps)))
        imgs = [Image.fromarray(np.asarray(f, dtype=np.uint8), "RGB") for f in frames]
        if not imgs:
            raise RuntimeError("no frames were rendered")
        os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
        imgs[0].save(out_path, save_all=True, append_images=imgs[1:], duration=delay,
                     loop=0, format="PNG")
        return {"path": out_path, "frames": len(imgs), "bytes": os.path.getsize(out_path)}


class PngSequenceEncoder(Encoder):
    name = "png"
    ext = ""
    needs_ffmpeg = False
    kind = "sequence"
    description = "Numbered PNG frames in a directory. Compositing input."

    def available(self):
        try:
            from PIL import Image  # noqa: F401
            return True, "pillow"
        except Exception as exc:
            return False, "pillow missing: %s" % exc

    def encode(self, frames, out_path, scene, opts):
        from PIL import Image
        out_dir = out_path
        os.makedirs(out_dir, exist_ok=True)
        written, total = [], 0
        for i, frame in enumerate(frames):
            path = os.path.join(out_dir, "frame_%05d.png" % i)
            Image.fromarray(np.asarray(frame, dtype=np.uint8), "RGB").save(path)
            written.append(path)
            total += os.path.getsize(path)
        if not written:
            raise RuntimeError("no frames were rendered")
        return {"path": out_dir, "frames": len(written), "bytes": total,
                "first_frame": written[0], "last_frame": written[-1]}


ENCODERS = {cls.name: cls for cls in (
    Mp4Encoder, WebmEncoder, ProResEncoder, GifEncoder, ApngEncoder, PngSequenceEncoder)}


def get_encoder(name):
    key = (name or "mp4").lower().lstrip(".")
    aliases = {
        "h264": "mp4", "m4v": "mp4", "mov": "mov", "prores": "mov",
        "vp9": "webm", "png_sequence": "png", "pngs": "png", "frames": "png",
        "animated_gif": "gif", "animated_png": "apng",
    }
    key = aliases.get(key, key)
    if key not in ENCODERS:
        raise ValueError("unknown format %r (available: %s)"
                         % (name, ", ".join(sorted(ENCODERS))))
    return ENCODERS[key]()


def default_output(scene, encoder, out_dir="renders"):
    os.makedirs(out_dir, exist_ok=True)
    base = os.path.join(out_dir, scene.name)
    return base + encoder.ext if encoder.ext else base + "_frames"


def encoder_report():
    rows = []
    for name, cls in sorted(ENCODERS.items()):
        enc = cls()
        ok, reason = enc.available()
        rows.append({"format": name, "available": ok, "detail": reason,
                     "kind": enc.kind, "description": enc.description})
    return rows


def probe_frame_producer(renderer, scene, quality):
    """Return a callable producing a fresh frame iterator (encoders may re-read)."""
    return lambda progress=None: renderer.frames(scene, quality, progress=progress)
