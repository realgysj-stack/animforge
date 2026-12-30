#!/usr/bin/env python3
"""Static integrity checks for the AnimForge web studio (``web/``).

Run from the repository root::

    python3 scripts/check_web.py [--quiet] [--json] [--no-node]

Checks performed:

* every ``web/js/**/*.js`` file is checked for static ``import`` statements;
  import targets must exist and export every name that is imported from them;
* ``web/index.html`` has no duplicate element ids and every stylesheet link
  and script src points at a file that exists;
* optionally, ``node --input-type=module --check`` parses each module. This is
  skipped cleanly when ``node`` is not on ``PATH`` (or with ``--no-node``).

One line per problem is printed as ``path:line: message`` on stdout, followed
by a summary unless ``--quiet`` is given. ``--json`` prints a machine readable
report instead. The exit code is 1 when problems are found and 0 otherwise.

The JavaScript scanning is deliberately regex based: it understands the module
syntax the studio is allowed to use (see ``docs/WEB_CONTRACT.md`` section 1),
not arbitrary JavaScript. Comments are blanked before scanning, but string
literals are not, so a string containing something that looks like an import
statement would be misread. That trade-off keeps the checker dependency free.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
JS_ROOT = WEB / "js"
INDEX = WEB / "index.html"

IDENT = r"[A-Za-z_$][\w$]*"


@dataclass(frozen=True)
class Problem:
    """A single finding, ordered by file then line when printed."""

    file: str
    line: int
    kind: str
    message: str

    def as_text(self) -> str:
        return f"{self.file}:{self.line}: {self.message}"


def _display(path: Path) -> str:
    """Repository relative path for display, falling back to the absolute path."""
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def _line_at(text: str, index: int) -> int:
    return text.count("\n", 0, index) + 1


# ---------------------------------------------------------------------------
# JavaScript scanning helpers
# ---------------------------------------------------------------------------

def strip_comments(source: str) -> str:
    """Blank out ``//`` and ``/* */`` comments, preserving offsets and newlines."""
    out: List[str] = []
    i = 0
    length = len(source)
    while i < length:
        ch = source[i]
        if ch in "'\"`":
            quote = ch
            out.append(ch)
            i += 1
            while i < length:
                current = source[i]
                out.append(current)
                if current == "\\" and i + 1 < length:
                    out.append(source[i + 1])
                    i += 2
                    continue
                i += 1
                if current == quote:
                    break
            continue
        if ch == "/" and i + 1 < length and source[i + 1] == "/":
            while i < length and source[i] != "\n":
                out.append(" ")
                i += 1
            continue
        if ch == "/" and i + 1 < length and source[i + 1] == "*":
            out.append("  ")
            i += 2
            while i < length:
                if source[i] == "*" and i + 1 < length and source[i + 1] == "/":
                    out.append("  ")
                    i += 2
                    break
                out.append("\n" if source[i] == "\n" else " ")
                i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


# Static import declarations are statements, so they always begin a line. Anchoring
# avoids false positives from the word "import" inside string literals, which this
# checker does not tokenise (see the module docstring's trade-off note).
IMPORT_RE = re.compile(
    r"^[ \t]*import\b(?!\s*\()\s*"
    r"(?:"
    r"(?P<clause>[^;'\"]*?)\s*from\s*(?P<quote>['\"])(?P<spec>[^'\"]+)(?P=quote)"
    r"|"
    r"(?P<side_quote>['\"])(?P<side_spec>[^'\"]+)(?P=side_quote)"
    r")",
    re.MULTILINE,
)

DEFAULT_IMPORT_RE = re.compile(r"^\s*(" + IDENT + r")")
NAMESPACE_IMPORT_RE = re.compile(r"\*\s*as\s+(" + IDENT + r")")
NAMED_IMPORT_RE = re.compile(r"\{([^}]*)\}", re.S)
NAMED_ENTRY_RE = re.compile(r"^\s*(" + IDENT + r")(?:\s+as\s+" + IDENT + r")?\s*$")

EXPORT_DECL_RE = re.compile(
    r"\bexport\s+(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s+(" + IDENT + r")"
)
EXPORT_DEFAULT_RE = re.compile(r"\bexport\s+default\b")
EXPORT_LIST_RE = re.compile(r"\bexport\s*\{([^}]*)\}", re.S)
EXPORT_STAR_RE = re.compile(r"\bexport\s*\*")
EXPORT_ENTRY_ALIAS_RE = re.compile(r"\s+as\s+(" + IDENT + r")\s*$")


class ModuleInfo:
    """Parsed export surface of one JavaScript file."""

    __slots__ = ("path", "exports", "star")

    def __init__(self, path: Path, exports: Set[str], star: bool) -> None:
        self.path = path
        self.exports = exports
        self.star = star


_MODULE_CACHE: Dict[Path, ModuleInfo] = {}


