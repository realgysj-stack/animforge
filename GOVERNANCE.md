# Governance

AnimForge is a small, young project. This document describes how decisions are
actually made today, not how a large foundation might make them. It is
deliberately short, and it will change as the project does.

If this document and day-to-day practice disagree, the practice is the truth and
this document has a bug. Open an issue or a pull request.

## Scope

This covers the repository as a whole: the Python renderer and its CLI, REST and
MCP surfaces, the plugin system, `skills/` and `swarm/`, and the web studio under
`web/`.

One document outranks this one inside its own area: `docs/WEB_CONTRACT.md` is the
authoritative interface spec for the web studio, and it states that it wins over
conflicting comments elsewhere. Governance governs how that contract is changed;
it does not override what the contract says.

## Model: maintainer-led, lazy consensus

The project is maintainer-led. There is no committee, no election and no voting
body. Maintainers are the people who have consistently done the work of reviewing
and merging contributions, and they are listed in the repository's collaborator
list rather than in a separate roster file.

Most decisions are made by lazy consensus:

1. Someone opens an issue or a pull request describing the change and why.
2. Maintainers and contributors discuss it in public, on that issue or PR.
3. If no maintainer raises a substantive objection within the review window, the
   change proceeds.

Silence is agreement for ordinary changes. It is not agreement for a change that
alters the public contract, breaks users, or reverses a documented design
decision; those need at least one maintainer to explicitly approve. A review
window is "however long it takes for the maintainers who care about that area to
look at it" — for a typo that may be minutes, for a contract change it should be
days, not hours.

An objection has to come with a reason that can be answered: a correctness bug, a
contract violation, a regression, a maintenance burden that is not worth the
feature. "I would have done it differently" is not a block.

## What needs what

| Change | What it needs |
|---|---|
| Bug fix with a test | One maintainer review, CI green |
| New feature inside existing contracts | One maintainer review, tests, docs if behaviour is user-visible |
| Change to `docs/WEB_CONTRACT.md` | The doc change and the code change in the same PR, plus the tests that pin the contract, plus one maintainer who explicitly approves |
| Change to the scene JSON format or node catalog | Same as a contract change, and `README.md` and `docs/ARCHITECTURE.md` updated if they describe the old behaviour |
| New dependency | A justification in the PR: what it buys, what it costs at install time, and whether the standard library or an existing dependency would do |
| Breaking change | A clear note in the release, a migration path where one is cheap, and maintainer agreement that it is worth it |

The project's stated limits are design decisions, not oversights. The README says
gradients, text and video textures are not implemented, and the architecture doc
explains why: each would need a rasteriser or font stack that weakens the
guarantee that what you render is what you authored. Removing such a limit is a
feature proposal like any other, and it needs to keep the honest-capability rule
below intact.

## Two rules that are not negotiable by lazy consensus

These come from the README and the web contract, and a PR that breaks either is
wrong regardless of how many people like it:

1. **Honest capability reporting.** Backends and encoders are probed, never
   assumed. A GPU request that cannot be satisfied fails with the reason instead
   of silently falling back. Nothing may report a capability it has not verified.
2. **The studio's hard rules.** No build step, no dependencies, no CDN, no
   globals, ES modules only, real accessible controls, no secrets or telemetry.
   These are in `docs/WEB_CONTRACT.md` §1 and they exist so the studio stays
   auditable and dependency-free.

Changing either of those is a deliberate, discussed decision to change the
project's character, not a routine refactor.

## Review

Reviewers are asked to check, in roughly this order:

- Does it do what the PR says, and does the description match the diff?
- Are the tests real? The suite runs with
  `PYTHONPATH=src python3 -m unittest discover -s tests -v`, and every JS file a
  PR adds or edits must pass `node --input-type=module --check`.
- Does it conform to the contract it touches, including the file-ownership and
  import-graph rules the studio tests enforce?
- Does it claim any capability it has not verified?
- Are user-visible changes reflected in the docs that describe them?
- Is anything left behind: commented-out code, stray `TODO`s, `console.log`,
  hardcoded colours in studio CSS, secrets, network calls to third parties?

Review is a conversation, not a gate. A reviewer who asks for a change is expected
to say what would make the PR mergeable; an author is expected to either make that
change or explain why not.

## Becoming a maintainer

There is no application form. Maintainers are added when the existing maintainers
agree, by lazy consensus, that someone has earned it. In practice that means:

- sustained contribution over time, not a single large PR — a pattern of fixes,
  features and reviews across different parts of the codebase;
- a review history that shows judgement: catching contract violations, pushing
  back on dishonest capability claims, keeping changes small and tested;
- familiarity with the scene format, the compile semantics and the studio
  contract, or a clear willingness to learn them;
- a track record of responding to review and to issues on their own work.

Maintainers step down whenever they want to, and that is not a failure. Someone
inactive for a long stretch may be moved to an emeritus credit by agreement rather
than being silently removed. Access is revoked when someone leaves the project, as
a matter of hygiene rather than distrust.

The current maintainer count is small enough that this section is a description of
what has happened, not a hiring pipeline. If you are doing the work and want the
keys, say so in an issue.

## Releases

- Versions follow the `pyproject.toml` version field; the project is pre-1.0 and
  may make breaking changes in minor versions, with a note in the release.
- A release ships only from a commit where the full test suite passes, including
  the studio module and contract tests.
- Release notes are written for users: what changed, what broke, what to do about
  it. They are published as GitHub releases, which `pyproject.toml` already points
  at as the changelog.
- There is no fixed cadence and no promised schedule. Releases happen when there
  is something worth releasing.
- The licence is MIT and is not expected to change. A change to it would be one of
  the few things requiring explicit agreement from every maintainer.

## Disagreements

Assume the other person is trying to make the project better. Most disagreements
are about missing information, so the first move is to state the concrete case:
what breaks, what it costs, what the alternative is.

When a disagreement does not resolve on its own:

1. Narrow it. Often there is a smaller, reversible version both sides accept;
   prefer that, because it is cheap to undo later.
2. Write down the decision and the reasoning in the issue, so the next person does
   not have to relitigate it from memory. A decision recorded with its reasons can
   be revisited when the reasons change.
3. If it still will not resolve, the maintainers decide. Where maintainers are
   split, the one who has done the most work in the affected area makes the call,
   and is expected to explain it. This is not a vote and not a veto; it is
   accountability, and it can be revisited.
4. Nothing here overrides the licence. If you strongly disagree with the
   direction, MIT means you can fork. That is a feature of the licence, not a
   threat.

Conduct problems are handled separately from technical disagreements: raise them
privately with a maintainer rather than in the thread. Security issues should also
be reported privately, not as a public issue with a reproduction attached.

## This document will change

This is an early, honest description of a project with few maintainers and no
formal structure. As the project grows it may add things it does not have today: a
code of conduct, an RFC or design-proposal process for large features, a written
security policy, area ownership for parts of the codebase, or defined roles beyond
"maintainer". Those would be adopted through the same lazy-consensus process
described above, with a PR that changes this file.

Until then, the rule is simple: make the change small, explain it, test it, and do
not claim more than you verified.
