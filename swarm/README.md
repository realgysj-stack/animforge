# AnimForge render swarm

A self-contained setup that turns a render request into parallel agent work. You type a job, the swarm decomposes it into roles, renders every quality and format combination, reviews the results and publishes the survivors.

Everything here is standard library Python and bash. No jq, no node, no third-party packages.

```
swarm/
  swarm.config.json   roles, stages, contracts, limits, language routing
  setup_swarm.sh      installer for the /swarm command and the work directories
  run_swarm.py        the actual local render driver
  README.md           this file
```

## How it works

The swarm has two layers that share one config.

The agent layer is a `/swarm` command installed into your agent CLI. When you run `/swarm render the intro at high quality in mp4 and webm`, the agent reads `swarm/swarm.config.json`, restates the stage plan, then walks the stages in dependency order. Roles inside a stage that are independent run at the same time, bounded by `concurrency.max_parallel_agents`. Each role loads the skill directory named in its `skill` field, reads its declared inputs from disk and writes only its declared outputs. Nothing is passed between agents through memory, only through files, the REST server or the MCP server.

The execution layer is `swarm/run_swarm.py`. It takes a scene set, a quality list and a format list, expands the full grid, and renders every combination through the `animforge` CLI using a thread pool of subprocesses. It honours `concurrency`, `retry`, the output layout and the per-task timeout, then writes `swarm/manifest.json` and prints a summary table. Agents call it instead of hand-rolling render loops, so the same limits apply whether a human or an agent starts the job.

Stage order comes from `stages[]`:

1. `author` - `scene_author` turns the job into valid scene JSON.
2. `render` - `render_runner` fans out every scene across the quality and format grid. This is the parallel stage.
3. `qa` - `qa_reviewer` inspects each artifact and rejects broken or missing renders.
4. `assemble` - `assembly` publishes approved artifacts to the output directory with a manifest of shipped files.

## Roles

| Role | Count | Model hint | Input | Output |
| --- | --- | --- | --- | --- |
| `scene_author` | 1 | reasoning-high | job description, optional reference scenes | `scenes/*.json` valid against the scene schema |
| `render_runner` | 2 | fast-tool-use | scene JSON, quality list, format list | rendered files plus per-task manifest rows |
| `qa_reviewer` | 1 | reasoning-high | rendered artifacts, `swarm/manifest.json` | `swarm/work/qa-report.md` with per-artifact verdicts |
| `assembly` | 1 | reasoning-high | artifacts that passed QA | final files under the output directory, `swarm/work/assembly.md` |

Counts are an upper bound, not a target. A role runs more than one copy only when the work actually splits, for example one render worker per group of scenes. Every role declares its input and output contract in the config; those contracts are what the agent is told to respect.

Skill directories are resolved relative to `swarm/`, so `../skills/scene-authoring` points at `skills/scene-authoring` in the repository root. If a skill directory is absent the installer says so and the agent continues from the role contract alone. The renderer works either way.

## Language routing

`language_routing` in the config records the polyglot rule: each agent writes its own helper code in the language it is strongest in, and no agent parses another agent's source. The illustrative defaults are Python for scene authoring, Rust for render fan-out, TypeScript for artifact review and Go for assembly. They are defaults, not requirements; change them and nothing else in the pipeline needs to move, because agents never share source.

Interoperation happens only over documented contracts:

- scene JSON on disk,
- the REST server from `animforge serve`, used by agents that keep a long-lived client,
- the MCP stdio server from `animforge mcp`, used for scene validation and capability discovery.

A language choice never changes an artifact format. A render produced by the Rust driver is the same mp4 a Python agent would produce, because both go through the same CLI.

## Quickstart

```bash
bash swarm/setup_swarm.sh
```

The installer resolves the repository root from its own location, checks that `python3` exists and that the renderer is importable, creates the work and output directories declared in the config, and writes a `/swarm` command into every supported agent command directory that already exists. It prints exactly what it wrote, what was already current and what it skipped. Re-running is safe.

Then, in your agent CLI:

```
/swarm render the intro at high quality in mp4 and webm
```

Supported command locations, installed only when the parent directory exists:

- `~/.config/opencode/command/swarm.md` for OpenCode
- `~/.claude/commands/swarm.md` for Claude Code
- `~/.codex/prompts/swarm.md` for Codex
- `.opencode/command/swarm.md` and `.claude/commands/swarm.md` inside the repository, if you use project level commands

Useful installer flags:

```bash
bash swarm/setup_swarm.sh --dry-run     # show every action, change nothing
bash swarm/setup_swarm.sh --uninstall   # remove only the files this installer wrote
```

`--uninstall` only deletes files carrying the generated marker, so a hand-written `swarm.md` is left alone.

## Rendering without an agent

The driver is usable on its own:

```bash
python3 swarm/run_swarm.py --scenes examples/scenes --quality preview
python3 swarm/run_swarm.py "intro at high quality" --scenes examples/scenes --quality high --format mp4,webm --jobs 4
python3 swarm/run_swarm.py --scenes examples/scenes --quality draft --format png,mp4 --dry-run
```

Flags:

| Flag | Meaning |
| --- | --- |
| `--scenes PATH [...]` | scene JSON files or directories, searched for `*.json` when a directory is given |
| `--quality NAME` | quality preset, repeatable or comma separated, defaults from the config |
| `--format EXT` | export format, repeatable or comma separated, defaults from the config |
| `--jobs N` | maximum parallel renders, overrides `concurrency.max_parallel_renders` |
| `--dry-run` | print the planned commands and the task table, render nothing |
| `--config PATH` | use a different config file |

Defaults come from `render.default_qualities` and `render.default_formats`, which ship as `preview` and `mp4`.

Output paths follow `render.output_layout`, `{quality}/{format}/{scene_stem}.{format}`, so a high quality mp4 of `intro.json` lands at `swarm/output/high/mp4/intro.mp4`. Multi-frame formats listed in `render.sequence_formats` render as frame directories using `render.sequence_output_layout` instead, which is why a png render lands at `swarm/output/preview/png/intro_frames/`. That mirrors what the CLI does with png output.

Every run writes `swarm/manifest.json` with the job, timings, concurrency, per-task status, exit code, attempt count, duration, output path, command and error text. Failed tasks also keep a full log under the configured log directory, defaulting to `swarm/work/logs/`.

Exit codes:

- `0` every task succeeded, or a dry run finished
- `1` at least one render task failed
- `2` usage error, bad config, no scenes found, or the `animforge` CLI is missing

The driver never invokes a shell. Commands are built as argument lists from `render.command`, so scene names and paths cannot inject shell syntax.

## Configuration

`swarm.config.json` is the single source of truth. The fields that matter most:

- `paths` - work directory, output directory, manifest and log locations, relative to the repository root
- `render` - CLI name, module fallback, command template, default and known qualities and formats, output layouts
- `concurrency` - agent cap, render cap, per-GPU cap, subprocess timeout
- `retry` - attempt count, backoff, multiplier, backoff ceiling, which exit codes are worth retrying
- `roles` - id, description, count, model hint, skill directory, input and output contracts
- `stages` - stage order, roles per stage, dependency edges, whether a stage is parallel
- `language_routing` - the polyglot rule, per-role language and transport, REST and MCP details

The command template is a JSON list of tokens. `{cli}` expands to the resolved CLI invocation, which is either `animforge` from `PATH` or `python3 -m animforge`. The other placeholders are `{scene}`, `{scene_stem}`, `{quality}`, `{format}` and `{output}`. If you change your CLI surface, edit that list rather than the driver.

## Troubleshooting

`error: the animforge CLI is not available` - the driver looked for `animforge` on `PATH`, then tried `python3 -m animforge`, then retried the import with the repository `src` directory on `PYTHONPATH`. It exits 2. Install the package in editable mode:

```bash
pip install -e .
```

`error: could not read artifact paths` - `swarm.config.json` is missing or malformed. Check it parses:

```bash
python3 -c 'import json; json.load(open("swarm/swarm.config.json"))'
```

`/swarm` does nothing after installing - the command file only appears in agent CLIs whose command directory existed at install time. Create the directory, for example `~/.claude/commands`, then re-run `bash swarm/setup_swarm.sh`. The installer lists each directory it skipped and why.

Renders fail with exit code 1 immediately - that is usually a scene validation error, not a swarm problem. Reproduce it directly:

```bash
animforge validate path/to/scene.json
animforge render path/to/scene.json --quality preview --format mp4 --out /tmp/check.mp4
```

Renders are slow or the machine is thrashing - lower `--jobs` or `concurrency.max_parallel_renders`. The default is 4. On a single GPU keep `max_renders_per_gpu` at 1 and let the renderer's own `--jobs` handle frame parallelism.

Tasks fail with `timed out after 1800s` - raise `concurrency.subprocess_timeout_seconds` for very heavy scenes, or drop to the `draft` preset while iterating.

Every task failed with `exit code 1` and the manifest shows `attempts: 3` - the retry policy retried each one. Read the log path from the manifest entry; `swarm/work/logs/` keeps the full command, stdout and stderr for failed tasks.

Some artifacts show `file: no` in the summary - the command exited 0 but nothing appeared at the expected path. Check `render.output_layout` and `render.sequence_formats` against what your renderer actually writes, especially for image sequences.

Command files were installed but the agent ignores the config - the generated command tells the agent to read `swarm/swarm.config.json` first and to treat it as the only source of truth. If your agent CLI injects the job differently, the file uses `$ARGUMENTS`; adjust that single line in the generated file if your CLI expects another placeholder.
