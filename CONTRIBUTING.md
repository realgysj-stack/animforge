# Contributing to AnimForge

AnimForge is a small kernel (scene JSON in, frames out) with four adapters over
it: CLI, REST, MCP and the web studio. Contributions are welcome in all five
areas, and the bar is the same everywhere: it has to work, and it has to stay
understandable by the next person.

## Code of conduct

This project follows the [Contributor Covenant, version 2.1](https://www.contributor-covenant.org/version/2/1/code_of_conduct/).
Be straightforward and be kind. Report unacceptable behaviour privately to a
maintainer rather than in a public issue; do not open an issue about a person.

## Ways to contribute

- **Bug reports.** Include the scene JSON (or a minimal version of it), the exact
  command or HTTP request, the AnimForge version from `animforge --version`, and
  the output of `animforge backends` and `animforge encoders` when the problem
  smells like a GPU or ffmpeg issue. "It does not render" is not reproducible;
  "this scene renders 74 frames instead of 90 at `--fps 30`" is.
- **Docs.** Fixes to [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
  and workable examples under [examples/](examples) are genuinely useful. Keep
  claims true to the code; do not document features that are planned but absent.
- **New node types.** Extends the block graph in the compose stage. See
  [Adding a node type](#adding-a-node-type).
- **New language clients.** The code stage generates runnable REST clients per
  language. See [Adding a language](#adding-a-language).
- **New encoders.** New output formats or better presets. See
  [Adding an encoder](#adding-an-encoder).
- **Performance.** Frame cost is roughly `pixels * layers * motion_blur_samples`
  (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)). Renderer and pipeline work
  must come with before/after numbers on a named scene and a fixed preset, not
  an opinion. Correctness is not negotiable against speed: an optimisation that
  changes output pixels needs to say so.

## Development setup

Python 3.9 or newer. The only runtime dependencies are `numpy` and `pillow`.

```bash
git clone https://github.com/realgysj-stack/animforge.git
cd animforge
pip install -e .
animforge --version
```

- **ffmpeg** is optional. It unlocks `mp4`, `webm` and ProRes; `gif`, `apng` and
  `png` work without it. `animforge encoders` tells you what is actually
  available on your machine.
- **Node** is optional and only used for one check: the JavaScript syntax pass
  inside the web integrity checker (`node --input-type=module --check`). Nothing
  in the project is built with Node, and there is no `package.json`.
- A CUDA GPU is optional. Install the matching `cupy-cudaXXx` wheel if you want
  to test the GPU path; `animforge backends` reports honestly whether it is
  usable.

No other setup is required to work on the CLI, the renderer, the servers or the
web studio.

## Running the tests and checks

Run the full suite before opening a pull request:

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

It ends with `OK` and exit code 0 on a clean tree. The `PYTHONPATH=src` prefix is
what makes the suite test the working copy rather than an installed copy; without
it you can pass against stale code.

The web studio is static ES modules with no build step, so it is checked
statically instead of compiled:

```bash
python3 scripts/check_web.py
```

It verifies that every relative import in `web/js/**/*.js` resolves to a file
that actually exports the imported names, that `web/index.html` has no duplicate
ids and no links to missing files, and (when `node` is on `PATH`) that every
module parses. A clean run prints `no problems found` and exits 0; problems are
printed as `path:line: message` and the exit code is 1. Useful flags:
`--quiet`, `--json`, `--no-node`.

Two practical notes on the checker: it is regex based by design (no
dependencies), so it understands the module syntax the studio is allowed to use,
not arbitrary JavaScript; and it blanks comments but not string literals, so a
generated-code string containing something that looks like an `import` statement
will be flagged. Write such fixtures so they do not trip it, or pass the code
through a variable.

Run individual test modules while you work, for example
`PYTHONPATH=src python3 -m unittest tests.test_compiler -v`.

## Project layout

```
src/animforge/     the engine package
  scene.py         scene JSON parsing, validation, track sampling
  renderer.py      signed-distance coverage, blending, motion blur
  sdf.py           shape distance functions
  backends.py      numpy / CuPy / torch shim selection
  exporters.py     png, mp4, webm, prores, gif, apng encoders
  pipeline.py      quality presets, fps override, parallel frames
  cli.py           argparse front door
  server.py        REST server
  mcp_server.py    MCP (JSON-RPC over stdio)
  tools.py         the shared tool registry all four surfaces call
  plugins.py       plugin discovery and the register(api) surface
  blocks.py        node catalog for the block graph
  compiler.py      block graph -> scene JSON
  delivery.py      delivery targets
  optimize.py      cost estimates and export optimisation
  webapp.py        static serving for the studio
web/               web studio: plain ES modules and CSS, no build step
docs/              normative specs (read these before changing behaviour)
tests/             unittest suite
examples/          scenes and block graphs used by docs and tests
plugins/           bundled plugins, including polyglot language routing
scripts/           developer utilities (check_web.py)
skills/            installable agent skill pack
swarm/             parallel render and agent orchestration helpers
```

## Coding standards

- **Python:** PEP 8, 4-space indent, `from __future__ import annotations` at the
  top, type hints on public functions. Line length is not policed, but keep it
  readable.
- **JavaScript:** 2-space indent, semicolons, single quotes, ES modules only.
  Imports are relative, end in `.js`, and import only names the target actually
  exports — the checker enforces this. No `console.log` in shipped code.
- **No build step.** The studio is served as written. No bundler, transpiler,
  minifier or `package.json`.
- **No new runtime dependencies without discussion.** Open an issue first if you
  think one is needed, and say what it buys. The project's value rests partly on
  installing in seconds and running anywhere; `numpy` and `pillow` are already a
  deliberate cost. Test-only additions are a smaller ask but still worth
  mentioning in the PR.
- **No silent fallbacks.** Backends and encoders are probed, never assumed. If
  something cannot work, raise with the reason instead of degrading quietly.
- **Determinism.** Renders should be reproducible. Do not introduce unseeded
  randomness into the frame path.
- **Comments explain why, not what.** No commented-out code, no leftover `TODO`.

## The contract comes first

[docs/WEB_CONTRACT.md](docs/WEB_CONTRACT.md) is normative for the web studio and
the backend surface it talks to. If it disagrees with a comment anywhere else,
the contract wins. Before you change behaviour in `web/`, or in the Python
modules the studio depends on (`blocks.py`, `compiler.py`, `delivery.py`,
`optimize.py`, `webapp.py`, and the routes in `server.py`), update the contract
in the same pull request. A change that makes the code and the contract disagree
is not finished, even if the tests pass.

The contract also fixes the things reviewers will check hardest: no build step,
no globals, no network access beyond the same-origin API, DOM safety (`textContent`,
not `innerHTML` for untrusted text), accessible controls, and tokens rather than
hardcoded colours. Read [section 1 of the contract](docs/WEB_CONTRACT.md#1-hard-rules)
before writing any studio code.

## Adding a node type

A node type is a block the composer offers and the compiler understands, so it
lands in several places at once. The outline:

1. Specify it in [docs/WEB_CONTRACT.md](docs/WEB_CONTRACT.md#73-node-catalog-get-blocks)
   — type name, label, category, params with types and defaults, ports. The
   compile rule goes in
   [§7.4](docs/WEB_CONTRACT.md#74-compile-semantics).
2. Add the catalog entry in `src/animforge/blocks.py` (`NODE_CATALOG`). This is
   the source of truth served by `GET /blocks`.
3. Implement the compile rule in `src/animforge/compiler.py` and keep it free of
   I/O. If the node needs new scene geometry, the work continues in
   `src/animforge/scene.py`, `src/animforge/sdf.py` and
   `src/animforge/renderer.py` — that is a much larger change, so discuss it in
   an issue first.
4. Mirror the definition in `web/js/compose/node-types.js`, and make sure the
   inspector and palette pick it up from there rather than growing special cases.
5. Tests: `tests/test_blocks.py` asserts the catalog against the contract and
   against `scene.ANIMATABLE` and `easing.EASINGS`; `tests/test_compiler.py`
   covers happy path, boundaries and error paths for the compile rule. Add both.

If the node only exists on one side, the studio will offer graphs the compiler
rejects — that is the failure mode to avoid.

## Adding a language

Language clients live in the code stage. The outline:

1. Add `web/js/code/langs/<id>.js` default-exporting
   `{id, label, ext, family, client(opts), snippet(opts)}` as specified in
   [docs/WEB_CONTRACT.md](docs/WEB_CONTRACT.md#83-language-modules). `client()`
   must return a complete, runnable file: imports, a health check, a
   `POST /render` call with the scene path, and error handling. No placeholders
   such as `YOUR_CODE_HERE`.
2. Register it in `web/js/code/registry.js`. The list is ordered alphabetically
   by lower-case label and the UI renders it as written, so insert it in place
   rather than appending.
3. Add syntax rules to `LANGS` in `web/js/code/highlight.js` so the editor
   highlights instead of showing plain text.
4. Update the routing table in `plugins/polyglot/languages.json` if the language
   should be a target for a model family.
5. Update the contract's language list in the same PR, and run both
   `node --input-type=module --check < web/js/code/langs/<id>.js` and
   `python3 scripts/check_web.py`.

## Adding an encoder

Encoders subclass `Encoder` in `src/animforge/exporters.py` and are registered in
the `ENCODERS` mapping below the class definitions. Every encoder must report its
own availability honestly — probe for ffmpeg and the specific codec rather than
assuming, the way `ffmpeg_has_encoder` is used by the existing ones. Odd frame
dimensions are padded before encoding where the codec requires even sizes.

Add tests for the availability probe and for the pure parts (frame sizes, output
paths); an ffmpeg round trip can be skipped when ffmpeg is absent, as the
existing tests do. Update the export table in [README.md](README.md) and the
format list in the contract if the studio exposes the new format.

## Commits and pull requests

- **Small, focused PRs.** One logical change per pull request. A bug fix plus a
  refactor plus a new feature is three pull requests, and the first two will be
  reviewed much faster.
- **Tests come with behaviour changes.** New behaviour needs a test that fails
  without your change. Bug fixes need a test that reproduces the bug.
- **Descriptive messages.** Say what changed and why, in the imperative. Link the
  issue. A subject line that could describe any commit in the repo is not enough.
- **Say what you verified.** State the commands you ran and their result. Do not
  claim a check passed if you did not run it.
- **Keep the tree green.** Both commands in
  [Running the tests and checks](#running-the-tests-and-checks) must pass before
  you ask for review. If a check fails for reasons outside your change, say so
  explicitly.
- **Respect file ownership.** If you are working alongside others in a repo
  configured with per-file ownership, edit only your files and do not run `git`
  commands that rewrite history.

## Review

A maintainer reviews for correctness first, then for whether the change fits the
existing seams: does it go through the tool registry, the plugin surface, or the
compiler as the rest of the code does, or does it bolt on a parallel path?
Expect comments about tests and contract updates. Small PRs usually get one
review round; large ones get split. Nothing is merged with failing checks, and
"works on my machine" without a command and output is treated as unverified.

Be responsive but do not feel obliged to accept every suggestion — say why if you
disagree, and let the maintainer decide.

## Releases and versioning

- The project uses **semantic versioning**; the version lives in
  `pyproject.toml` and is printed by `animforge --version`. Bumping it is a
  maintainer action, not part of a feature PR — do not bump it yourself.
- The project is pre-1.0, so a minor release may contain breaking changes. They
  still have to be called out, and a breaking change to the scene format or the
  REST/MCP surface needs an obvious note in the PR description.
- There is no `CHANGELOG.md` in the tree yet; release notes are published on the
  GitHub releases page, which `pyproject.toml` links as the changelog. In the
  meantime, list user-visible changes (new flags, formats, node types, tools,
  behaviour changes) under a short "User-visible changes" heading in your PR so
  they can be carried into the release notes. If a `CHANGELOG.md` is added later,
  add your entry there instead.
- Compatibility promise: scene JSON that validates today should keep rendering
  the same pixels. If a release changes rendered output, say so and why.
