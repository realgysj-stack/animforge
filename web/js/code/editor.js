/* Code editor: a textarea layered over a highlighted <pre> with a synced line
   gutter. The textarea owns input, selection and scrolling; the <pre> only
   paints tokens, so every bit of text the user sees comes from highlight.js
   escaping. Both layers share the metrics declared in code.css, which is why
   nothing here sets font or line-height itself. */

import { clear, el, on } from '../core/dom.js';
import { toHtml, tokenize } from './highlight.js';

const TAB_TEXT = '  ';
const MAX_HIGHLIGHT_LINES = 4000;
const TOKENIZE_DELAY_MS = 60;
const NOTICE_TEXT = `Live highlighting paused past ${MAX_HIGHLIGHT_LINES} lines`;
const MOVE_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);

/* Line boxes are one line-height tall, so the gutter, the error band and the
   caret all agree on where a line begins. Read from the <pre> because code.css
   changes its padding at the narrow breakpoint. */
function readMetrics(node) {
  const style = getComputedStyle(node);
  const fontSize = parseFloat(style.fontSize) || 13;
  const lineHeight = parseFloat(style.lineHeight);
  return {
    lineHeight: Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : fontSize * 1.6,
    paddingTop: parseFloat(style.paddingTop) || 0,
  };
}

function countLines(text) {
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

function lineStartAt(text, index) {
  return text.lastIndexOf('\n', Math.max(0, index - 1)) + 1;
}

export function mount(container) {
  if (!container) throw new Error('editor.mount needs a container element');

  const gutterLines = el('div', { class: 'af-editor__gutter-lines' });
  const gutter = el('div', { class: 'af-editor__gutter', 'aria-hidden': 'true' }, gutterLines);

  const band = el('div', {
    class: 'af-editor__line af-editor__line--error',
    'aria-hidden': 'true',
    style: {
      position: 'absolute',
      left: '0',
      right: '0',
      zIndex: '0',
      display: 'none',
      pointerEvents: 'none',
    },
  });

  const highlight = el('pre', { class: 'af-editor__highlight', 'aria-hidden': 'true' });

  const input = el('textarea', {
    class: 'af-editor__input',
    wrap: 'off',
    spellcheck: 'false',
    autocomplete: 'off',
    autocapitalize: 'off',
    autocorrect: 'off',
    'aria-label': 'Code editor',
  });

  const scroll = el('div', { class: 'af-editor__scroll' }, band, highlight, input);
  const root = el('div', { class: 'af-editor' }, gutter, scroll);
  container.appendChild(root);

  let language = 'text';
  let lineCount = 0;
  let errorLine = 0;
  let notice = null;
  let paintFrame = 0;
  let paintQueuedAt = 0;
  let disposed = false;
  const unsubscribers = [];

  function syncScroll() {
    const top = input.scrollTop;
    const left = input.scrollLeft;
    highlight.style.transform = `translate(${-left}px, ${-top}px)`;
    band.style.transform = `translate(${-left}px, ${-top}px)`;
    gutterLines.style.transform = `translateY(${-top}px)`;
  }

  function buildGutter() {
    const fragment = document.createDocumentFragment();
    for (let n = 1; n <= lineCount; n += 1) {
      const classes = n === errorLine ? 'af-editor__line af-editor__line--error' : 'af-editor__line';
      fragment.appendChild(el('div', { class: classes, text: String(n) }));
    }
    clear(gutterLines);
    gutterLines.appendChild(fragment);
    syncScroll();
  }

  function placeBand() {
    if (!errorLine) {
      band.style.display = 'none';
      return;
    }
    const metrics = readMetrics(highlight);
    band.style.top = `${metrics.paddingTop + (errorLine - 1) * metrics.lineHeight}px`;
    band.style.height = `${metrics.lineHeight}px`;
    band.style.display = 'block';
    syncScroll();
  }

  function showNotice() {
    if (notice) return;
    notice = el('div', {
      class: 'af-hint af-editor__notice',
      role: 'status',
      text: NOTICE_TEXT,
      style: {
        position: 'absolute',
        top: 'var(--af-space-1)',
        right: 'var(--af-space-2)',
        zIndex: '3',
        margin: '0',
        padding: 'var(--af-space-1) var(--af-space-2)',
        border: '1px solid var(--af-border)',
        borderRadius: 'var(--af-radius-sm)',
        background: 'var(--af-bg-elev)',
        color: 'var(--af-text-dim)',
        fontSize: 'var(--af-text-xs)',
        lineHeight: '1.4',
        pointerEvents: 'none',
      },
    });
    scroll.appendChild(notice);
  }

  function hideNotice() {
    if (!notice) return;
    notice.remove();
    notice = null;
  }

  function paint() {
    const text = input.value;
    if (countLines(text) > MAX_HIGHLIGHT_LINES) {
      /* Too many lines to tokenise per keystroke: show the raw text so the
         editor stays readable instead of going blank. */
      highlight.textContent = text;
      showNotice();
    } else {
      hideNotice();
      try {
        highlight.innerHTML = toHtml(tokenize(text, language));
      } catch (error) {
        highlight.textContent = text;
      }
    }
    syncScroll();
  }

  function schedulePaint() {
    if (disposed || paintQueuedAt) return;
    paintQueuedAt = Date.now();
    const step = () => {
      paintFrame = 0;
      if (disposed) return;
      if (Date.now() - paintQueuedAt < TOKENIZE_DELAY_MS) {
        paintFrame = requestAnimationFrame(step);
        return;
      }
      paintQueuedAt = 0;
      paint();
    };
    paintFrame = requestAnimationFrame(step);
  }

  function refreshLineCount() {
    const next = countLines(input.value);
    if (next === lineCount) return;
    lineCount = next;
    if (errorLine > lineCount) errorLine = 0;
    buildGutter();
    placeBand();
  }

  function handleInput() {
    refreshLineCount();
    schedulePaint();
  }

  function insertText(text) {
    const start = input.selectionStart;
    const end = input.selectionEnd;
    input.setRangeText(text, start, end, 'end');
    handleInput();
  }

  function outdentSelection() {
    const text = input.value;
    const selStart = input.selectionStart;
    const selEnd = input.selectionEnd;
    const firstLine = lineStartAt(text, selStart);
    const scanFrom = selEnd > selStart && text[selEnd - 1] === '\n' ? selEnd - 1 : selEnd;
    let lastLine = text.indexOf('\n', scanFrom);
    if (lastLine === -1) lastLine = text.length;

    const block = text.slice(firstLine, lastLine);
    const lines = block.split('\n');
    let removed = 0;
    let removedBeforeStart = 0;
    let offset = firstLine;
    const stripped = lines.map((line) => {
      const match = line.match(/^(?: {1,2}|\t)/);
      const cut = match ? match[0].length : 0;
      removed += cut;
      if (offset + cut <= selStart) removedBeforeStart += cut;
      offset += line.length + 1;
      return line.slice(cut);
    });

    if (!removed) return;
    const replacement = stripped.join('\n');
    input.setRangeText(replacement, firstLine, lastLine, 'preserve');
    const start = Math.max(firstLine, selStart - removedBeforeStart);
    const end = Math.max(start, selEnd - (removed - removedBeforeStart));
    input.setSelectionRange(start, Math.min(end, firstLine + replacement.length));
    handleInput();
  }

  function handleKeyDown(event) {
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      if (event.shiftKey) outdentSelection();
      else insertText(TAB_TEXT);
      return;
    }
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      const text = input.value;
      const lineStart = lineStartAt(text, input.selectionStart);
      const indent = (text.slice(lineStart, input.selectionStart).match(/^[ \t]*/) || [''])[0];
      insertText(`\n${indent}`);
      return;
    }
    if (MOVE_KEYS.has(event.key)) {
      /* The browser scrolls the textarea after this event, so re-sync the
         gutter and the highlight once the new scrollTop exists. */
      requestAnimationFrame(syncScroll);
    }
  }

  function handleScroll() {
    syncScroll();
  }

  function handleGutterWheel(event) {
    if (!event.deltaY && !event.deltaX) return;
    event.preventDefault();
    input.scrollTop += event.deltaY;
    input.scrollLeft += event.deltaX;
    syncScroll();
  }

  unsubscribers.push(on(input, 'input', handleInput));
  unsubscribers.push(on(input, 'keydown', handleKeyDown));
  unsubscribers.push(on(input, 'scroll', handleScroll, { passive: true }));
  unsubscribers.push(on(gutter, 'wheel', handleGutterWheel, { passive: false }));

  lineCount = countLines(input.value);
  buildGutter();
  paint();

  return {
    unmount() {
      disposed = true;
      if (paintFrame) cancelAnimationFrame(paintFrame);
      paintFrame = 0;
      paintQueuedAt = 0;
      while (unsubscribers.length) unsubscribers.pop()();
      root.remove();
    },

    setValue(text) {
      input.value = text == null ? '' : String(text);
      errorLine = 0;
      input.scrollTop = 0;
      input.scrollLeft = 0;
      lineCount = countLines(input.value);
      buildGutter();
      placeBand();
      paint();
    },

    getValue() {
      return input.value;
    },

    setLanguage(id) {
      language = id ? String(id) : 'text';
      paint();
    },

    revealLine(n) {
      const target = Math.min(Math.max(Math.round(Number(n) || 1), 1), countLines(input.value));
      const metrics = readMetrics(highlight);
      const lineTop = metrics.paddingTop + (target - 1) * metrics.lineHeight;
      const viewport = input.clientHeight || 0;
      input.scrollTop = Math.max(0, lineTop - viewport / 2 + metrics.lineHeight / 2);
      errorLine = target;
      buildGutter();
      placeBand();
      syncScroll();
    },
  };
}