def parse_exports(source: str) -> Tuple[Set[str], bool]:
    """Return the exported names of a module and whether it re-exports ``*``."""
    exports: Set[str] = set()
    for match in EXPORT_DECL_RE.finditer(source):
        exports.add(match.group(1))
    if EXPORT_DEFAULT_RE.search(source):
        exports.add("default")
    for match in EXPORT_LIST_RE.finditer(source):
        for entry in match.group(1).split(","):
            entry = entry.strip()
            if not entry:
                continue
            alias = EXPORT_ENTRY_ALIAS_RE.search(entry)
            if alias:
                exports.add(alias.group(1))
                continue
            if re.fullmatch(IDENT, entry):
                exports.add(entry)
    return exports, bool(EXPORT_STAR_RE.search(source))


def module_info(path: Path) -> ModuleInfo:
    """Parse (and cache) the exports of ``path``."""
    resolved = path.resolve()
    cached = _MODULE_CACHE.get(resolved)
    if cached is not None:
        return cached
    try:
        text = resolved.read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = ""
    exports, star = parse_exports(strip_comments(text))
    info = ModuleInfo(resolved, exports, star)
    _MODULE_CACHE[resolved] = info
    return info


def import_details(match: "re.Match[str]") -> Tuple[Optional[str], List[str], Optional[str], str]:
    """Split an import match into ``(default, named, namespace, specifier)``."""
    side_spec = match.group("side_spec")
    if side_spec is not None:
        return None, [], None, side_spec

    spec = match.group("spec") or ""
    clause = match.group("clause") or ""
    default: Optional[str] = None
    namespace: Optional[str] = None
    named: List[str] = []

    namespace_match = NAMESPACE_IMPORT_RE.search(clause)
    if namespace_match:
        namespace = namespace_match.group(1)

    named_match = NAMED_IMPORT_RE.search(clause)
    if named_match:
        for entry in named_match.group(1).split(","):
            entry = entry.strip()
            if not entry:
                continue
            name_match = NAMED_ENTRY_RE.match(entry)
            if name_match:
                named.append(name_match.group(1))

    if not clause.lstrip().startswith(("*", "{")):
        default_match = DEFAULT_IMPORT_RE.match(clause)
        if default_match:
            default = default_match.group(1)

    return default, named, namespace, spec


# ---------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------

def check_module_imports(path: Path) -> List[Problem]:
    """Check every static import in one module resolves and names exist."""
    problems: List[Problem] = []
    rel = _display(path)
    try:
        source = path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        return [Problem(rel, 0, "read", f"cannot read module: {exc.strerror or exc}")]

    stripped = strip_comments(source)
    for match in IMPORT_RE.finditer(stripped):
        line = _line_at(stripped, match.start())
        default, named, _namespace, spec = import_details(match)
        if not spec:
            continue

        if not spec.startswith("."):
            problems.append(Problem(
                rel, line, "import-spec",
                f"import is not relative: '{spec}' (the studio has no dependencies)",
            ))
            continue
        if not spec.endswith(".js"):
            problems.append(Problem(
                rel, line, "import-spec",
                f"import target must end in .js: '{spec}'",
            ))
            continue

        target = (path.parent / spec).resolve()
        if not target.is_file():
            problems.append(Problem(
                rel, line, "missing-import",
                f"import target not found: '{spec}' (expected at {_display(target)})",
            ))
            continue

        info = module_info(target)
        if info.star:
            continue
        if default is not None and "default" not in info.exports:
            problems.append(Problem(
                rel, line, "missing-export",
                f"'{spec}' has no default export",
            ))
        for name in named:
            if name not in info.exports:
                problems.append(Problem(
                    rel, line, "missing-export",
                    f"'{name}' is not exported by '{spec}'",
                ))
    return problems


HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
TAG_RE = re.compile(r"<([A-Za-z][\w:-]*)\b([^>]*)>", re.S)
ATTR_RE = re.compile(r"([\w:.-]+)\s*=\s*([\"'])(.*?)\2", re.S)
EXTERNAL_URL_RE = re.compile(r"^(?:[A-Za-z][A-Za-z0-9+.-]*:|//)")


def _blank_html_comments(text: str) -> str:
    def replace(match: "re.Match[str]") -> str:
        return re.sub(r"[^\n]", " ", match.group(0))

    return HTML_COMMENT_RE.sub(replace, text)


def _attr_values(attrs: str) -> Dict[str, str]:
    values: Dict[str, str] = {}
    for match in ATTR_RE.finditer(attrs):
        values.setdefault(match.group(1).lower(), match.group(3))
    return values


