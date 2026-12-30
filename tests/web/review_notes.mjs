#!/usr/bin/env node
// Exercises the review-notes store end to end with an in-memory storage object:
// notes are added, edited and removed, the Markdown and agent-brief renderings
// carry the note content, and a storage that throws cannot take the store down.
//
// `web/js/review/notes.js` is written by another agent and may be absent, so the
// import is dynamic and the script exits 0 with a skip line until it lands.
//
// The module's exact signature is not fixed by docs/WEB_CONTRACT.md, so each call
// is probed against a few conventional shapes and accepted only when the observable
// effect (a note appearing, changing or disappearing) actually happens.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const NOTES_PATH = join(ROOT, 'web', 'js', 'review', 'notes.js');
const LIST_NAMES = ['list', 'all', 'getAll', 'notes', 'items', 'snapshot', 'entries'];
const MARKDOWN_NAMES = ['toMarkdown', 'markdown', 'renderMarkdown'];
const BRIEF_NAMES = ['toAgentBrief', 'agentBrief', 'toBrief', 'brief'];

const MARK_ONE = 'REVIEW_MARKER_ONE';
const MARK_TWO = 'REVIEW_MARKER_TWO';

function skip(reason) {
  console.log(`SKIP ${reason}`);
  process.exit(0);
}

function fail(reason) {
  throw new Error(reason);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text.slice(0, 240);
  } catch {
    return String(value);
  }
}

function isBrowserGlobalError(error) {
  return /document is not defined|window is not defined|localStorage is not defined/
    .test(String(error && error.message));
}

// Covers both the localStorage interface and the plain map interface a store might
// reach for, so the probe does not depend on which one the module chose.
function createStorage({ throwing = false } = {}) {
  const map = new Map();
  const guard = (name) => {
    if (throwing) throw new Error(`storage ${name} failed`);
  };
  const storage = {
    map,
    getItem(key) {
      guard('getItem');
      const k = String(key);
      return map.has(k) ? map.get(k) : null;
    },
    setItem(key, value) {
      guard('setItem');
      map.set(String(key), String(value));
    },
    removeItem(key) {
      guard('removeItem');
      map.delete(String(key));
    },
    clear() {
      guard('clear');
      map.clear();
    },
    get(key) {
      return storage.getItem(key);
    },
    set(key, value) {
      storage.setItem(key, value);
    },
    remove(key) {
      storage.removeItem(key);
    },
    delete(key) {
      storage.removeItem(key);
    },
    read(key) {
      return storage.getItem(key);
    },
    write(key, value) {
      storage.setItem(key, value);
    },
    readAll() {
      guard('readAll');
      return Object.fromEntries(map);
    },
    writeAll(entries) {
      guard('writeAll');
      if (!isPlainObject(entries)) return;
      for (const [key, value] of Object.entries(entries)) map.set(String(key), String(value));
    },
  };
  return storage;
}

function resolveFn(target, names) {
  if (!target) return null;
  for (const name of names) {
    if (typeof target[name] === 'function') return { name, fn: target[name] };
  }
  return null;
}

function findString(value, keys, depth = 0) {
  if (depth > 5 || value == null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findString(item, keys, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key]) return value[key];
  }
  for (const child of Object.values(value)) {
    const hit = findString(child, keys, depth + 1);
    if (hit) return hit;
  }
  return null;
}

const FACTORY_NAMES = [
  'createReviewNotes', 'createNotes', 'createNoteStore', 'createReviewStore',
  'createNotesStore', 'openNotes', 'createStore',
];

// Returns `{store, makeStore, label}` when a bound store or a factory is available.
function resolveStore(module, storage) {
  const surfaces = [
    { label: 'module', value: module },
    { label: 'default export', value: module.default },
    { label: 'notes export', value: module.notes },
    { label: 'store export', value: module.store },
  ];
  for (const surface of surfaces) {
    if (!isPlainObject(surface.value)) continue;
    if (resolveFn(surface.value, ['add']) && resolveFn(surface.value, LIST_NAMES)) {
      return { store: surface.value, label: surface.label, makeStore: null };
    }
  }
  for (const name of FACTORY_NAMES) {
    const factory = module[name];
    if (typeof factory !== 'function') continue;
    // Each entry mirrors the argument shape that produced the working store, so a
    // second store can be built against a throwing storage without guessing again.
    for (const [kind, makeArgument] of [
      ['options', (next) => ({ storage: next })],
      ['storage', (next) => next],
      ['key', (next) => ({ storage: next, key: 'animforge:review-notes' })],
      ['namespace', (next) => ({ storage: next, namespace: 'review' })],
    ]) {
      let built;
      try {
        built = factory(makeArgument(storage));
      } catch {
        continue;
      }
      if (!isPlainObject(built)) continue;
      if (!resolveFn(built, ['add']) || !resolveFn(built, LIST_NAMES)) continue;
      return {
        store: built,
        label: `${name}() [${kind}]`,
        makeStore: (nextStorage) => factory(makeArgument(nextStorage)),
      };
    }
  }
  return null;
}

