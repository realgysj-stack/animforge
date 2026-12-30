"""Command line interface."""
from __future__ import annotations

import argparse
import json
import os
import sys

from . import __version__
from .exporters import ENCODERS, encoder_report
from .backends import available_backends
from .pipeline import PipelineError, run_render
from .quality import QUALITY_PRESETS
from .scene import SceneError, load_scene
from .tools import build_registry, dumps


def _progress_printer(quiet):
    if quiet:
        return None
    state = {"last": -1}

    def cb(done, total):
        pct = int(100 * done / max(1, total))
        if pct != state["last"]:
            state["last"] = pct
            sys.stderr.write("\r  rendering %3d%% (%d/%d)" % (pct, done, total))
            sys.stderr.flush()
            if done >= total:
                sys.stderr.write("\n")
    return cb


def cmd_render(args):
    if args.encoder:
        args.format = args.encoder
    try:
        result = run_render(
            args.scene, out=args.out, quality=args.quality, backend=args.backend,
            fmt=args.format, fps=args.fps, crf=args.crf, scale=args.scale,
            mb=args.mb, jobs=args.jobs, progress=_progress_printer(args.quiet))
    except (PipelineError, SceneError, ValueError) as exc:
        print("error: %s" % exc, file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        print("rendered %s" % result.get("scene"))
        print("  output    %s" % result.get("path"))
        print("  frames    %s @ %s fps, %sx%s" % (result.get("frames"), result.get("fps"),
                                                  result.get("width"), result.get("height")))
        print("  quality   %s (scale %s, blur %s)" % (result.get("quality"),
                                                      result.get("scale"),
                                                      result.get("motion_blur")))
        print("  backend   %s" % result.get("backend"))
        print("  time      %ss" % result.get("elapsed_seconds"))
        if result.get("bytes"):
            print("  size      %.1f KB" % (result["bytes"] / 1024.0))
    return 0


def cmd_presets(args):
    rows = []
    for k, v in sorted(QUALITY_PRESETS.items()):
        rows.append((k, v["scale"], "yes" if v["aa"] else "no", v["mb"], v["desc"]))
    print("%-10s %-7s %-4s %-4s %s" % ("PRESET", "SCALE", "AA", "MB", "DESCRIPTION"))
    for r in rows:
        print("%-10s %-7s %-4s %-4s %s" % r)
    return 0


def cmd_encoders(args):
    print("%-8s %-10s %-6s %s" % ("FORMAT", "AVAILABLE", "KIND", "DETAIL"))
    for row in encoder_report():
        print("%-8s %-10s %-6s %s" % (row["format"], "yes" if row["available"] else "no",
                                      row["kind"], row["detail"]))
    return 0


def cmd_backends(args):
    for b in available_backends():
        state = "available" if b["available"] else "unavailable"
        print("%-4s %-12s %s" % (b["name"], state, b["detail"]))
    return 0


def cmd_validate(args):
    try:
        scene = load_scene(args.scene)
    except (SceneError, ValueError) as exc:
        print("invalid: %s" % exc, file=sys.stderr)
        return 1
    print(json.dumps({"valid": True, "scene": scene.describe()}, indent=2))
    return 0


def cmd_schema(args):
    from .scene import SCENE_SCHEMA
    print(json.dumps(SCENE_SCHEMA, indent=2))
    return 0


def cmd_plugins(args):
    reg = build_registry()
    if not reg.plugins and not reg.plugin_errors:
        print("no plugins found")
        return 0
    for p in reg.plugins:
        info = p.info()
        print("%-12s %-8s %s" % (info["name"], info["version"], info["path"]))
        if info.get("description"):
            print("             %s" % info["description"])
    for e in reg.plugin_errors:
        print("failed: %s (%s)" % (e["plugin"], e["error"]), file=sys.stderr)
    return 0


def cmd_tools(args):
    reg = build_registry()
    for t in reg.list():
        print("%-24s %-9s %s" % (t["name"], t["source"], t["description"]))
    return 0


def cmd_tool(args):
    reg = build_registry()
    try:
        payload = json.loads(args.args) if args.args else {}
    except json.JSONDecodeError as exc:
        print("error: --args is not valid JSON: %s" % exc, file=sys.stderr)
        return 1
    try:
        result = reg.call(args.name, payload)
    except KeyError as exc:
        print("error: %s" % exc, file=sys.stderr)
        return 1
    except Exception as exc:
        print("error: %s" % exc, file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, default=str))
    return 0


