---
name: swarm-orchestration
description: Runs the /swarm workflow that splits an AnimForge render job across parallel scene authors, render runners and QA reviewers with a shared file contract; use when a batch of scenes or a multi-format render is too large or too slow for one agent.
---

# Orchestrating a render swarm

The swarm folder holds the job definition and the two entry points. `swarm/swarm.config.json` is the job definition that the scripts read, `bash swarm/setup_swarm.sh` creates the `/swarm` command definitions for agent CLIs, and `python3 swarm/run_swarm.py` renders a batch in parallel. Read the config and the swarm README before editing either script; they are the source of truth for what a given swarm job renders.

## Roles

| Role | Receives | Produces | Done when |
| --- | --- | --- | --- |
| Scene author | one scene brief, the schema from `animforge schema`, one output path `scenes/<id>.json` | that single scene file | `animforge validate scenes/<id>.json` exits 0 |
| Render runner | validated scene paths plus a quality, format and backend for each | `out/<id>.<format>` and the `--json` result | every assigned output exists, or the failure is reported with its error |
| QA reviewer | finished outputs, the acceptance criteria, the scene files that produced them | a pass or fail per item, with a reason | every item carries a verdict and no item is unmentioned |

Three roles are enough. Resist adding a fourth coordinator layer inside the swarm: the orchestrator already merges, and an agent whose only job is to talk to other agents adds a hop where work can stall.

## Decompose the job

1. Split authoring by scene id. One scene, one author, one file. Two agents on one scene guarantees a lost update.
2. Split rendering by scene id and target format together, so a unit is "this scene, this preset, this format, this output path". A unit that renders one scene to three formats is three units and can run three ways in parallel.
3. Size units to finish in one agent turn where possible. A `ultra` render of a 30 second scene is one unit, not a detail to bury inside a batch of twenty.
4. Hold one unit per agent at dispatch. Parallelism comes from agent count, not from queueing several units behind one agent that will summarise at the end.

## What each role is told

Every brief carries the same five items, and nothing else is assumed known:

1. The absolute working directory and the exact path it owns. One path, one owner.
2. The contract: scene JSON in, render output out, no other artefact type.
3. The acceptance test it must satisfy before reporting, which is `animforge validate` for authors and output existence plus frame count for runners.
4. The command it is expected to run, written out, including flags.
5. What to report back: the path, the result, and any fallback or substitution.

A brief that says "make it look good" produces prose. A brief that says "write `scenes/hero.json`, validate it, report the validate exit code" produces a file.

## The shared contract

Fix a layout before dispatch and write it into every brief:

| Path | Written by | Content |
| --- | --- | --- |
| `scenes/<id>.json` | scene author | the scene, schema-valid |
| `out/<id>.<format>` | render runner | the rendered output |
| `reports/<id>.json` | render runner | the `--json` render result, unedited |
| `reports/<id>.qa.md` | QA reviewer | verdict and reasons |

Ids are lowercase, hyphenated and stable. Output names derive from the scene id, so merging is mechanical: strip the directories, group by id, check the three files agree. Any agent that invents a different path has broken the contract even if its render is fine, because the merge cannot find it.

## Run it

1. Confirm the host first: `animforge backends` and `animforge encoders`, so the config's requested backend and formats are actually possible. Discovering a missing encoder after twenty agents have run is the expensive version of this check.
2. Validate every scene already in the job before dispatching render units. A schema error found at merge time costs a full re-render.
3. Set up the command definitions once with `bash swarm/setup_swarm.sh`, then dispatch the roles.
4. Run the parallel batch with `python3 swarm/run_swarm.py`.

## Merge results

1. Enumerate the ids in the job definition, not the files on disk. The config is the checklist; the filesystem only says what happened.
2. For each id, confirm the scene validates and the expected outputs exist and are non-empty. Re-run `animforge validate` during the merge rather than trusting an earlier claim.
3. Build one manifest: id, scene path, output path, format, preset, backend, frame count, QA verdict. This table is the deliverable that lets a human spot a hole in one pass.
4. Report substitutions, such as a gpu request that rendered on cpu or a format swapped for an available encoder, as a separate list. Silently corrected output is worse than a visible compromise.
5. Done when every id in the config appears in the manifest with a verdict, and every deviation is either absent or listed.

## Failure handling

| Symptom | Likely cause | Action |
| --- | --- | --- |
| `animforge validate` non-zero | malformed scene | Return the unit to its author with the exact error and the layer name; re-validate on return |
| Render exits non-zero naming the backend | no CUDA array library, or a forced gpu | Re-dispatch with `--backend cpu` and record the substitution |
| Render exits non-zero naming the encoder | ffmpeg or encoder unavailable | Re-dispatch with a format `animforge encoders` reports available |
| Output path missing after a reported success | agent wrote elsewhere or the turn was cut short | Re-dispatch that one unit with the path restated; check the filesystem before assuming a render bug |
| QA fail on a specific frame or time | timing, clipping or off-canvas geometry | Return to the author with the time and reason, not a vague note |
| Agent returns prose instead of a file | brief lacked an acceptance test | Re-dispatch with the path and the validate command spelled out |

Never repair a failed scene by hand in the merge step. The author owns the file, and a silent edit leaves the next render of that id broken in a way nobody can trace. Re-dispatch, or drop the unit and report it as dropped.