def check_index() -> List[Problem]:
    """Check duplicate ids and local asset references in ``web/index.html``."""
    problems: List[Problem] = []
    if not INDEX.is_file():
        return [Problem(_display(INDEX), 0, "missing-html", "web/index.html not found")]

    rel = _display(INDEX)
    text = _blank_html_comments(
        INDEX.read_text(encoding="utf-8", errors="replace")
    )

    seen_ids: Dict[str, int] = {}
    for tag_match in TAG_RE.finditer(text):
        tag = tag_match.group(1).lower()
        attrs = _attr_values(tag_match.group(2))
        line = _line_at(text, tag_match.start())

        element_id = attrs.get("id")
        if element_id:
            if element_id in seen_ids:
                problems.append(Problem(
                    rel, line, "duplicate-id",
                    f"duplicate id '{element_id}' (first seen on line {seen_ids[element_id]})",
                ))
            else:
                seen_ids[element_id] = line

        if tag == "link":
            rel_tokens = attrs.get("rel", "").lower().split()
            if "stylesheet" in rel_tokens:
                href = attrs.get("href", "").strip()
                if href and not EXTERNAL_URL_RE.match(href):
                    target = _resolve_web_path(href)
                    if not target.is_file():
                        problems.append(Problem(
                            rel, line, "missing-asset",
                            f"stylesheet not found: {href} (expected at {_display(target)})",
                        ))
        elif tag == "script":
            src = attrs.get("src", "").strip()
            if src and not EXTERNAL_URL_RE.match(src):
                target = _resolve_web_path(src)
                if not target.is_file():
                    problems.append(Problem(
                        rel, line, "missing-asset",
                        f"script not found: {src} (expected at {_display(target)})",
                    ))
    return problems


def _resolve_web_path(reference: str) -> Path:
    """Resolve a document reference (query/hash stripped) against ``web/``."""
    clean = re.split(r"[?#]", reference, maxsplit=1)[0]
    if clean.startswith("/"):
        return (WEB / clean.lstrip("/")).resolve()
    return (WEB / clean).resolve()


def check_syntax(paths: Iterable[Path]) -> Tuple[str, List[Problem]]:
    """Run ``node --check`` on each module. Returns a status and findings."""
    node = shutil.which("node")
    if node is None:
        return "skipped", []

    problems: List[Problem] = []
    for path in paths:
        try:
            proc = subprocess.run(
                [node, "--input-type=module", "--check"],
                input=path.read_bytes(),
                capture_output=True,
                timeout=60,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            return f"error: {exc}", problems
        if proc.returncode == 0:
            continue
        stderr = proc.stderr.decode("utf-8", errors="replace").strip()
        line_match = re.search(r"\[stdin\]:(\d+)", stderr)
        line = int(line_match.group(1)) if line_match else 0
        detail = ""
        for candidate in stderr.splitlines():
            candidate = candidate.strip()
            if "Error" in candidate:
                detail = candidate
                break
        if not detail:
            detail = stderr.splitlines()[0].strip() if stderr else "unknown syntax error"
        problems.append(Problem(
            _display(path), line, "syntax",
            f"node --check failed: {detail[:200]}",
        ))
    return "checked", problems


def run_checks(run_node: bool = True) -> Tuple[List[Problem], Dict[str, object]]:
    """Run every check and return the sorted findings plus run metadata."""
    problems: List[Problem] = []
    meta: Dict[str, object] = {"node": "disabled"}

    js_files = sorted(JS_ROOT.rglob("*.js")) if JS_ROOT.is_dir() else []
    meta["modules"] = len(js_files)

    for path in js_files:
        problems.extend(check_module_imports(path))
    problems.extend(check_index())

    if run_node:
        status, syntax_problems = check_syntax(js_files)
        meta["node"] = status
        problems.extend(syntax_problems)

    unique: Dict[Tuple[str, int, str, str], Problem] = {}
    for problem in problems:
        unique.setdefault(
            (problem.file, problem.line, problem.kind, problem.message), problem
        )
    ordered = sorted(unique.values(), key=lambda p: (p.file, p.line, p.kind, p.message))
    return ordered, meta


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="check_web.py",
        description="Static integrity checks for the AnimForge web studio.",
    )
    parser.add_argument(
        "--quiet", action="store_true",
        help="print problems only; suppress the summary line",
    )
    parser.add_argument(
        "--json", action="store_true",
        help="print a JSON report instead of text",
    )
    parser.add_argument(
        "--no-node", action="store_true",
        help="skip the optional node --check syntax pass",
    )
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    problems, meta = run_checks(run_node=not args.no_node)

    if args.json:
        report = {
            "ok": not problems,
            "count": len(problems),
            "modules": meta.get("modules", 0),
            "node": meta.get("node"),
            "problems": [
                {"file": p.file, "line": p.line, "kind": p.kind, "message": p.message}
                for p in problems
            ],
        }
        print(json.dumps(report, indent=2, sort_keys=True))
        return 1 if problems else 0

    for problem in problems:
        print(problem.as_text())

    if not args.quiet:
        modules = meta.get("modules", 0)
        if problems:
            headline = (
                f"{len(problems)} "
                f"{'problem' if len(problems) == 1 else 'problems'} found"
            )
        else:
            headline = "no problems found"
        print(
            f"{headline} "
            f"({modules} JavaScript modules and web/index.html checked; "
            f"node syntax check: {meta.get('node')})"
        )
        if meta.get("node") == "skipped":
            print("note: node not on PATH; syntax check skipped", file=sys.stderr)

    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