def cmd_serve(args):
    from .server import serve
    return serve(host=args.host, port=args.port)


def cmd_mcp(args):
    from .mcp_server import serve_stdio
    return serve_stdio()


def _base_url(host, port):
    if ":" in host and not host.startswith("["):
        host = "[%s]" % host
    return "http://%s:%d" % (host, port)


def cmd_web(args):
    from .server import serve
    base = _base_url(args.host, args.port)
    print("studio  %s/" % base)
    print("api     %s" % base)
    if not args.no_browser:
        try:
            import webbrowser
            opener = getattr(webbrowser, "open", None)
            if callable(opener):
                opener(base + "/")
        except Exception:
            pass
    return serve(host=args.host, port=args.port)


def build_parser():
    p = argparse.ArgumentParser(
        prog="animforge",
        description="Headless animation renderer: CPU/GPU backends, quality presets, many exports.")
    p.add_argument("--version", action="version", version="animforge %s" % __version__)
    sub = p.add_subparsers(dest="command")

    r = sub.add_parser("render", help="render a scene to a file")
    r.add_argument("scene", help="path to scene JSON")
    r.add_argument("-o", "--out", help="output path (format dependent)")
    r.add_argument("-q", "--quality", default="standard",
                   choices=sorted(QUALITY_PRESETS), help="quality preset (default standard)")
    r.add_argument("-b", "--backend", default="auto", choices=["auto", "cpu", "gpu"],
                   help="compute backend (default auto)")
    r.add_argument("-f", "--format", default="mp4", choices=sorted(ENCODERS),
                   help="export format (default mp4)")
    r.add_argument("--fps", type=float, help="override frame rate")
    r.add_argument("--crf", type=int, help="encoder quality (lower is better)")
    r.add_argument("--scale", type=float, help="override resolution scale")
    r.add_argument("--mb", type=int, help="override motion blur samples")
    r.add_argument("--encoder", help="alias for --format")
    r.add_argument("-j", "--jobs", type=int, default=1, help="parallel frame workers")
    r.add_argument("--json", action="store_true", help="machine readable output")
    r.add_argument("--quiet", action="store_true", help="no progress output")
    r.set_defaults(func=cmd_render)

    sub.add_parser("presets", help="list quality presets").set_defaults(func=cmd_presets)
    sub.add_parser("encoders", help="list export formats").set_defaults(func=cmd_encoders)
    sub.add_parser("backends", help="list compute backends").set_defaults(func=cmd_backends)
    sub.add_parser("plugins", help="list loaded plugins").set_defaults(func=cmd_plugins)
    sub.add_parser("tools", help="list available tools").set_defaults(func=cmd_tools)
    sub.add_parser("schema", help="print the scene schema").set_defaults(func=cmd_schema)

    v = sub.add_parser("validate", help="validate a scene")
    v.add_argument("scene")
    v.set_defaults(func=cmd_validate)

    t = sub.add_parser("tool", help="call a tool by name")
    t.add_argument("name")
    t.add_argument("--args", default="{}", help="JSON arguments")
    t.set_defaults(func=cmd_tool)

    s = sub.add_parser("serve", help="run the REST server")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8770)
    s.set_defaults(func=cmd_serve)

    w = sub.add_parser("web", help="run the REST server and open the web studio")
    w.add_argument("--host", default="127.0.0.1")
    w.add_argument("--port", type=int, default=8770)
    w.add_argument("--no-browser", action="store_true",
                   help="do not open the studio in a browser")
    w.set_defaults(func=cmd_web)

    sub.add_parser("mcp", help="run the MCP stdio server").set_defaults(func=cmd_mcp)

    sub.add_parser("mcp-info", help="print MCP server configuration").set_defaults(func=cmd_mcp_info)
    return p


def cmd_mcp_info(args):
    exe = os.environ.get("ANIMFORGE_EXE", "animforge")
    cfg = {"mcpServers": {"animforge": {"command": exe, "args": ["mcp"]}}}
    print(json.dumps(cfg, indent=2))
    return 0


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return 0
    return args.func(args) or 0


if __name__ == "__main__":
    sys.exit(main())
