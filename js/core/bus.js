/* Tiny synchronous event bus. Modules talk through this instead of globals. */

const listeners = new Map();

function add(type, fn, once) {
  if (typeof fn !== 'function') throw new TypeError('bus.on needs a function');
  const entry = { fn, once };
  const set = listeners.get(type);
  if (set) set.add(entry);
  else listeners.set(type, new Set([entry]));
  return () => {
    const current = listeners.get(type);
    if (current) current.delete(entry);
  };
}

export const bus = {
  on(type, fn) {
    return add(type, fn, false);
  },
  once(type, fn) {
    return add(type, fn, true);
  },
  off(type, fn) {
    const set = listeners.get(type);
    if (!set) return;
    for (const entry of set) if (entry.fn === fn) set.delete(entry);
  },
  emit(type, detail) {
    const set = listeners.get(type);
    if (!set || set.size === 0) return;
    // Snapshot so handlers can unsubscribe while we iterate.
    for (const entry of Array.from(set)) {
      if (entry.once) set.delete(entry);
      try {
        entry.fn(detail);
      } catch (err) {
        console.warn('bus handler failed for "' + type + '"', err);
      }
    }
  },
  clear(type) {
    if (type === undefined) listeners.clear();
    else listeners.delete(type);
  },
};
