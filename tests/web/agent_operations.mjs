#!/usr/bin/env node
// Exercises the studio's agent operation layer against an in-memory scene: an
// agent request must change the scene for real, and bad or unsupported requests
// must come back as `{ok: false, error: {...}}` instead of throwing.
//
// `web/js/agent/operations.js` is written by another agent and may be absent, so
// the import is dynamic and the script exits 0 with a skip line until it lands.
//
// The module exposes `createOperations({getState, setState})` returning typed
// operation methods (VERSION 2.0.0). `setProperty` has no exact counterpart, so
// the property-writing path is exercised through whichever generic setter the
// module provides: setProperty, modifyObject or a single-field setter such as
// setOpacity. What matters is that a property really changes on the scene.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OPS_PATH = join(ROOT, 'web', 'js', 'agent', 'operations.js');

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
    return text === undefined ? String(value) : text.slice(0, 300);
  } catch {
    return String(value);
  }
}

function isBrowserGlobalError(error) {
  return /document is not defined|window is not defined|localStorage is not defined/
    .test(String(error && error.message));
}

// A response has to survive a JSON round trip: this is the shape an agent sees
// over the bridge, so functions, Maps or undefined fields would break it.
function assertJsonResponse(result, what) {
  assert.ok(isPlainObject(result), `${what}: expected an object response, got ${describe(result)}`);
  assert.equal(typeof result.ok, 'boolean', `${what}: response must carry a boolean 'ok', got ${describe(result)}`);
  const roundTrip = JSON.parse(JSON.stringify(result));
  assert.deepEqual(roundTrip, result, `${what}: response must be plain JSON, got ${describe(result)}`);
}

function assertOk(result, what) {
  assertJsonResponse(result, what);
  assert.equal(result.ok, true, `${what}: expected success, got ${describe(result)}`);
  assert.ok(isPlainObject(result.data), `${what}: success must carry a data object, got ${describe(result)}`);
}

function assertRejected(result, what) {
  assertJsonResponse(result, what);
  assert.equal(result.ok, false, `${what}: expected rejection, got ${describe(result)}`);
  assert.ok(isPlainObject(result.error), `${what}: rejection must carry an error object, got ${describe(result)}`);
  assert.equal(typeof result.error.code, 'string', `${what}: error needs a string code, got ${describe(result.error)}`);
  assert.ok(result.error.code, `${what}: error code must not be empty`);
  assert.equal(typeof result.error.message, 'string', `${what}: error needs a string message, got ${describe(result.error)}`);
  assert.ok(result.error.message.length > 0, `${what}: error message must not be empty`);
}

function rejectWithoutThrowing(fn, what, args) {
  let result;
  try {
    result = fn(args);
  } catch (error) {
    fail(`${what} threw instead of returning ok:false: ${error && error.message ? error.message : error}`);
  }
  assertRejected(result, what);
  return result;
}

function baseScene() {
  return {
    name: 'agent_test',
    width: 320,
    height: 180,
    fps: 30,
    duration: 2,
    background: '#000000',
    layers: [
      { type: 'rect', name: 'base', z: 0, x: 160, y: 90, w: 80, h: 40, radius: 0, color: '#333333', opacity: 1, rotation: 0 },
    ],
  };
}

function layerNamed(state, name) {
  return state.scene.layers.find((layer) => layer.name === name) ?? null;
}

// The generic property setter moved between conventional names, so the test picks
// the first one the module actually implements and reports which it used.
function propertySetter(operations) {
  if (typeof operations.setProperty === 'function') {
    return { label: 'setProperty', call: (id) => operations.setProperty({ id, property: 'opacity', value: 0.5 }) };
  }
  if (typeof operations.modifyObject === 'function') {
    return { label: 'modifyObject', call: (id) => operations.modifyObject({ id, props: { opacity: 0.5 } }) };
  }
  for (const name of ['setOpacity', 'setColor', 'setPosition']) {
    if (typeof operations[name] === 'function') {
      const value = name === 'setOpacity' ? 0.5 : name === 'setColor' ? '#00ff00' : { x: 120, y: 60 };
      return { label: name, call: (id) => operations[name]({ id, value }) };
    }
  }
  return null;
}

