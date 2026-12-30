/* Scene JSON editor: a monospace textarea with a line-number gutter, live
 * syntax errors and debounced scene validation.
 *
 * The textarea is the source of truth; the gutter is derived from it. Parsing
 * happens on every keystroke because a syntax error is cheap to detect and the
 * user needs to see it immediately. Full scene validation is debounced because
 * it walks every layer, track and keyframe.
 */

import { el } from '../core/dom.js';
import { validateScene } from './validate.js';

const DEBOUNCE_MS = 250;
const INDENT = '  ';
const PARSED_OK = { ok: true };

let mountCount = 0;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* Returns {ok, value} or {ok: false, error} without throwing on bad input. */
function tryParse(text) {
  try {
    const value = JSON.parse(text);
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error };
  }
}

/* V8 reports "line 3 column 5", "at position 42", or neither (it only quotes
 * the offending token). `located` says whether line/column mean anything, so
 * the UI can avoid pointing at line 1 when the parser gave no position. */
function parseErrorInfo(error, text) {
  const message = String((error && error.message) || 'Invalid JSON');
  const explicit = /line (\d+) column (\d+)/i.exec(message);
  if (explicit) {
    return { line: Number(explicit[1]), column: Number(explicit[2]), message, located: true };
  }
  const offset = /position (\d+)/i.exec(message);
  const index = offset ? Math.min(Number(offset[1]), text.length) : -1;
  if (index >= 0) {
    const before = text.slice(0, index);
    const lastBreak = before.lastIndexOf('\n');
    return {
      line: before.split('\n').length,
      column: index - lastBreak,
      message,
      located: true,
    };
  }
  if (/unexpected end of json input/i.test(message)) {
    const lines = text.split('\n');
    return {
      line: lines.length,
      column: lines[lines.length - 1].length + 1,
      message,
      located: true,
    };
  }
  return { line: 1, column: 1, message, located: false };
}

/* Scene paths are not character offsets, so a validation error can only be
 * placed approximately: at the first line mentioning the offending key, or at
 * the top of the document when that key is not in the text at all. */
function lineForPath(text, path) {
  const segments = String(path || '').split(/[.[\]]+/).filter(Boolean);
  const key = segments.filter((segment) => !/^\d+$/.test(segment)).pop();
  if (!key) return 1;
  const needle = `"${key}"`;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes(needle)) return i + 1;
  }
  return 1;
}

/* Pretty-prints JSON with a two-space indent. Anything unparseable is returned
 * untouched so formatting never destroys the user's in-progress edit. */
export function format(source) {
  if (source === undefined || source === null) return '';
  if (typeof source !== 'string') {
    try {
      return JSON.stringify(source, null, 2);
    } catch (error) {
      console.warn('af-json-editor: value is not serialisable', error);
      return '';
    }
  }
  const parsed = tryParse(source);
  if (!parsed.ok) return source;
  return JSON.stringify(parsed.value, null, 2);
}

