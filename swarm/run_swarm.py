#!/usr/bin/env python3
"""Dependency-free render swarm driver for AnimForge.

Reads swarm/swarm.config.json, expands the requested scene/quality/format
grid, renders every combination in parallel with subprocess calls to the
animforge CLI, and writes swarm/manifest.json with per-task results.

Standard library only. No shell is used to run commands.

Exit codes:
    0  every task succeeded (or --dry-run completed)
    1  at least one render task failed
    2  usage error, bad config, no scenes, or the animforge CLI is missing
"""
from __future__ import annotations

import argparse
import json
import os
import shlex
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIG = SCRIPT_DIR / "swarm.config.json"

EXIT_OK = 0
EXIT_TASK_FAILED = 1
EXIT_USAGE = 2

LOG_TAIL = 4000


class UsageError(Exception):
    """Bad input from the user or a broken config: exit 2."""


class ConfigError(UsageError):
    """swarm.config.json is missing required structure."""


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# --------------------------------------------------------------------------
# config
# --------------------------------------------------------------------------

def load_config(path: Path) -> dict:
    if not path.is_file():
        raise ConfigError("config not found: %s" % path)
    try:
        with path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
    except json.JSONDecodeError as exc:
        raise ConfigError("%s is not valid JSON: %s" % (path, exc)) from None
    if not isinstance(data, dict):
        raise ConfigError("%s must contain a JSON object" % path)
    for key in ("paths", "render", "concurrency", "retry"):
        if not isinstance(data.get(key), dict):
            raise ConfigError("config is missing the %r object" % key)
    for key in ("work_dir", "output_dir", "manifest"):
        if not isinstance(data["paths"].get(key), str) or not data["paths"][key]:
            raise ConfigError("config is missing paths.%s" % key)
    command = data["render"].get("command")
    if not isinstance(command, list) or not command or not all(isinstance(t, str) for t in command):
        raise ConfigError("config render.command must be a non-empty list of strings")
    return data


def cfg_int(section: dict, key: str, default: int, minimum: int = 1) -> int:
    value = section.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ConfigError("%s must be a number" % key)
    return max(minimum, int(value))


def cfg_float(section: dict, key: str, default: float, minimum: float = 0.0) -> float:
    value = section.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ConfigError("%s must be a number" % key)
    return max(minimum, float(value))


def resolve_under(root: Path, raw: str) -> Path:
    path = Path(os.path.expanduser(raw))
    return path if path.is_absolute() else (root / path)


# --------------------------------------------------------------------------
# scenes and arguments
# --------------------------------------------------------------------------

def expand_scenes(raw_inputs, repo_root: Path):
    """Turn file and directory arguments into a de-duplicated file list."""
    scenes: list[Path] = []
    seen: set[str] = set()
    missing = []
    for raw in raw_inputs:
        candidate = Path(os.path.expanduser(raw))
        path = candidate if candidate.is_absolute() else (Path.cwd() / candidate)
        if not path.exists():
            alt = candidate if candidate.is_absolute() else (repo_root / candidate)
            if alt.exists():
                path = alt
        if not path.exists():
            missing.append(raw)
            continue
        if path.is_dir():
            found = sorted(p for p in path.glob("*.json") if p.is_file())
            if not found:
                raise UsageError("no *.json scene files in directory: %s" % path)
        else:
            found = [path]
        for item in found:
            resolved = item.resolve()
            key = str(resolved)
            if key in seen:
                continue
            seen.add(key)
            scenes.append(resolved)
    if missing:
        raise UsageError("scene input not found: %s" % ", ".join(missing))
    if not scenes:
        raise UsageError("no scene files given; pass --scenes <file-or-dir> [...]")
    return scenes


def split_list(values):
    out = []
    for value in values or []:
        for part in str(value).split(","):
            part = part.strip()
            if part and part not in out:
                out.append(part)
    return out


# --------------------------------------------------------------------------
# CLI discovery
# --------------------------------------------------------------------------

