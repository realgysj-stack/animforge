# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-30

### Added

- Three-stage web studio, served by the REST server at `/`. Compose builds an animation
  as a block graph, Code turns it into a runnable client in 24 languages, and Render
  exports it with cost estimates, delivery targets and a job queue.
- Compose stage: node-graph editor with palette, inspector, canvas preview, timeline,
  keyframe editor, undo/redo history and scene import/export, built on the seven-node
  block catalog (`scene.output`, `shape.rect`, `shape.ellipse`, `shape.polygon`,
  `shape.line`, `anim.track`, `anim.keyframe`).
- Code stage: 24 language modules, each generating a complete REST client and a short
  snippet, with a syntax-highlighted editor, JSON scene editor and scene validation.
- Render stage: render settings, cost estimation panel, export optimiser for delivery
  targets, format availability table, job queue with progress, and a downloadable report.
- Backend modules `blocks.py`, `compiler.py`, `optimize.py`, `delivery.py` and
  `webapp.py`: node catalog, graph-to-scene compiler, pure estimate and optimise
  functions, six delivery targets, and path-traversal-safe static file serving.
- HTTP routes: `GET /` and `GET /app/*` for the studio's static assets, `GET /blocks`,
  `GET /delivery`, `POST /compile`, `POST /estimate`, `POST /optimize_export`.
- Registry tools `compile_scene_graph`, `estimate_render`, `optimize_export` and
  `list_delivery_targets`, available through the CLI, REST and MCP surfaces.
- `animforge web` command that starts the server, prints the studio and API URLs, and
  opens the browser, with `--host`, `--port` and `--no-browser`.
- Block-graph examples in `examples/graphs/` for bars, a spinner, a title card and a
  logo reveal.
- Open-source project files: MIT `LICENSE`, `CODE_OF_CONDUCT.md`, `SECURITY.md`,
  `GOVERNANCE.md`, `ROADMAP.md`, issue and pull-request templates, a CI workflow,
  Dependabot configuration and `.gitignore`.

### Changed

- The REST server now serves the studio alongside its JSON API. Existing routes are
  unchanged, CORS stays `*`, and errors keep the `{"error": "..."}` shape.
- `pyproject.toml` metadata expanded with a fuller description, keywords, Python 3.9 to
  3.13 classifiers, project URLs and `data/*.json` package data.
- `MANIFEST.in` ships the web studio, docs, examples, skills, plugins and tests in the
  source distribution, and prunes build output and caches.
- README restructured around the studio, project layout and contributing.
- Version raised to 0.3.0 in `pyproject.toml` and `animforge.__version__`.

### Fixed

- Duplicate tracks for the same animated property on one layer are rejected at compile
  time with an error naming the node, instead of one track silently overriding another.
- Out-of-order keyframes are sorted by time when a graph is compiled, so the rendered
  motion matches the authored timeline regardless of authoring order.
- Static asset requests can no longer escape the `web/` directory: encoded separators,
  absolute paths and `..` segments are refused, and only extension-less paths fall back
  to `index.html`.

### Documentation

- New studio and API guides: `docs/WEB_UI.md`, `docs/STAGES.md`, `docs/BLOCK_GRAPH.md`,
  `docs/LANGUAGES.md`, `docs/OPTIMIZATION.md`, `docs/HTTP_API.md` and
  `docs/AGENT_GUIDE.md`, alongside the normative `docs/WEB_CONTRACT.md` and the engine
  seams in `docs/ARCHITECTURE.md`.
- `examples/README.md` explains the difference between renderable scenes and block
  graphs, and how a graph compiles to a scene.
- README now links the guides, examples, skill pack and swarm runner, and documents the
  project layout.