export function mount(host, opts = {}) {
  mountCount += 1;
  const errorId = `af-json-editor-error-${mountCount}`;
  const onValidate = typeof opts.onValidate === 'function' ? opts.onValidate : null;

  const gutter = el('div', {
    class: 'af-json-editor__gutter',
    'aria-hidden': 'true',
    style: {
      flex: 'none',
      padding: 'var(--af-space-2) var(--af-space-2) var(--af-space-2) var(--af-space-3)',
      borderRight: '1px solid var(--af-border)',
      color: 'var(--af-text-mute)',
      textAlign: 'right',
      whiteSpace: 'pre',
      overflow: 'hidden',
      userSelect: 'none',
      fontFamily: 'inherit',
      fontSize: 'inherit',
      lineHeight: 'inherit',
      fontVariantNumeric: 'tabular-nums',
    },
  });

  const textarea = el('textarea', {
    class: 'af-json-editor__input',
    spellcheck: 'false',
    autocapitalize: 'off',
    autocomplete: 'off',
    wrap: 'off',
    'aria-label': 'Scene JSON',
    'aria-describedby': errorId,
    style: { minWidth: '0' },
  });

  const body = el('div', {
    class: 'af-json-editor__body',
    style: {
      display: 'flex',
      flex: '1 1 auto',
      minWidth: '0',
      minHeight: '0',
      overflow: 'hidden',
    },
  }, gutter, textarea);

  const errorBox = el('div', {
    class: 'af-json-editor__error',
    id: errorId,
    role: 'alert',
    style: { display: 'none' },
  });

  const root = el('div', { class: 'af-json-editor' }, body, errorBox);

  let lastValid = null;
  let timer = 0;
  let lastSceneResult = null;

  function showError(message) {
    if (message) {
      errorBox.textContent = message;
      errorBox.style.display = '';
    } else {
      errorBox.textContent = '';
      errorBox.style.display = 'none';
    }
  }

  function syncGutter() {
    const count = textarea.value.split('\n').length;
    const numbers = [];
    for (let i = 1; i <= count; i += 1) numbers.push(String(i));
    gutter.textContent = numbers.join('\n');
    gutter.scrollTop = textarea.scrollTop;
  }

  function describeSceneErrors(result) {
    const first = result.errors[0];
    const total = result.errors.length;
    return `${total} scene ${total === 1 ? 'problem' : 'problems'}; first: ${first.path} ${first.message}`;
  }

  /* Renders whatever is known right now: syntax errors immediately, scene
   * problems from the last debounced pass. */
  function renderStatus(parse) {
    if (!textarea.value.trim()) {
      showError('');
      return;
    }
    if (!parse.ok) {
      const info = parseErrorInfo(parse.error, textarea.value);
      const where = info.located ? `Line ${info.line}, column ${info.column}: ` : '';
      showError(`${where}${info.message}`);
      return;
    }
    if (lastSceneResult && !lastSceneResult.ok && lastSceneResult.errors.length) {
      showError(describeSceneErrors(lastSceneResult));
      return;
    }
    showError('');
  }

  function currentParse() {
    if (!textarea.value.trim()) return PARSED_OK;
    return tryParse(textarea.value);
  }

  /* Runs the debounced pass. `onValidate` only hears about scenes that parse,
   * because a caller cannot do anything with a half-typed document. */
  function runValidation() {
    timer = 0;
    const text = textarea.value;
    if (!text.trim()) {
      lastSceneResult = null;
      renderStatus(PARSED_OK);
      return;
    }
    const parsed = tryParse(text);
    if (!parsed.ok) {
      lastSceneResult = null;
      renderStatus(parsed);
      return;
    }
    lastSceneResult = validateScene(parsed.value);
    renderStatus(parsed);
    if (onValidate) onValidate(lastSceneResult);
  }

  function scheduleValidation() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(runValidation, DEBOUNCE_MS);
  }

  /* Called for every edit, including ones made programmatically via Tab. */
  function handleEdit() {
    syncGutter();
    renderStatus(currentParse());
    scheduleValidation();
  }

  function handleKeydown(event) {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey) return;
    event.preventDefault();
    textarea.setRangeText(INDENT, textarea.selectionStart, textarea.selectionEnd, 'end');
    handleEdit();
  }

  function handleScroll() {
    gutter.scrollTop = textarea.scrollTop;
  }

  function setValue(value) {
    let text = '';
    if (typeof value === 'string') {
      text = value;
    } else if (isPlainObject(value) || Array.isArray(value)) {
      text = format(value);
      if (text) lastValid = value;
    }
    textarea.value = text;
    textarea.scrollTop = 0;
    textarea.setSelectionRange(0, 0);
    lastSceneResult = null;
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    syncGutter();
    const parsed = currentParse();
    if (parsed.ok && parsed.value !== undefined) lastValid = parsed.value;
    renderStatus(parsed);
    scheduleValidation();
  }

  function getValue() {
    const parsed = currentParse();
    if (parsed.ok) return parsed.value === undefined ? lastValid : parsed.value;
    return lastValid;
  }

  function validate() {
    const text = textarea.value;
    if (!text.trim()) {
      return { ok: false, errors: [{ line: 1, message: 'Scene JSON is empty' }] };
    }
    const parsed = tryParse(text);
    if (!parsed.ok) {
      const info = parseErrorInfo(parsed.error, text);
      return { ok: false, errors: [{ line: info.line, message: info.message }] };
    }
    const result = validateScene(parsed.value);
    return {
      ok: result.ok,
      errors: result.errors.map((error) => ({
        line: lineForPath(text, error.path),
        message: `${error.path}: ${error.message}`,
      })),
    };
  }

  textarea.addEventListener('input', handleEdit);
  textarea.addEventListener('keydown', handleKeydown);
  textarea.addEventListener('scroll', handleScroll);
  host.appendChild(root);
  syncGutter();

  return {
    unmount() {
      if (timer) clearTimeout(timer);
      timer = 0;
      textarea.removeEventListener('input', handleEdit);
      textarea.removeEventListener('keydown', handleKeydown);
      textarea.removeEventListener('scroll', handleScroll);
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    setValue,
    getValue,
    validate,
  };
}
