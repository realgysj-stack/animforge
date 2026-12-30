"""Static serving for the AnimForge web studio (``web/``).

This module only maps URL paths to files: it owns no socket and knows nothing about
HTTP framing. ``server.py`` asks :func:`resolve` / :func:`serve` for a decision and
writes the response itself.

Path handling is the security boundary. Everything a browser sends is untrusted, so a
path is only accepted when, after percent-decoding and normalisation, it still points at
a real file whose *resolved* location sits inside :data:`WEB_ROOT`.
"""
from __future__ import annotations

import os
import re
from typing import Dict, Optional, Tuple
from urllib.parse import unquote, urlsplit

# src/animforge/webapp.py -> ../../web relative to this package directory.
WEB_ROOT: str = os.path.realpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, os.pardir, "web")
)

_ROOT_REAL: str = WEB_ROOT
_INDEX_NAME = "index.html"

# Text types carry an explicit charset: without one a browser falls back to
# windows-1252 for HTML and may mojibake UTF-8 source.
MIME_TYPES: Dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
}
DEFAULT_MIME = "application/octet-stream"
INDEX_CACHE_CONTROL = "no-store"
ASSET_CACHE_CONTROL = "public, max-age=3600"
NOT_FOUND_BODY = b"Not Found\n"

_DRIVE_LETTER = re.compile(r"^[A-Za-z]:[\\/]")
_ENCODED_SEPARATOR = re.compile(r"%2f|%5c|%00", re.IGNORECASE)


def _safe_segments(path: object) -> Optional[Tuple[str, ...]]:
    """Split a URL path into path segments, or ``None`` when it must be refused.

    Refusal covers every way a client can try to leave the document root: encoded
    separators, backslashes, drive letters, null bytes and ``..`` segments.
    """
    if not isinstance(path, str):
        return None
    if "\x00" in path:
        return None
    raw = urlsplit(path).path
    if _ENCODED_SEPARATOR.search(raw):
        return None
    decoded = unquote(raw)
    if "\x00" in decoded or "\\" in decoded:
        return None
    if _DRIVE_LETTER.match(decoded):
        return None
    segments = []
    for segment in decoded.split("/"):
        if segment in ("", "."):
            continue
        if segment == "..":
            return None
        segments.append(segment)
    return tuple(segments)


def _inside_root(candidate: str) -> bool:
    real = os.path.realpath(candidate)
    return real == _ROOT_REAL or real.startswith(_ROOT_REAL + os.sep)


def resolve(path: object) -> Optional[str]:
    """Return the absolute file path for ``path``, or ``None`` if it is not servable.

    ``None`` means "do not read anything for this request": the path was unsafe, or it
    names a directory, a missing file, or a file outside :data:`WEB_ROOT` (symlinks are
    resolved before the containment check we do here).
    """
    segments = _safe_segments(path)
    if segments is None:
        return None
    candidate = os.path.join(_ROOT_REAL, *(segments or (_INDEX_NAME,)))
    if not _inside_root(candidate):
        return None
    real = os.path.realpath(candidate)
    if not os.path.isfile(real):
        return None
    return real


def content_type(path: object) -> str:
    """MIME type for a path or filename, guessing from its suffix."""
    if not isinstance(path, str) or not path:
        return DEFAULT_MIME
    name = unquote(urlsplit(path).path).rsplit("/", 1)[-1]
    _, suffix = os.path.splitext(name)
    return MIME_TYPES.get(suffix.lower(), DEFAULT_MIME)


def is_asset(path: object) -> bool:
    """True when ``path`` names a static file rather than an app route.

    A suffix is the signal: ``/js/app.js`` is an asset (so a missing one is a 404),
    while ``/compose/stage`` is a client-side route (so it falls back to ``index.html``).
    """
    if not isinstance(path, str) or not path:
        return False
    name = unquote(urlsplit(path).path).rsplit("/", 1)[-1]
    return bool(os.path.splitext(name)[1])


def _file_response(real_path: str) -> Tuple[int, Dict[str, str], bytes]:
    try:
        with open(real_path, "rb") as handle:
            body = handle.read()
    except OSError:
        return _not_found()
    is_index = os.path.basename(real_path) == _INDEX_NAME
    headers = {
        "Content-Type": content_type(real_path),
        "Content-Length": str(len(body)),
        # Advice for the client only; nothing here caches on the server side.
        "Cache-Control": INDEX_CACHE_CONTROL if is_index else ASSET_CACHE_CONTROL,
    }
    return 200, headers, body


def _not_found() -> Tuple[int, Dict[str, str], bytes]:
    headers = {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Length": str(len(NOT_FOUND_BODY)),
        "Cache-Control": INDEX_CACHE_CONTROL,
    }
    return 404, headers, NOT_FOUND_BODY


def serve(path: object) -> Tuple[int, Dict[str, str], bytes]:
    """Finish a static request as ``(status, headers, body_bytes)``.

    Existing files win. Unsafe or asset-shaped paths that do not exist are a 404;
    any other extension-less path is a client-side route, answered with ``index.html``.
    """
    real_path = resolve(path)
    if real_path is not None:
        return _file_response(real_path)
    if _safe_segments(path) is None or is_asset(path):
        return _not_found()
    index = resolve("/")
    if index is None:
        return _not_found()
    return _file_response(index)