def resolve_cli(config: dict, repo_root: Path):
    """Return (argv_prefix, env, description) for invoking animforge."""
    render = config["render"]
    name = render.get("cli") or "animforge"
    if not isinstance(name, str):
        raise ConfigError("render.cli must be a string")

    found = shutil.which(name)
    if found:
        return [found], dict(os.environ), found

    module = render.get("module_fallback") or [sys.executable, "-m", "animforge"]
    if not isinstance(module, list) or not all(isinstance(t, str) for t in module):
        raise ConfigError("render.module_fallback must be a list of strings")
    python = sys.executable or "python3"
    module = [python if tok in ("python3", "python") else tok for tok in module]

    env = dict(os.environ)
    src = repo_root / "src"
    attempts = []
    probes = [("clean environment", dict(env))]
    if src.is_dir():
        with_src = dict(env)
        existing = with_src.get("PYTHONPATH", "")
        with_src["PYTHONPATH"] = (str(src) + os.pathsep + existing) if existing else str(src)
        probes.append(("with %s on PYTHONPATH" % src, with_src))

    for label, probe_env in probes:
        try:
            proc = subprocess.run(
                [python, "-c", "import animforge"],
                capture_output=True, text=True, timeout=120, env=probe_env,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            attempts.append("%s: %s" % (label, exc))
            continue
        if proc.returncode == 0:
            return module, probe_env, "%s (import via %s)" % (
                " ".join(shlex.quote(t) for t in module), label)
        detail = (proc.stderr or proc.stdout or "").strip().splitlines()
        attempts.append("%s: %s" % (label, detail[-1] if detail else "import failed"))

    raise UsageError(
        "the animforge CLI is not available.\n"
        "  tried %r on PATH: not found\n"
        "  tried %s: import failed\n"
        "  %s\n"
        "  install it with:  pip install -e %s"
        % (name, " ".join(module), "\n  ".join(attempts), shlex.quote(str(repo_root)))
    )


def build_command(template, base, values):
    argv = []
    for token in template:
        if token == "{cli}":
            argv.extend(base)
            continue
        try:
            argv.append(token.format(**values))
        except KeyError as exc:
            raise ConfigError(
                "render.command placeholder %s is not supported (known: "
                "{cli}, {scene}, {scene_stem}, {quality}, {format}, {output})" % exc
            ) from None
    return argv


# --------------------------------------------------------------------------
# task execution
# --------------------------------------------------------------------------

def run_one(task, *, base, env, repo_root, timeout, retry, log_dir):
    attempts = 0
    max_attempts = cfg_int(retry, "max_attempts", 1)
    backoff = cfg_float(retry, "backoff_seconds", 1.0)
    multiplier = cfg_float(retry, "backoff_multiplier", 2.0, minimum=1.0)
    max_backoff = cfg_float(retry, "max_backoff_seconds", 30.0)
    retry_codes = retry.get("retry_on_exit_codes", [])
    if not isinstance(retry_codes, list):
        retry_codes = []
    retry_codes = {int(c) for c in retry_codes if isinstance(c, (int, float)) and not isinstance(c, bool)}

    started = time.monotonic()
    last_error = ""
    exit_code = None
    timed_out = False
    stdout = ""
    stderr = ""

    while attempts < max_attempts:
        attempts += 1
        exit_code = None
        timed_out = False
        try:
            probe = subprocess.run(
                task["command"], cwd=str(repo_root), env=env,
                capture_output=True, text=True, timeout=timeout,
            )
            exit_code = probe.returncode
            stdout = probe.stdout or ""
            stderr = probe.stderr or ""
            if exit_code == 0:
                break
            last_error = "exit code %d" % exit_code
            if exit_code not in retry_codes:
                break
        except subprocess.TimeoutExpired as exc:
            timed_out = True
            stdout = _as_text(exc.stdout)
            stderr = _as_text(exc.stderr)
            last_error = "timed out after %ss" % timeout
        except FileNotFoundError as exc:
            last_error = "command not found: %s" % exc
            exit_code = 127
            break
        except OSError as exc:
            last_error = "could not run command: %s" % exc
            exit_code = 126
            break

        if attempts < max_attempts:
            time.sleep(min(max_backoff, backoff * (multiplier ** (attempts - 1))))

    duration = round(time.monotonic() - started, 3)
    ok = exit_code == 0 and not timed_out
    output_path = Path(task["output"])

    log_path = None
    if stdout.strip() or stderr.strip():
        log_path = log_dir / ("%s.log" % task["id"].replace(":", "__").replace("/", "_"))
        try:
            log_dir.mkdir(parents=True, exist_ok=True)
            log_path.write_text(
                "$ %s\n\n--- stdout ---\n%s\n--- stderr ---\n%s\n"
                % (shlex.join(task["command"]), stdout, stderr),
                encoding="utf-8",
            )
        except OSError:
            log_path = None

    return {
        "id": task["id"],
        "scene": task["scene"],
        "quality": task["quality"],
        "format": task["format"],
        "output": task["output"],
        "command": task["command"],
        "status": "ok" if ok else "failed",
        "exit_code": exit_code,
        "attempts": attempts,
        "duration_seconds": duration,
        "output_exists": output_path.exists(),
        "output_is_dir": output_path.is_dir(),
        "timed_out": timed_out,
        "error": "" if ok else (last_error or "unknown failure"),
        "log": str(log_path) if log_path else None,
        "stdout_tail": stdout[-LOG_TAIL:] if not ok else "",
        "stderr_tail": stderr[-LOG_TAIL:] if not ok else "",
    }


def _as_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return str(value)


# --------------------------------------------------------------------------
# output
# --------------------------------------------------------------------------

def print_table(rows, headers):
    widths = [len(h) for h in headers]
    for row in rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(str(cell)))
    line = "  ".join(h.ljust(widths[i]) for i, h in enumerate(headers))
    print(line.rstrip())
    print("  ".join("-" * widths[i] for i in range(len(headers))))
    for row in rows:
        print("  ".join(str(cell).ljust(widths[i]) for i, cell in enumerate(row)).rstrip())