function listNotes(store, storage) {
  const found = resolveFn(store, LIST_NAMES);
  if (!found) return null;
  for (const call of [() => found.fn(), () => found.fn(storage), () => found.fn({ storage })]) {
    let value;
    try {
      value = call();
    } catch {
      continue;
    }
    if (Array.isArray(value)) return value;
  }
  return null;
}

function textOf(notes) {
  return notes.map((note) => describe(note)).join(' ');
}

// Calls `fn` under each conventional argument shape, stopping when `effect` says the
// call did what it should. A rejected probe is recorded, never fatal on its own.
function attempt(label, fn, storage, payloads, effect) {
  const trace = [];
  for (const payload of payloads) {
    const calls = [
      () => fn(payload),
      () => fn(storage, payload),
      () => fn(payload, storage),
      () => fn({ storage, ...payload }),
    ];
    // Two-argument styles such as update(id, patch) are common for this shape.
    if (isPlainObject(payload) && typeof payload.id === 'string') {
      calls.push(() => fn(payload.id, payload));
      calls.push(() => fn(payload.id, payload, storage));
    }
    for (const call of calls) {
      let result;
      try {
        result = call();
      } catch (error) {
        trace.push(`${describe(payload)} -> threw ${error && error.message}`);
        continue;
      }
      if (effect(result)) return { result, payload };
      trace.push(`${describe(payload)} -> ${describe(result)}`);
    }
  }
  return { failed: true, trace: trace.slice(0, 6) };
}

