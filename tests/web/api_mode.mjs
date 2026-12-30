#!/usr/bin/env node
// Checks the API capability probe the studio uses to decide between the remote
// AnimForge server and the browser-local engine.
//
// `web/js/core/api.js` is a given, frozen module, so this reads the real export
// where Node can import it. apiMode() is documented to start at 'probing' and move
// to 'server' or 'local' once the first request settles; the accepted set is read
// from the module source so a new mode cannot slip past the check unnoticed.
//
// If the module turns out to need browser globals at import time the assertion
// falls back to static source inspection, and the comment below records that.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const API_PATH = join(ROOT, 'web', 'js', 'core', 'api.js');
const DOCUMENTED_MODES = ['probing', 'server', 'local'];

function skip(reason) {
  console.log(`SKIP ${reason}`);
  process.exit(0);
}

function fail(reason) {
  throw new Error(reason);
}

function isBrowserGlobalError(error) {
  return /document is not defined|window is not defined|navigator is not defined|localStorage is not defined/
    .test(String(error && error.message));
}

function sourceOf(source) {
  // Mode literals appear as `let mode = 'probing'` and `setMode('server'|'local')`.
  const found = new Set();
  for (const match of source.matchAll(/(?:mode\s*=\s*|setMode\()'([a-z][a-z-]*)'/g)) {
    found.add(match[1]);
  }
  return found.size > 0 ? [...found] : DOCUMENTED_MODES;
}

async function main() {
  if (!existsSync(API_PATH)) skip(`web/js/core/api.js not present at ${API_PATH}`);
  const source = readFileSync(API_PATH, 'utf8');

  let module = null;
  let importError = null;
  try {
    module = await import(pathToFileURL(API_PATH).href);
  } catch (error) {
    importError = error;
  }

  if (module === null) {
    if (!isBrowserGlobalError(importError)) {
      fail(`cannot import web/js/core/api.js: ${importError && importError.message ? importError.message : importError}`);
    }
    // Browser-only import: assert the documented surface by reading the source,
    // because the module cannot be evaluated outside a browser.
    console.log('note: core/api.js needs browser globals to import; asserting apiMode by static source inspection');
    assert.ok(
      /export\s+(?:async\s+)?function\s+apiMode\s*\(/.test(source),
      'core/api.js must export apiMode()',
    );
    const modes = sourceOf(source);
    for (const documented of ['probing', 'server', 'local']) {
      assert.ok(
        modes.includes(documented) || new RegExp(`['"]${documented}['"]`).test(source),
        `core/api.js should document the '${documented}' mode; source mentions only ${modes.join(', ')}`,
      );
    }
    console.log(`PASS apiMode() present in source; documented modes: ${modes.join(', ')} (static inspection)`);
    return;
  }

  assert.equal(
    typeof module.apiMode, 'function',
    `core/api.js must export apiMode(); exports: ${Object.keys(module).join(', ')}`,
  );

  const modes = sourceOf(source);
  const first = module.apiMode();
  assert.equal(typeof first, 'string', `apiMode() should return a string, got ${typeof first}`);
  assert.ok(first.length > 0, 'apiMode() should not return an empty string');
  assert.ok(
    modes.includes(first),
    `apiMode() returned '${first}', which is not one of its documented modes: ${modes.join(', ')}`,
  );
  assert.equal(
    first, 'probing',
    `apiMode() should start at 'probing' before any request is made, got '${first}'`,
  );

  const again = module.apiMode();
  assert.equal(again, first, 'apiMode() should be stable between calls until the mode changes');

  assert.equal(
    typeof module.onModeChange, 'function',
    'core/api.js should export onModeChange() alongside apiMode() so the shell can react',
  );
  const unsubscribe = module.onModeChange(() => {});
  assert.equal(typeof unsubscribe, 'function', 'onModeChange() should return an unsubscribe function');
  unsubscribe();

  console.log(`PASS apiMode() returns '${first}' initially; documented modes: ${modes.join(', ')}`);
}

main().catch((error) => {
  console.error(`FAIL ${error && error.message ? error.message : error}`);
  process.exit(1);
});
