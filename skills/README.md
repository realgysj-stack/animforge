# AnimForge skill pack

Four skills for agents working with AnimForge, a headless animation renderer with a CLI, a REST server, an MCP stdio server and a plugin system. The pack covers the three jobs that come up in practice: turning a scene into a file, writing a scene in the first place, and splitting either job across several agents without losing track of the outputs.

These are documentation only. They contain no code, and they assume the package is installed with `pip install -e .` from the repo root, which puts the `animforge` console script on `PATH`. Run `animforge schema` for the authoritative scene schema and `animforge tools` for the tools a given install exposes.

## Install a skill

A skill is a directory containing a `SKILL.md` file with YAML frontmatter. Install one by copying its directory into the agent's skills folder:

```
cp -r skills/animforge-render ~/.claude/skills/
```

Use whatever path the target agent reads skills from; the copy is a plain directory, so the destination is the only thing that changes. Keep the directory name, keep `SKILL.md` at its root, and keep the `name` and `description` frontmatter intact, because discovery depends on them. Installing all four is the usual choice: the descriptions are written to route to each other, so an agent loads only the ones its task touches.

## The skills

| Skill | Use when | Covers |
| --- | --- | --- |
| `animforge-render` | a valid scene exists and needs to become video or frames | validation first, capability checks, quality presets, backend choice, format and encoder choice, reporting results |
| `animforge-scene-authoring` | a scene must be written or repaired | coordinate space, centring, paint order, keyframe timing, easing selection, three complete worked scenes |
| `animforge-ai-routing` | an agent must write code that calls AnimForge, or several agents each write code | routing a model to its best-fit language, generating client snippets, the REST and MCP boundary, contract-based review |
| `swarm-orchestration` | a batch of scenes or a multi-format render is too big for one agent | decomposing into author, render and QA units, the shared file contract, merging, failure handling |

## Reading order

For a single scene delivered as one file, read `animforge-scene-authoring` then `animforge-render`. For a batch, read `swarm-orchestration` after both, since it depends on their contracts. `animforge-ai-routing` stands alone and only matters when code is the deliverable rather than a rendered file.

## Conventions used throughout

1. Commands are written for the `animforge` console script on `PATH`, with paths relative to the repo root.
2. Scene ids are lowercase and hyphenated, and output names derive from them.
3. Every skill ends its steps on a checkable condition, usually a command that exits 0 or a file that exists.
4. Facts about presets, encoders and backends are reported by the tool rather than assumed, because they depend on the host.