async function main() {
  if (!existsSync(NOTES_PATH)) skip(`web/js/review/notes.js not present at ${NOTES_PATH}`);

  let module;
  try {
    module = await import(pathToFileURL(NOTES_PATH).href);
  } catch (error) {
    if (isBrowserGlobalError(error)) skip(`notes.js needs a browser to import (${error.message})`);
    fail(`cannot import web/js/review/notes.js: ${error && error.message ? error.message : error}`);
  }

  const storage = createStorage();
  const resolved = resolveStore(module, storage);
  assert.ok(
    resolved,
    'web/js/review/notes.js exposes no recognisable notes store; expected a store object with '
    + 'add()/list() or a factory such as createNotes({storage}) '
    + `(exports: ${Object.keys(module).join(', ')})`,
  );
  const store = resolved.store;

  const add = resolveFn(store, ['add', 'addNote', 'create', 'push']);
  assert.ok(add, `notes store has no add(); methods: ${Object.keys(store).join(', ')}`);

  const firstAdd = attempt(
    'add',
    add.fn,
    storage,
    [
      { comment: MARK_ONE, severity: 'major', time: 0.5, tag: 'api', x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      { text: MARK_ONE, author: 'ada' },
      { body: MARK_ONE, author: 'ada' },
      { message: MARK_ONE, author: 'ada' },
      { note: MARK_ONE, author: 'ada' },
    ],
    () => (listNotes(store, storage) ?? []).length === 1,
  );
  assert.ok(
    !firstAdd.failed,
    `add() did not register a note. Trace:\n    ${(firstAdd.trace ?? []).join('\n    ')}`,
  );

  const notes = listNotes(store, storage);
  assert.equal(notes.length, 1, 'exactly one note should be stored after one add()');
  assert.ok(
    textOf(notes).includes(MARK_ONE),
    `stored note should carry the submitted text, got ${textOf(notes)}`,
  );

  const id = findString(notes[0], ['id', 'noteId', 'key']) ?? findString(firstAdd.result, ['id', 'noteId', 'key']);
  assert.ok(id, `the stored note needs an id to update or remove it; got ${describe(notes[0])}`);

  const update = resolveFn(store, ['update', 'edit', 'set', 'patch']);
  assert.ok(update, 'notes store has no update()');

  const updated = attempt(
    'update',
    update.fn,
    storage,
    [
      { id, comment: `${MARK_ONE} ${MARK_TWO}` },
      { id, text: `${MARK_ONE} ${MARK_TWO}` },
      { id, body: `${MARK_ONE} ${MARK_TWO}` },
      { noteId: id, text: `${MARK_ONE} ${MARK_TWO}` },
    ],
    () => textOf(listNotes(store, storage) ?? []).includes(MARK_TWO),
  );
  assert.ok(
    !updated.failed,
    `update() did not change the note text. Trace:\n    ${(updated.trace ?? []).join('\n    ')}`,
  );

  // The renderings are read while the note still exists, because an agent brief for
  // an empty review is not worth asserting on.
  const currentNotes = listNotes(store, storage) ?? [];
  const renderings = [
    ['toMarkdown', MARKDOWN_NAMES],
    ['toAgentBrief', BRIEF_NAMES],
  ];
  for (const [label, names] of renderings) {
    let render = resolveFn(store, names);
    let target = store;
    if (!render) {
      render = resolveFn(module, names);
      target = module;
    }
    assert.ok(render, `notes API has no ${label}(); exported: ${Object.keys(module).join(', ')}`);

    const shapes = [
      () => render.fn(),
      () => render.fn(currentNotes),
      () => render.fn(store),
      () => render.fn({ notes: currentNotes }),
      () => render.fn(storage, currentNotes),
    ];
    let output = null;
    for (const shape of shapes) {
      let value;
      try {
        value = shape();
      } catch {
        continue;
      }
      if (typeof value === 'string' && value.length > 0) {
        output = value;
        break;
      }
    }
    assert.ok(output, `${label}() produced no non-empty string for ${target === store ? 'the store' : 'the exported helper'}`);
    assert.ok(
      output.includes(MARK_ONE),
      `${label}() should include the note content, got:\n${output.slice(0, 400)}`,
    );
    assert.ok(
      output.includes('\n') || output.length > MARK_ONE.length,
      `${label}() looks empty: ${describe(output)}`,
    );
  }

  const remove = resolveFn(store, ['remove', 'delete', 'removeNote', 'destroy']);
  assert.ok(remove, 'notes store has no remove()');
  const removed = attempt(
    'remove',
    remove.fn,
    storage,
    [id, { id }, { noteId: id }],
    () => (listNotes(store, storage) ?? []).length === 0,
  );
  assert.ok(
    !removed.failed,
    `remove() did not delete the note. Trace:\n    ${(removed.trace ?? []).join('\n    ')}`,
  );

  // A storage layer that throws on every access must degrade, not explode. The store
  // is judged only on not throwing and on still answering with a list.
  if (resolved.makeStore) {
    let broken = null;
    try {
      broken = resolved.makeStore(createStorage({ throwing: true }));
    } catch (error) {
      fail(`building a store over a throwing storage raised: ${error && error.message}`);
    }
    assert.ok(isPlainObject(broken), 'a store over a throwing storage should still be an object');
    const brokenAdd = resolveFn(broken, ['add', 'addNote', 'create', 'push']);
    if (brokenAdd) {
      for (const payload of [{ text: 'storage failure note' }, { body: 'storage failure note' }]) {
        try {
          brokenAdd.fn(payload);
        } catch (error) {
          fail(`add() propagated a storage failure instead of degrading: ${error && error.message}`);
        }
        break;
      }
    }
    const brokenList = resolveFn(broken, LIST_NAMES);
    if (brokenList) {
      let listed;
      try {
        listed = brokenList.fn();
      } catch (error) {
        fail(`list() propagated a storage failure instead of degrading: ${error && error.message}`);
      }
      assert.ok(Array.isArray(listed), `list() over a throwing storage should still return an array, got ${describe(listed)}`);
    }
  } else {
    console.log('note: notes store is a module singleton with no factory; throwing-storage path not exercised');
  }

  console.log(
    `PASS review notes via ${resolved.label}: add, update, remove, toMarkdown, toAgentBrief`
    + (resolved.makeStore ? ', throwing storage tolerated' : ''),
  );
}

main().catch((error) => {
  console.error(`FAIL ${error && error.message ? error.message : error}`);
  process.exit(1);
});