def shorten(text, limit=58):
    text = str(text)
    if len(text) <= limit:
        return text
    return "..." + text[-(limit - 3):]


def write_manifest(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, sort_keys=False)
        fh.write("\n")
    os.replace(tmp, path)


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------

def parse_args(argv):
    parser = argparse.ArgumentParser(
        prog="run_swarm.py",
        description="Render every scene/quality/format combination of an AnimForge job in parallel.",
    )
    parser.add_argument("job", nargs="*", help="free-form job description (optional)")
    parser.add_argument("--scenes", nargs="+", required=True, metavar="PATH",
                        help="scene JSON files or directories to render")
    parser.add_argument("--quality", action="append", metavar="NAME",
                        help="quality preset (repeatable or comma separated); default from config")
    parser.add_argument("--format", action="append", metavar="EXT",
                        help="export format (repeatable or comma separated); default from config")
    parser.add_argument("--jobs", type=int, metavar="N",
                        help="max parallel renders; default from config")
    parser.add_argument("--dry-run", action="store_true",
                        help="print the planned commands and exit without rendering")
    parser.add_argument("--config", metavar="PATH", default=str(DEFAULT_CONFIG),
                        help="path to swarm.config.json")
    return parser.parse_args(argv)


def plan_tasks(scenes, qualities, formats, output_dir, layouts, template, base):
    """layouts is (default_layout, sequence_layout, sequence_formats)."""
    default_layout, sequence_layout, sequence_formats = layouts
    tasks = []
    for scene in scenes:
        stem = scene.stem
        for quality in qualities:
            for fmt in formats:
                layout = sequence_layout if fmt in sequence_formats else default_layout
                rel = layout.format(quality=quality, format=fmt,
                                    scene_stem=stem, project=stem)
                output = output_dir / rel
                values = {
                    "scene": str(scene), "scene_stem": stem, "quality": quality,
                    "format": fmt, "output": str(output),
                }
                tasks.append({
                    "id": "%s:%s:%s" % (stem, quality, fmt),
                    "scene": str(scene),
                    "quality": quality,
                    "format": fmt,
                    "output": str(output),
                    "command": build_command(template, base, values),
                })
    return tasks