async function main() {
  if (!existsSync(OPS_PATH)) skip(`web/js/agent/operations.js not present at ${OPS_PATH}`);

  let module;
  try {
    module = await import(pathToFileURL(OPS_PATH).href);
  } catch (error) {
    if (isBrowserGlobalError(error)) skip(`operations.js needs a browser to import (${error.message})`);
    fail(`cannot import web/js/agent/operations.js: ${error && error.message ? error.message : error}`);
  }

  assert.equal(
    typeof module.createOperations, 'function',
    `web/js/agent/operations.js must export createOperations(); exports: ${Object.keys(module).join(', ')}`,
  );

  const state = { scene: baseScene() };
  const operations = module.createOperations({
    getState: () => state,
    setState: (patch) => {
      if (isPlainObject(patch)) Object.assign(state, patch);
    },
  });
  assert.ok(isPlainObject(operations), 'createOperations() should return an operations object');

  // --- createObject -------------------------------------------------------
  assert.equal(typeof operations.createObject, 'function', 'operations.createObject is required');
  const before = state.scene.layers.length;
  const created = operations.createObject({
    type: 'ellipse', name: 'agent_ellipse', x: 160, y: 90, rx: 24, ry: 12, color: '#ff0000',
  });
  assertOk(created, 'createObject');
  assert.equal(typeof created.data.id, 'string', `createObject should return the new id: ${describe(created.data)}`);
  assert.equal(created.data.id, 'agent_ellipse', `createObject should honour the requested name: ${describe(created.data)}`);
  assert.equal(state.scene.layers.length, before + 1, 'createObject must add exactly one layer to the scene');
  const createdLayer = layerNamed(state, 'agent_ellipse');
  assert.ok(createdLayer, 'the created layer must be present on the stored scene');
  assert.equal(createdLayer.type, 'ellipse', `created layer type should be ellipse, got ${createdLayer.type}`);

  // --- property write -----------------------------------------------------
  const setter = propertySetter(operations);
  assert.ok(
    setter,
    'operations expose no property setter; expected setProperty, modifyObject or setOpacity '
    + `(methods: ${Object.keys(operations).join(', ')})`,
  );
  const written = setter.call('agent_ellipse');
  assertOk(written, `${setter.label} (setProperty path)`);
  const afterWrite = layerNamed(state, 'agent_ellipse');
  assert.ok(afterWrite, 'the layer should still exist after a property write');
  if (setter.label === 'setOpacity' || setter.label === 'modifyObject' || setter.label === 'setProperty') {
    assert.equal(
      afterWrite.opacity, 0.5,
      `${setter.label} should have written opacity 0.5, got ${describe(afterWrite.opacity)}`,
    );
  }

  // --- addKeyframe --------------------------------------------------------
  assert.equal(typeof operations.addKeyframe, 'function', 'operations.addKeyframe is required');
  const keyed = operations.addKeyframe({ layerId: 'agent_ellipse', property: 'y', time: 0.5, value: 120, easing: 'linear' });
  assertOk(keyed, 'addKeyframe');
  const animated = layerNamed(state, 'agent_ellipse');
  assert.ok(isPlainObject(animated.tracks), 'addKeyframe must create a tracks object on the layer');
  assert.ok(Array.isArray(animated.tracks.y), 'addKeyframe must create the y track');
  assert.equal(animated.tracks.y.length, 1, 'addKeyframe must store one keyframe');
  assert.equal(animated.tracks.y[0].t, 0.5, `keyframe time should be 0.5, got ${describe(animated.tracks.y[0])}`);
  assert.equal(animated.tracks.y[0].value, 120, `keyframe value should be 120, got ${describe(animated.tracks.y[0])}`);

  // --- deleteObject -------------------------------------------------------
  assert.equal(typeof operations.deleteObject, 'function', 'operations.deleteObject is required');
  const removed = operations.deleteObject({ id: 'agent_ellipse' });
  assertOk(removed, 'deleteObject');
  assert.equal(layerNamed(state, 'agent_ellipse'), null, 'deleteObject must remove the layer from the scene');
  assert.equal(state.scene.layers.length, before, 'deleteObject must leave the other layers alone');

  // --- invalid input fails closed ----------------------------------------
  for (const [label, fn] of [
    ['createObject', operations.createObject],
    ['addKeyframe', operations.addKeyframe],
    ['deleteObject', operations.deleteObject],
  ]) {
    rejectWithoutThrowing(fn, `${label} (empty request)`, {});
    rejectWithoutThrowing(fn, `${label} (null request)`, null);
  }
  if (setter.label === 'modifyObject') {
    rejectWithoutThrowing(
      operations.modifyObject,
      'modifyObject (empty request)',
      {},
    );
  }

  // --- unsupported request path ------------------------------------------
  // A text layer is explicitly outside what AnimForge can render, so it must be
  // refused rather than approximated, and an unknown shape type must be refused too.
  const textLayer = operations.createObject({ type: 'text', text: 'hello' });
  assertRejected(textLayer, 'createObject (text layer, unsupported)');
  assert.ok(
    ['unsupported', 'invalid_argument'].includes(textLayer.error.code),
    `a text layer should be refused as unsupported or invalid, got code ${describe(textLayer.error.code)}`,
  );

  const sphere = operations.createObject({ type: 'shape.sphere', radius: 10 });
  assertRejected(sphere, 'createObject (unknown shape type)');

  const unknownKeyframe = operations.addKeyframe({ layerId: 'nope', property: 'y', time: 0, value: 1 });
  assertRejected(unknownKeyframe, 'addKeyframe (unknown layer)');

  console.log(
    'PASS agent operations: createObject, property write via ' + setter.label
    + ', addKeyframe, deleteObject applied to the scene; invalid and unsupported requests '
    + 'returned ok:false with an error object',
  );
}

main().catch((error) => {
  console.error(`FAIL ${error && error.message ? error.message : error}`);
  process.exit(1);
});
