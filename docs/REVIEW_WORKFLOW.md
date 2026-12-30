# Review Workflow

A review note marks one moment of a scene, optionally with a rectangle over a region that
looks wrong, and explains what is wrong. Notes export as an agent brief: a JSON document
an agent can read to decide what to change.

The data layer is `web/js/review/notes.js`; the panel is `web/js/review/panel.js`. The
panel is not mounted by a stage in the current build; both are used by importing them.

## Recording a note

`createStore({ sceneName, storage })` from `notes.js` holds the notes for one scene name.
`mount(host, opts)` from `panel.js` builds the interface and creates its own store.

| Option | Meaning |
|---|---|
| `sceneName` | Scene the notes belong to; defaults to `scene`. A string or an object with a `name` |
| `canvasHost` | Element the preview canvas lives in; the mark overlay is positioned over it |
| `onSeek` | Called with a time in seconds when a note's time button is pressed |

The panel returns `unmount`, `setScene`, `setTime`, `getNotes`, `exportBrief` and
`focusNote`.

The workflow the panel supports:

1. Show the frame in question. The panel tracks the current time through `setTime`; it does
   not run a playhead of its own.
2. Optionally switch on **Mark region** and drag on the frame. A drag shorter than 1.5% of
   the frame in either dimension is treated as no region, which also clears an existing
   one. **Clear region** removes a draft region.
3. Write the comment. A note without a comment is not saved.
4. Pick a severity and, optionally, a tag.
5. Press **Add note at current time**.

| Field | Allowed values | Default |
|---|---|---|
| `severity` | `blocker`, `major`, `minor` | `major` |
| `tag` | Free text, trimmed to 40 characters | Empty |
| `comment` | Text, trimmed to 4000 characters | Required |
| `time` | Seconds from the start of the scene, stored to millisecond precision | Current panel time |
| `region` | Rectangle with `w` or `h` of zero meaning "whole frame" | Whole frame |

The panel labels the severities **Blocker**, **Major** and **Minor**. Nothing in the code
enforces a review policy on them; they are labels carried into the brief.

Notes are sorted by time, then by creation time. The list offers a time button that seeks
via `onSeek` and flashes the matching overlay marker, and a delete button per note.

## Storage

Notes persist in `localStorage` under a key built from the scene name:
`animforge:review:v1:<slug>-<hash>`. The hash keeps two scene names that slugify the same
apart. When storage is missing, refused or full, the store keeps notes in memory for the
session and `isPersistent()` returns false; the panel then toasts that notes stay in the
tab only.

The store also has `toMarkdown()` for a human-readable checklist and `counts()`, which
returns `{ blocker, major, minor, total }`.

## Exporting the brief

**Copy agent brief** writes the brief JSON to the clipboard, with an `execCommand`
fallback and a selected textarea if both are blocked. **Download brief (.json)** saves it
as `<scene-slug>-review-brief.json`. Both emit `review:brief` on the bus with
`{ scene, count, brief }`; adding a note emits `review:note` with `{ scene, note }`.

The brief is produced by `toAgentBrief()`, which returns a JSON string.

| Field | Value |
|---|---|
| `kind` | `animforge.review.brief` |
| `version` | `1` |
| `scene` | Scene name the notes belong to |
| `regionSpace` | `normalized` |
| `timeUnit` | `seconds` |
| `generatedAt` | ISO timestamp of export |
| `counts` | `{ blocker, major, minor, total }` |
| `issues` | Array sorted by time, then creation time |

Each issue carries:

| Field | Value |
|---|---|
| `id` | Note id, stable within the store |
| `severity` | `blocker`, `major` or `minor` |
| `time` | Seconds, millisecond precision |
| `timecode` | `m:ss.mmm`, or `h:mm:ss.mmm` past an hour |
| `comment` | The comment text |
| `region` | `{ x, y, w, h }` in 0..1 fractions of the frame, rounded to three decimals, or `null` for a whole-frame note |
| `tag` | Present only when a tag was set |

Region `x` and `y` are the top-left corner of the rectangle measured from the top-left of
the frame; `w` and `h` are fractions of frame width and height.

## Example brief

This was produced by running `createStore({ sceneName: 'card', storage: null })` in Node
and adding three notes: one major with a region and a tag, one minor with no region, and
one blocker with no region. Ids and the timestamp are generated at runtime, so a real
export differs there.

```json
{
  "kind": "animforge.review.brief",
  "version": 1,
  "scene": "card",
  "regionSpace": "normalized",
  "timeUnit": "seconds",
  "generatedAt": "2026-12-30T15:04:35.008Z",
  "counts": { "blocker": 1, "major": 1, "minor": 1, "total": 3 },
  "issues": [
    {
      "id": "nmya9nav3-1",
      "severity": "major",
      "time": 0.42,
      "timecode": "0:00.420",
      "comment": "Card corner shadow is clipped on the right edge.",
      "region": { "x": 0.61, "y": 0.34, "w": 0.12, "h": 0.08 },
      "tag": "layout"
    },
    {
      "id": "nmya9nav4-2",
      "severity": "minor",
      "time": 1.8,
      "timecode": "0:01.800",
      "comment": "Easing snaps at the end; should settle like the rest.",
      "region": null,
      "tag": "timing"
    },
    {
      "id": "nmya9nav4-3",
      "severity": "blocker",
      "time": 2.7,
      "timecode": "0:02.700",
      "comment": "Whole frame is black after the fade.",
      "region": null,
      "tag": "timing"
    }
  ]
}
```

## Reading a brief as an agent

The brief is data, not an instruction set. Nothing in the repository consumes it
automatically. A practical reading:

1. Check `kind` and `version` before parsing further.
2. Iterate `issues` in order. `time` locates the moment in the scene; `timecode` is for
   display. Compare it against keyframe times to find the animation involved.
3. Use `region` to narrow which layer is at fault. It is normalised, so multiply by the
   scene width and height to get scene pixels. A `null` region means the comment is about
   the whole frame at that moment.
4. Treat `comment` and `tag` as the human description. The severity is a label for a
   person; no code assigns it automatic meaning.
5. Change the scene with the operations in [AGENT_CONTROL_CENTRE.md](AGENT_CONTROL_CENTRE.md),
   which validate each change before committing it.

## Limitations

- Notes are keyed by scene name. Renaming a scene starts a separate note set.
- A note stores no image or screenshot; the region and time are the only locators.
- Storage is local to the browser profile. There is no sync between devices and no server
  storage.
- The panel exports the agent brief. The Markdown checklist exists on the store but no
  panel control writes it.