def main(argv=None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])

    try:
        config_path = Path(os.path.expanduser(args.config)).resolve()
        config = load_config(config_path)
        repo_root = config_path.parent.parent

        render = config["render"]
        concurrency = config["concurrency"]
        retry = config["retry"]
        paths = config["paths"]

        output_dir = resolve_under(repo_root, paths["output_dir"])
        work_dir = resolve_under(repo_root, paths["work_dir"])
        manifest_path = resolve_under(repo_root, paths["manifest"])
        log_dir = resolve_under(repo_root, paths.get("log_dir") or str(work_dir / "logs"))

        qualities = split_list(args.quality) or list(render.get("default_qualities") or ["preview"])
        formats = split_list(args.format) or list(render.get("default_formats") or ["mp4"])
        if not qualities:
            raise UsageError("no quality presets selected")
        if not formats:
            raise UsageError("no export formats selected")

        known_q = render.get("known_qualities") or []
        known_f = render.get("known_formats") or []
        for name in qualities:
            if known_q and name not in known_q:
                print("warning: unknown quality preset %r (known: %s)"
                      % (name, ", ".join(map(str, known_q))), file=sys.stderr)
        for name in formats:
            if known_f and name not in known_f:
                print("warning: unknown format %r (known: %s)"
                      % (name, ", ".join(map(str, known_f))), file=sys.stderr)

        limit = args.jobs if args.jobs is not None else concurrency.get(
            "max_parallel_renders", concurrency.get("max_parallel", 1))
        if isinstance(limit, bool) or not isinstance(limit, int):
            raise ConfigError("concurrency.max_parallel* must be an integer")
        if args.jobs is not None and args.jobs < 1:
            raise UsageError("--jobs must be at least 1")
        limit = max(1, int(limit))

        timeout = cfg_int(concurrency, "subprocess_timeout_seconds", 1800)
        default_layout = render.get("output_layout") or "{quality}/{format}/{scene_stem}.{format}"
        sequence_layout = render.get("sequence_output_layout") or default_layout
        sequence_formats = set(render.get("sequence_formats") or [])
        if not isinstance(render.get("sequence_formats", []), list):
            raise ConfigError("render.sequence_formats must be a list")
        template = render["command"]

        scenes = expand_scenes(args.scenes, repo_root)
        try:
            base, env, cli_desc = resolve_cli(config, repo_root)
        except UsageError:
            if not args.dry_run:
                raise
            base = [str(render.get("cli") or "animforge")]
            env = dict(os.environ)
            cli_desc = "%s (not found; dry run only)" % base[0]
            print("warning: the animforge CLI was not found; showing the plan anyway",
                  file=sys.stderr)

        tasks = plan_tasks(scenes, qualities, formats, output_dir,
                           (default_layout, sequence_layout, sequence_formats),
                           template, base)
        job = " ".join(args.job).strip()

        if args.dry_run:
            print("dry run: %d scene(s), %d quality x %d format -> %d task(s), %d at a time"
                  % (len(scenes), len(qualities), len(formats), len(tasks), limit))
            print("cli: %s" % cli_desc)
            print("output: %s" % output_dir)
            if job:
                print("job: %s" % job)
            print("")
            for task in tasks:
                print(shlex.join(task["command"]))
            print("")
            print_table(
                [(shorten(t["id"], 46), t["quality"], t["format"], shorten(t["output"], 52))
                 for t in tasks],
                ["task", "quality", "format", "output"],
            )
            print("\nno files written (dry run)")
            return EXIT_OK

        output_dir.mkdir(parents=True, exist_ok=True)
        work_dir.mkdir(parents=True, exist_ok=True)

        print("rendering %d task(s) from %d scene(s) with %d worker(s)"
              % (len(tasks), len(scenes), limit))
        if job:
            print("job: %s" % job)
        print("cli: %s" % cli_desc)
        print("")

        started_at = now_iso()
        started = time.monotonic()
        results = []
        with ThreadPoolExecutor(max_workers=limit) as pool:
            futures = {
                pool.submit(run_one, task, base=base, env=env, repo_root=repo_root,
                            timeout=timeout, retry=retry, log_dir=log_dir): task
                for task in tasks
            }
            for future in as_completed(futures):
                task = futures[future]
                try:
                    result = future.result()
                except Exception as exc:  # defensive: never lose the whole run
                    result = {
                        "id": task["id"], "scene": task["scene"], "quality": task["quality"],
                        "format": task["format"], "output": task["output"],
                        "command": task["command"], "status": "failed", "exit_code": None,
                        "attempts": 0, "duration_seconds": 0.0, "output_exists": False,
                        "timed_out": False, "error": "driver error: %s" % exc,
                        "log": None, "stdout_tail": "", "stderr_tail": "",
                    }
                results.append(result)
                mark = "ok" if result["status"] == "ok" else "FAIL"
                print("  [%s] %-34s %6.2fs" % (mark, shorten(result["id"], 34),
                                               result["duration_seconds"]))

        elapsed = round(time.monotonic() - started, 3)
        results.sort(key=lambda r: r["id"])
        failed = [r for r in results if r["status"] != "ok"]

        manifest = {
            "schema": "animforge.swarm.manifest/1",
            "project": config.get("project", "animforge"),
            "job": job,
            "started_at": started_at,
            "finished_at": now_iso(),
            "duration_seconds": elapsed,
            "concurrency": limit,
            "qualities": qualities,
            "formats": formats,
            "cli": cli_desc,
            "output_dir": str(output_dir),
            "totals": {
                "tasks": len(results),
                "ok": len(results) - len(failed),
                "failed": len(failed),
            },
            "tasks": results,
        }
        write_manifest(manifest_path, manifest)

        print("")
        print_table(
            [(shorten(r["id"], 34), r["status"], "%.2fs" % r["duration_seconds"],
              "yes" if r["output_exists"] else "no",
              shorten(r["error"] or r["output"], 44))
             for r in results],
            ["task", "status", "time", "file", "detail"],
        )
        print("\n%d task(s): %d ok, %d failed in %.2fs"
              % (len(results), len(results) - len(failed), len(failed), elapsed))
        print("manifest: %s" % manifest_path)

        if failed:
            print("\nfailed tasks:", file=sys.stderr)
            for row in failed:
                print("  %s: %s" % (row["id"], row["error"]), file=sys.stderr)
                if row.get("log"):
                    print("    log: %s" % row["log"], file=sys.stderr)
            return EXIT_TASK_FAILED
        return EXIT_OK

    except UsageError as exc:
        print("error: %s" % exc, file=sys.stderr)
        return EXIT_USAGE
    except KeyboardInterrupt:
        print("interrupted", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
