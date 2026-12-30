#!/usr/bin/env node
// Compiles every starter template through the real block-graph compiler and
// validator, so a template that ships broken fails here instead of in the browser.
//
// `web/js/compose/templates.js` is written by another agent, so the import is
// dynamic and the script exits 0 with a skip line while that file is absent.
//
// Expected shape, matching `compose/scene-io.js`'s EXAMPLES: an exported array
// (or an id-keyed object map) of `{id, label, graph}` entries, or a single
// `{id, label, graph}` object.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPLATES_PATH = join(ROOT, 'web', 'js', 'compose', 'templates.js');
const COMPILE_PATH = join(ROOT, 'web', 'js', 'compose', 'compile.js');

function skip(reason) {
  console.log(`SKIP ${reason}`);
  process.exit(0);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBrowserGlobalError(error) {
  return /document is not defined|window is not defined|localStorage is not defined/
    .test(String(error && error.message));
}

async function loadModule(path, label) {
  if (!existsSync(path)) skip(`${label} not present at ${path}`);
  try {
    return await import(pathToFileURL(path).href);
  } catch (error) {
    if (isBrowserGlobalError(error)) {
      skip(`${label} needs a browser to import (${error.message})`);
    }
    throw new Error(`cannot import ${label}: ${error && error.message ? error.message : error}`);
  }
}

function looksLikeTemplate(value) {
  return isPlainObject(value)
    && (isPlainObject(value.graph) || isPlainObject(value.scene));
}

// Templates may arrive as a named array, an id-keyed map, or a default export.
// Prefer the conventional names, then fall back to any export that fits.
function collectTemplates(module) {
  const preferred = ['TEMPLATES', 'templates', 'TEMPLATE_LIST', 'STARTERS', 'PRESETS', 'default'];
  const order = [
    ...preferred.filter((name) => name in module),
    ...Object.keys(module).filter((name) => !preferred.includes(name)),
  ];
  for (const name of order) {
    const value = module[name];
    if (Array.isArray(value)) {
      if (value.length > 0 && value.every(looksLikeTemplate)) return { name, list: value };
      continue;
    }
    if (looksLikeTemplate(value)) return { name, list: [value] };
    if (isPlainObject(value)) {
      const entries = Object.values(value);
      if (entries.length > 0 && entries.every(looksLikeTemplate)) return { name, list: entries };
    }
  }
  return null;
}

function describe(value) {
  try {
    return JSON.stringify(value).slice(0, 300);
  } catch {
    return String(value);
  }
}

async function main() {
  const compile = await loadModule(COMPILE_PATH, 'web/js/compose/compile.js');
  assert.equal(
    typeof compile.compileGraph, 'function',
    'web/js/compose/compile.js must export compileGraph()',
  );
  assert.equal(
    typeof compile.validateScene, 'function',
    'web/js/compose/compile.js must export validateScene()',
  );

  const templates = await loadModule(TEMPLATES_PATH, 'web/js/compose/templates.js');
  const collected = collectTemplates(templates);
  assert.ok(
    collected,
    'web/js/compose/templates.js exports no recognisable templates; expected an array or '
    + `object map of {id, label, graph} entries (exports: ${Object.keys(templates).join(', ')})`,
  );

  const { name, list } = collected;
  assert.ok(list.length > 0, `${name} is empty; there is at least one starter template`);

  const seen = new Set();
  const failures = [];
  for (const [index, template] of list.entries()) {
    const id = typeof template.id === 'string' && template.id ? template.id : `#${index}`;
    const graph = template.graph ?? template.scene;
    const where = `template '${id}'`;
    if (!isPlainObject(graph)) {
      failures.push(`${where}: graph must be an object, got ${describe(graph)}`);
      continue;
    }
    if (seen.has(id)) failures.push(`${where}: duplicate template id`);
    seen.add(id);

    const result = compile.compileGraph(graph);
    if (!isPlainObject(result)) {
      failures.push(`${where}: compileGraph returned ${describe(result)}`);
      continue;
    }
    if (result.errors && result.errors.length > 0) {
      const detail = result.errors.map((e) => `${e.node ?? '?'}: ${e.message}`).join('; ');
      failures.push(`${where}: compile errors: ${detail}`);
      continue;
    }
    if (result.ok !== true) {
      failures.push(`${where}: compileGraph reported ok=${describe(result.ok)} with no errors`);
      continue;
    }
    if (!isPlainObject(result.scene)) {
      failures.push(`${where}: compileGraph returned no scene object`);
      continue;
    }
    const validation = compile.validateScene(result.scene);
    if (!isPlainObject(validation) || validation.ok !== true) {
      const detail = isPlainObject(validation) && Array.isArray(validation.errors)
        ? validation.errors.map((e) => e.message).join('; ')
        : describe(validation);
      failures.push(`${where}: compiled scene fails validateScene: ${detail}`);
    }
  }

  if (failures.length > 0) {
    console.error(`FAIL ${failures.length} template problem(s):`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log(`PASS compiled and validated ${list.length} template(s) exported as ${name}`);
}

main().catch((error) => {
  console.error(`FAIL ${error && error.message ? error.message : error}`);
  process.exit(1);
});
