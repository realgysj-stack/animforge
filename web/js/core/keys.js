/* Global keyboard shortcuts built on a tiny combo grammar: 'mod+z', 'space',
   'shift+arrowup'. Kept dependency-free so stages can wire shortcuts without
   pulling in a shortcut library, and so the same map doubles as documentation
   of what a panel responds to. */

const MODIFIER_ALIASES = new Map([
  ['mod', 'mod'],
  ['cmd', 'meta'],
  ['command', 'meta'],
  ['meta', 'meta'],
  ['super', 'meta'],
  ['win', 'meta'],
  ['ctrl', 'ctrl'],
  ['control', 'ctrl'],
  ['alt', 'alt'],
  ['opt', 'alt'],
  ['option', 'alt'],
  ['shift', 'shift'],
]);

/* Only names that cannot round-trip through lowercasing need an entry. The
   canonical spellings ('escape', 'arrowup', ...) come from event.key itself. */
const KEY_ALIASES = new Map([
  ['spacebar', 'space'],
  ['esc', 'escape'],
  ['return', 'enter'],
  ['del', 'delete'],
  ['ins', 'insert'],
  ['up', 'arrowup'],
  ['down', 'arrowdown'],
  ['left', 'arrowleft'],
  ['right', 'arrowright'],
  ['pgup', 'pageup'],
  ['pgdn', 'pagedown'],
  ['plus', '+'],
  ['minus', '-'],
]);

const NAMED_KEYS = new Set([
  'space',
  'escape',
  'enter',
  'tab',
  'backspace',
  'delete',
  'insert',
  'home',
  'end',
  'pageup',
  'pagedown',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
]);

const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

let macCache = null;

function isMac() {
  if (macCache !== null) return macCache;
  if (typeof navigator === 'undefined') {
    macCache = false;
    return macCache;
  }
  const platform = String(navigator.platform || '');
  const agent = String(navigator.userAgent || '');
  macCache = /mac|iphone|ipad|ipod/i.test(platform) || /mac os x|iphone|ipad|ipod/i.test(agent);
  return macCache;
}

function normalizeKey(raw) {
  if (typeof raw !== 'string' || raw === '') return null;
  const lower = raw.toLowerCase();
  if (lower === ' ') return 'space';
  const alias = KEY_ALIASES.get(lower);
  return alias === undefined ? lower : alias;
}

/* Splits on '+' while still allowing '+' itself as the key: 'mod++' and a bare
   '++' would otherwise produce empty tokens. */
function splitCombo(text) {
  if (text === '+') return { mods: [], key: '+' };
  if (text.endsWith('++')) {
    const head = text.slice(0, -2);
    return { mods: head === '' ? [] : head.split('+'), key: '+' };
  }
  const parts = text.split('+');
  const key = parts.pop();
  return { mods: parts, key };
}

function parseCombo(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'combo must be a string' };
  const text = raw.trim().toLowerCase();
  if (text === '') return { ok: false, reason: 'combo is empty' };

  const { mods, key } = splitCombo(text);
  const combo = { key: null, mod: false, ctrl: false, meta: false, alt: false, shift: false, rank: 0 };

  for (const token of mods) {
    if (token === '') return { ok: false, reason: 'empty modifier' };
    const canonical = MODIFIER_ALIASES.get(token);
    if (canonical === undefined) return { ok: false, reason: 'unknown modifier "' + token + '"' };
    if (combo[canonical]) continue;
    combo[canonical] = true;
    combo.rank += 1;
  }

  const normalized = normalizeKey(key);
  if (normalized === null) return { ok: false, reason: 'missing key' };
  if (normalized.length !== 1 && !NAMED_KEYS.has(normalized) && !/^f([1-9]|1[0-9]|2[0-4])$/.test(normalized)) {
    return { ok: false, reason: 'unknown key "' + key + '"' };
  }
  combo.key = normalized;
  return { ok: true, value: combo };
}

export function isTypingTarget(el) {
  if (!el || typeof el !== 'object' || el.nodeType !== 1) return false;
  const tag = String(el.tagName || '').toLowerCase();

  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') {
    const raw = typeof el.getAttribute === 'function' ? el.getAttribute('type') : el.type;
    const type = raw == null || raw === '' ? 'text' : String(raw).toLowerCase();
    return !NON_TEXT_INPUTS.has(type);
  }
  if (el.isContentEditable === true) return true;

  /* Editors often nest a caret inside a contenteditable host, and inner
     elements do not expose isContentEditable on every engine. */
  if (typeof el.closest === 'function') {
    const host = el.closest('[contenteditable]');
    if (host) {
      const value = typeof host.getAttribute === 'function' ? host.getAttribute('contenteditable') : null;
      return value == null || String(value).toLowerCase() !== 'false';
    }
  }
  return false;
}

function withinScope(scope, target) {
  if (!scope || typeof scope.contains !== 'function') return true;
  const doc = typeof document === 'undefined' ? null : document;
  if (!target || target === doc || target === doc.body || target === doc.documentElement) return true;
  if (target.nodeType !== 1) return true;
  return scope === target || scope.contains(target);
}

function matches(combo, event) {
  if (normalizeKey(event.key) !== combo.key) return false;
  const mac = isMac();
  const wantCtrl = combo.ctrl || (combo.mod && !mac);
  const wantMeta = combo.meta || (combo.mod && mac);
  return (
    !!event.ctrlKey === wantCtrl &&
    !!event.metaKey === wantMeta &&
    !!event.altKey === combo.alt &&
    !!event.shiftKey === combo.shift
  );
}

export function install(map, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const bindings = [];

  if (map && typeof map === 'object') {
    for (const [label, handler] of Object.entries(map)) {
      if (typeof handler !== 'function') {
        console.warn('keys.install: skipping "' + label + '", handler is not a function');
        continue;
      }
      const parsed = parseCombo(label);
      if (!parsed.ok) {
        console.warn('keys.install: skipping "' + label + '": ' + parsed.reason);
        continue;
      }
      bindings.push({ label, combo: parsed.value, handler });
    }
  } else if (map != null) {
    console.warn('keys.install: expected a map of combo -> handler');
  }

  /* More modifiers means a more specific binding; it should win over a bare
     key that would otherwise swallow e.g. 'shift+arrowup'. */
  bindings.sort((a, b) => b.combo.rank - a.combo.rank);

  let active = true;

  function onKeyDown(event) {
    if (!active || !event || typeof event.key !== 'string') return;
    if (options.allowInInputs !== true && isTypingTarget(event.target)) return;
    if (!withinScope(options.scope, event.target)) return;

    for (const binding of bindings) {
      if (!matches(binding.combo, event)) continue;
      let result;
      try {
        result = binding.handler(event);
      } catch (err) {
        console.warn('keys handler failed for "' + binding.label + '"', err);
      }
      if (result === false || options.preventDefault === true) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
      }
      return;
    }
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', onKeyDown);
  }

  return {
    uninstall() {
      if (!active) return;
      active = false;
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', onKeyDown);
      }
    },
  };
}
