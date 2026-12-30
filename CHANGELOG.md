# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Bitmap image layers in the web studio. A `shape.image` node draws a PNG, JPEG or WebP
  (pasted as a `data:` URL) into a `w` x `h` box centred on the layer origin, so painted
  or generated artwork can be composited under the animated primitives. `x`, `y`, `scale`,
  `rotation`, `opacity` and the box size are animatable, which makes pans, zooms and
  fades across a still image possible without any new node type. Decoding is cached per
  source string and `preloadScene` lets an exporter wait for pixels instead of blanking
  the first frames; a missing source draws nothing rather than failing. The agent API
  reports `image` as a real layer type with `src`/`w`/`h` required, and the Python
  compiler rejects image layers with an explanation instead of silently dropping them.
- 3D mesh layers in the web studio. A `mesh3d` layer draws real geometry through the
  existing canvas renderer: the mesh is rotated, perspective-projected, backface-culled,
  depth-sorted and flat-shaded with a key light, fill light, specular highlight and a
  fresnel rim, plus a soft contact shadow under each solid. Primitives are generated at
  render time and cached per type: cube, sphere, torus, cylinder, pyramid, cone, torus
  knot and a flat card. `rotX`, `rotY`, `rotZ` and `size` are animatable, so a mesh can
  tumble, spin or grow on a keyframe track like any other layer. The block palette gains
  a `shape.mesh3d` node, the agent API accepts and validates `mesh3d` layers, and the
  `unsupported` refusal for 3D primitives is replaced by the real capability. The Python
  SDF renderer still draws the 2D primitives only, so 3D layers render in the browser
  studio and its local WebM/PNG exports.
- Standalone browser rendering. The studio now falls back to an in-browser engine when
  the API is unreachable, so a static deployment such as GitHub Pages renders instead of
  failing with 404s. The fallback engages only on network failures and 404/501-style
  answers, so a real API error still surfaces. WebM, single PNG and zipped PNG sequences
  are produced locally; formats that need ffmpeg return an explicit
  `format_requires_server` error.
- `web/js/core/local/engine.js` and `catalog.js`: canvas/MediaRecorder renderer, frame
  capture, local estimates and a mirror of the server's presets, encoders and delivery
  targets for the offline studio.
- Live preview panel in the Render stage, with play/pause, frame stepping, looping,
  speed control, scrubbing and frame capture, drawn by the same renderer the Compose
  preview uses.
- Review panel: pin a note to a moment or drag a region on the preview, tag it by
  severity, and export a structured agent brief (`animforge.review.brief`, normalised
  regions, seconds and timecodes) for clipboard or JSON download.
- Agent control centre: 19 scene operations (inspect, validate, create, modify, move,
  keyframe, reorder, import/export and more) with honest refusals for unsupported
  requests such as camera or text layers.
- Project templates: ten working block-graph templates (logo reveal, lower third, bar
  race, explainer, title sequence and others) with a picker in the Compose toolbar.
- Responsive layout rules for phone, tablet and wide displays, and an `#stage-agent`
  view.
- Documentation: `docs/OFFLINE_MODE.md`, `LIVE_PREVIEW.md`, `REVIEW_WORKFLOW.md` and
  `AGENT_CONTROL_CENTRE.md`, each checked against the source it describes.
- Tests: `tests/test_web_studio.py` and four Node suites covering template compilation,
  agent operations, review notes and API mode.

### Changed

- Render stage reports where work happens. In browser mode the notices, estimates and
  format list describe local rendering, progress stays indeterminate unless real frame
  counts arrive, and server-only formats are disabled and labelled instead of being
  offered and failing at render time.
- `core/api.js` exposes `apiMode()` and `onModeChange()` so panels can tell a probing
  API from a server or a local engine.

### Fixed

- Compose graph port labels no longer overflow their node.
- Contract file map and stylesheet assertions now include the new studio stylesheets.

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
