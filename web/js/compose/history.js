/*
 * Undo/redo history for the compose graph.
 *
 * Callers push a snapshot only after a gesture has completed (pointer up, field
 * blur, keyframe commit). Intermediate drag frames must not be pushed, so this
 * module stays free of debouncing and timers: the editing surface decides when a
 * change is one undoable step.
 *
 * Snapshots are opaque values. They are cloned on the way in and on the way out,
 * so neither the caller nor this module can mutate the other's copy of a graph.
 */

const DEFAULT_LIMIT = 50;

function cloneValue(value) {
  if (value === null || typeof value !== 'object') return value;
  // structuredClone preserves maps, dates and cycles; JSON is the last resort.
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch (err) {
      /* Not cloneable by structuredClone, fall through to JSON. */
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function snapshotKey(value) {
  // Deep equality is defined as JSON equality, which matches how snapshots are
  // serialised for export and keeps the comparison cheap and predictable.
  try {
    const json = JSON.stringify(value);
    return json === undefined ? '' : json;
  } catch (err) {
    return null;
  }
}

function sameSnapshot(a, b) {
  const keyA = snapshotKey(a);
  const keyB = snapshotKey(b);
  if (keyA === null || keyB === null) return false;
  return keyA === keyB;
}

function normalizeLimit(limit) {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.floor(limit));
}

/*
 * createHistory(limit = 50)
 *
 * Keeps up to `limit` snapshots including the current one, so `limit - 1` undo
 * steps are available. Passing a snapshot that equals the current one coalesces
 * into it, and pushing after an undo discards the redo branch.
 */
export function createHistory(limit = DEFAULT_LIMIT) {
  const maxEntries = normalizeLimit(limit);
  let states = [];
  let index = -1;

  function cloneAt(position) {
    return position >= 0 && position < states.length ? cloneValue(states[position]) : null;
  }

  return {
    push(snapshot) {
      if (index >= 0 && sameSnapshot(states[index], snapshot)) {
        // Coalesced, so the redo branch is untouched.
        return;
      }
      const stored = cloneValue(snapshot);
      if (index >= 0) states = states.slice(0, index + 1);
      else states = [];
      states.push(stored);
      index = states.length - 1;
      if (states.length > maxEntries) {
        const excess = states.length - maxEntries;
        states = states.slice(excess);
        index -= excess;
      }
    },

    undo() {
      if (index <= 0) return null;
      index -= 1;
      return cloneAt(index);
    },

    redo() {
      if (index < 0 || index >= states.length - 1) return null;
      index += 1;
      return cloneAt(index);
    },

    canUndo() {
      return index > 0;
    },

    canRedo() {
      return index >= 0 && index < states.length - 1;
    },

    reset(snapshot) {
      states = [];
      index = -1;
      if (snapshot === undefined) return;
      states = [cloneValue(snapshot)];
      index = 0;
    },

    current() {
      return cloneAt(index);
    },

    // Total retained snapshots, the current one included; `size() - 1` is the
    // number of undo steps available.
    size() {
      return states.length;
    },
  };
}
