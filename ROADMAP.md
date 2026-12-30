# Roadmap

This is what the maintainers currently intend to work on, in rough order. It is a
statement of intent, not a commitment. Nothing here is promised, nothing here has
a date, and anything here may change or disappear without notice. If a feature
matters to you, open an issue and make the case; that is what moves things between
horizons.

Two labels are used throughout:

- **Planned** — the maintainers intend to do this, and roughly how, though the
  design is not settled and the work is not scheduled.
- **Speculative** — this is an idea worth exploring, not a decision. It may never
  happen, and if it does it will look different from what is written here.

Current release line is 0.3.0 and the project is pre-1.0, so interfaces can still
change. What will not change quietly is the project's character: deterministic
signed-distance rendering, honest capability reporting, and a studio with no build
step and no dependencies. See `README.md`, `docs/ARCHITECTURE.md` and
`docs/WEB_CONTRACT.md` for what that means in practice.

## Now

Work that is in progress or next in line. All of it sharpens what already exists
rather than adding new surface area.

| Item | Status | Why |
|---|---|---|
| Studio polish | Planned | The web studio is the newest surface; rough edges in layout, empty and error states, and resize behaviour are the cheapest quality wins available. |
| Documentation | Planned | The scene format, compile semantics and plugin API are documented thinly relative to how much they constrain; better docs reduce support load and bad bug reports. |
| Test coverage | Planned | The suite is the only thing keeping four adapters over one registry honest; gaps in error paths and boundaries are where regressions hide. |
| Accessibility | Planned | The contract already requires real controls, keyboard reach, visible focus and 4.5:1 contrast; the work is auditing the studio against those rules and fixing what fails, not inventing new standards. |

## Next

Work that is understood well enough to start once the current pass settles. Some
of it touches the web contract, which means the doc change and the code change
ship together with the tests that pin them.

| Item | Status | Why |
|---|---|---|
| More node types | Planned | The block graph covers four shapes and animation nodes; authoring common motion-graphics patterns needs a few more primitives before the graph feels complete. |
| Gradients and text support behind honest capability flags | Speculative | Both are explicitly not implemented today and deliberately so, because each needs a rasteriser or font stack that could weaken render fidelity; they are only worth adding if they render correctly and report their limits honestly rather than approximating. |
| Plugin marketplace | Planned | Plugins already work from local directories and `ANIMFORGE_PLUGINS`; discovery and install is the missing step between "write a plugin" and "use someone else's", and it needs a trust model because plugins run code. |
| GPU browser preview exploration | Speculative | The studio previews on Canvas 2D; whether WebGL or WebGPU can match the renderer's output closely enough to be useful — rather than merely look plausible — is an open question worth investigating, not a plan. |
| Batch renders | Planned | `--jobs` parallelises frames and `swarm/` runs batches outside the API; a first-class batch over REST and MCP would make queueing several scenes for one delivery a supported operation instead of a script. |
| Project save/load | Planned | The studio can export and import a single scene today; saving a project means the graph, render settings and timeline state round-tripping together, so work survives a reload. |

## Later

Direction rather than schedule. Some of this would change the architecture, which
is why it sits here.

| Item | Status | Why |
|---|---|---|
| Collaboration | Speculative | Multi-user editing needs server state, presence and conflict handling, and the studio's no-build, same-origin-only rules make the client side non-trivial; worth doing only if there is real demand. |
| Timeline curves | Speculative | Easing is a fixed named set today; user-editable curves would change the scene format, the compile semantics and the contract at once — a big change for a modest gain over the current easings. |
| Video textures | Speculative | Explicitly out of scope now: media decoding plus a rasteriser is the largest possible departure from the project's current guarantees, and it would need to preserve reproducibility to be worth it. |
| Cloud render farm | Speculative | The renderer is already built for farm use — headless, deterministic, honest about GPU availability — but running one as a service means auth, storage, billing and abuse handling, none of which the project has today. |

## Constraints on all of it

Anything that lands here has to respect the rules the project already holds
itself to, or it is not done:

- Rendering stays deterministic and reproducible; a frame should not depend on
  sampling luck or hardware quirks.
- Capabilities are probed, never assumed, and a request that cannot be satisfied
  fails with a reason instead of falling back silently.
- The studio keeps its no-build, no-dependency, no-CDN shape, and stays accessible
  and resize-safe.
- Anything that changes the web contract changes `docs/WEB_CONTRACT.md` in the same
  pull request, with the tests that pin it.
- Docs are updated with the change, not after it.

How those decisions get made, and how a proposal moves from an idea to merged code,
is described in `GOVERNANCE.md`.
