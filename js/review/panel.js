/* Review panel: annotate a preview frame, then hand the notes to an agent.
 *
 * The panel owns a normalised-coordinate rectangle overlay on top of the
 * preview canvas. Rectangles are stored 0..1 relative to the frame, so marks
 * stay on the same part of the artwork when the canvas is resized, and the
 * overlay only takes pointer events while "mark" mode is on — otherwise it
 * would swallow the preview's own interactions.
 *
 * All user text reaches the DOM through textContent (via dom.el children),
 * never innerHTML.
 */

import { el, clear } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { icon } from '../core/icons.js';
import { createStore, formatTime } from './notes.js';

const SEVERITIES = [
  { id: 'blocker', label: 'Blocker', badge: 'af-badge--danger' },
  { id: 'major', label: 'Major', badge: 'af-badge--warn' },
  { id: 'minor', label: 'Minor', badge: 'af-badge--info' },
];

const MIN_REGION = 0.015;
const FLASH_MS = 1400;

let panelSeq = 0;

function severityMeta(id) {
  return SEVERITIES.find((item) => item.id === id) || SEVERITIES[1];
}

function toast(kind, message) {
  bus.emit('toast', { kind, message });
}

function sceneLabel(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return String(value.name || '');
  return '';
}

export function mount(host, opts = {}) {
  if (!host) throw new TypeError('review panel needs a host element');

  const options = opts || {};
  const uid = 'af-review-' + (panelSeq += 1);
  let sceneName = sceneLabel(options.sceneName) || 'scene';
  let store = createStore({ sceneName });
  let time = 0;
  let draft = null;
  let markMode = false;
  let overlay = null;
  let overlayMarkLayer = null;
  let selectionEl = null;
  let dragOrigin = null;
  let dragRect = null;
  let hostPosition = null;
  let flashTimer = 0;
  let flashed = [];
  let revokeTimer = 0;

  const root = el('div', { class: 'af-review' });

  /* ------------------------------------------------------------- header */

  const countEl = el('span', { class: 'af-review__count af-badge', text: '0 notes' });
  const titleEl = el('h2', { class: 'af-review__title', text: 'Review' });
  const head = el('div', { class: 'af-review__head' }, titleEl, countEl);

  /* ----------------------------------------------------------- composer */

  const commentId = uid + '-comment';
  const severityId = uid + '-severity';
  const tagId = uid + '-tag';

  const commentInput = el('textarea', {
    id: commentId,
    class: 'af-review__comment',
    rows: '3',
    placeholder: 'What looks wrong at this moment?',
    'aria-label': 'Review comment',
  });

  const severitySelect = el(
    'select',
    { id: severityId, class: 'af-review__select' },
    SEVERITIES.map((item) =>
      el('option', { value: item.id, text: item.label, selected: item.id === 'major' })
    )
  );

  const tagInput = el('input', {
    id: tagId,
    class: 'af-review__tag',
    type: 'text',
    maxlength: '40',
    placeholder: 'e.g. timing',
    'aria-label': 'Review tag',
  });

  const statusEl = el('p', { class: 'af-review__status', 'aria-live': 'polite' });

  const clearRegionBtn = el(
    'button',
    {
      type: 'button',
      class: 'af-btn af-btn--ghost af-btn--sm af-review__clear-region',
      hidden: true,
      on: { click: () => setDraft(null) },
    },
    el('span', { text: 'Clear region' })
  );

  const addBtn = el(
    'button',
    {
      type: 'button',
      class: 'af-btn af-btn--primary af-review__add',
      on: { click: () => addNote() },
    },
    el('span', { class: 'af-btn__icon' }, icon('plus', 14)),
    el('span', { text: 'Add note at current time' })
  );

  const composer = el(
    'div',
    { class: 'af-review__composer' },
    el('label', { class: 'af-review__label', for: commentId, text: 'Comment' }),
    commentInput,
    el(
      'div',
      { class: 'af-review__fields' },
      el(
        'div',
        { class: 'af-review__field' },
        el('label', { class: 'af-review__label', for: severityId, text: 'Severity' }),
        severitySelect
      ),
      el(
        'div',
        { class: 'af-review__field' },
        el('label', { class: 'af-review__label', for: tagId, text: 'Tag' }),
        tagInput
      )
    ),
    statusEl,
    el('div', { class: 'af-review__composer-actions' }, addBtn, clearRegionBtn)
  );

  /* --------------------------------------------------------------- list */

  const listEl = el('ul', { class: 'af-review__list' });
  const emptyEl = el('p', {
    class: 'af-review__empty',
    text: 'No notes yet. Pause on a frame, describe what looks wrong, then add a note.',
  });

  /* ------------------------------------------------------- export actions */

  const copyBtn = el(
    'button',
    {
      type: 'button',
      class: 'af-btn af-btn--sm af-review__copy',
      on: { click: () => copyBrief() },
    },
    el('span', { class: 'af-btn__icon' }, icon('copy', 14)),
    el('span', { text: 'Copy agent brief' })
  );

  const downloadBtn = el(
    'button',
    {
      type: 'button',
      class: 'af-btn af-btn--sm af-review__download',
      on: { click: () => downloadBrief() },
    },
    el('span', { class: 'af-btn__icon' }, icon('download', 14)),
    el('span', { text: 'Download brief (.json)' })
  );

  const fallbackEl = el('textarea', {
    class: 'af-review__fallback',
    readonly: true,
    rows: '4',
    hidden: true,
    'aria-label': 'Agent brief (clipboard unavailable)',
  });

  const actions = el(
    'div',
    { class: 'af-review__actions' },
    copyBtn,
    downloadBtn,
    fallbackEl
  );

  root.append(head, composer, listEl, emptyEl, actions);
  host.appendChild(root);

  /* ------------------------------------------------------------ overlay */

  function markToggle() {
    return root.querySelector('.af-review__mark');
  }

  function setupOverlay() {
    const canvasHost = options.canvasHost;
    if (!canvasHost || typeof canvasHost.appendChild !== 'function' || overlay) return;
    // The overlay is absolutely positioned; give the host a containing block
    // only when it has none, and put the old value back on unmount.
    if (typeof getComputedStyle === 'function') {
      try {
        if (getComputedStyle(canvasHost).position === 'static') {
          hostPosition = canvasHost.style.position;
          canvasHost.style.position = 'relative';
        }
      } catch (err) {
        hostPosition = null;
      }
    }
    overlay = el('div', { class: 'af-review__overlay', 'aria-hidden': 'true' });
    overlayMarkLayer = el('div', { class: 'af-review__regions' });
    selectionEl = el('div', { class: 'af-review__selection', hidden: true });
    overlay.append(overlayMarkLayer, selectionEl);

    overlay.addEventListener('pointerdown', onPointerDown);
    overlay.addEventListener('pointermove', onPointerMove);
    overlay.addEventListener('pointerup', onPointerUp);
    overlay.addEventListener('pointercancel', onPointerUp);

    canvasHost.appendChild(overlay);

    const toggle = el(
      'button',
      {
        type: 'button',
        class: 'af-btn af-btn--ghost af-btn--sm af-review__mark',
        'aria-pressed': 'false',
        'aria-label': 'Mark a region on the preview frame',
        on: { click: () => setMarkMode(!markMode) },
      },
      el('span', { class: 'af-btn__icon' }, icon('fit', 14)),
      el('span', { class: 'af-review__mark-label', text: 'Mark region' })
    );
    head.appendChild(toggle);
  }

  function frameRect() {
    if (!overlay || typeof overlay.getBoundingClientRect !== 'function') return null;
    const box = overlay.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return box;
  }

  function pointerPoint(event, box) {
    return {
      x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
      y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
    };
  }

  function rectBetween(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  }

  function onPointerDown(event) {
    if (!markMode || event.button !== 0) return;
    const box = frameRect();
    if (!box) return;
    event.preventDefault();
    dragOrigin = pointerPoint(event, box);
    dragRect = null;
    if (typeof overlay.setPointerCapture === 'function') {
      try {
        overlay.setPointerCapture(event.pointerId);
      } catch (err) {
        // Pointer capture is a nicety; dragging still works without it.
      }
    }
    paintSelection();
  }

  function onPointerMove(event) {
    if (!dragOrigin) return;
    const box = frameRect();
    if (!box) return;
    dragRect = rectBetween(dragOrigin, pointerPoint(event, box));
    paintSelection();
  }

  function onPointerUp(event) {
    if (!dragOrigin) return;
    const box = frameRect();
    if (box) dragRect = rectBetween(dragOrigin, pointerPoint(event, box));
    dragOrigin = null;
    const rect = dragRect;
    dragRect = null;
    if (typeof overlay.releasePointerCapture === 'function' && event.pointerId != null) {
      try {
        overlay.releasePointerCapture(event.pointerId);
      } catch (err) {
        // Already released.
      }
    }
    // A tap without a drag means "no region", which also clears a stale one.
    setDraft(rect && rect.w >= MIN_REGION && rect.h >= MIN_REGION ? rect : null);
  }

  function setDraft(rect) {
    draft = rect;
    paintSelection();
    updateStatus();
  }

  function paintSelection() {
    if (!selectionEl) return;
    const rect = dragRect || draft;
    if (!rect || !(rect.w > 0) || !(rect.h > 0)) {
      selectionEl.hidden = true;
      return;
    }
    selectionEl.hidden = false;
    const pct = (value) => Math.round(value * 1000) / 10 + '%';
    selectionEl.style.left = pct(rect.x);
    selectionEl.style.top = pct(rect.y);
    selectionEl.style.width = pct(rect.w);
    selectionEl.style.height = pct(rect.h);
  }

  function setMarkMode(on) {
    markMode = Boolean(on);
    if (overlay) overlay.classList.toggle('af-review__overlay--mark', markMode);
    const toggle = markToggle();
    if (toggle) {
      toggle.setAttribute('aria-pressed', markMode ? 'true' : 'false');
      const label = toggle.querySelector('.af-review__mark-label');
      if (label) label.textContent = markMode ? 'Marking — drag on frame' : 'Mark region';
    }
    if (!markMode) {
      dragOrigin = null;
      dragRect = null;
      paintSelection();
    }
    updateStatus();
  }

  /* ------------------------------------------------------------ painting */

  function updateStatus() {
    if (!statusEl) return;
    const parts = ['At ' + formatTime(time)];
    if (draft) {
      parts.push(
        'region ' + Math.round(draft.w * 100) + '% × ' + Math.round(draft.h * 100) + '%'
      );
    } else if (markMode) {
      parts.push('drag on the frame to mark a region');
    } else {
      parts.push('whole frame');
    }
    statusEl.textContent = parts.join(' · ');
    clearRegionBtn.hidden = !draft;
  }

  function renderMarkers(notes) {
    if (!overlayMarkLayer) return;
    clear(overlayMarkLayer);
    for (const note of notes) {
      if (!(note.w > 0) || !(note.h > 0)) continue;
      const marker = el('div', {
        class: 'af-review__region af-review__region--' + note.severity,
        dataset: { noteId: note.id },
        title: note.comment.slice(0, 120),
      });
      marker.style.left = Math.round(note.x * 1000) / 10 + '%';
      marker.style.top = Math.round(note.y * 1000) / 10 + '%';
      marker.style.width = Math.round(note.w * 1000) / 10 + '%';
      marker.style.height = Math.round(note.h * 1000) / 10 + '%';
      overlayMarkLayer.appendChild(marker);
    }
  }

  function noteItem(note) {
    const meta = severityMeta(note.severity);
    const timeBtn = el(
      'button',
      {
        type: 'button',
        class: 'af-btn af-btn--ghost af-btn--sm af-review__time',
        'aria-label': 'Go to ' + formatTime(note.time) + ' for this note',
        on: { click: () => focusNote(note.id) },
      },
      el('span', { text: formatTime(note.time) })
    );
    const deleteBtn = el(
      'button',
      {
        type: 'button',
        class: 'af-btn af-btn--icon af-btn--sm af-review__delete',
        'aria-label': 'Delete note: ' + (note.comment || formatTime(note.time)),
        on: { click: () => deleteNote(note.id) },
      },
      el('span', { class: 'af-btn__icon' }, icon('trash', 14))
    );
    const row = el(
      'div',
      { class: 'af-review__note-head' },
      el('span', { class: 'af-badge ' + meta.badge, text: meta.label }),
      timeBtn,
      note.tag ? el('span', { class: 'af-review__tag-chip', text: note.tag }) : null,
      deleteBtn
    );
    return el(
      'li',
      { class: 'af-review__note af-review__note--' + note.severity, dataset: { noteId: note.id } },
      row,
      el('p', { class: 'af-review__note-text', text: note.comment || '(no comment)' }),
      note.w > 0 && note.h > 0
        ? el('span', {
          class: 'af-review__note-region',
          text: 'region ' + Math.round(note.w * 100) + '% × ' + Math.round(note.h * 100) + '%',
        })
        : null
    );
  }

  function render() {
    const notes = store.list();
    const tally = store.counts();
    countEl.textContent =
      tally.total + (tally.total === 1 ? ' note' : ' notes') +
      (tally.blocker ? ' · ' + tally.blocker + ' blocker' : '');
    clear(listEl);
    for (const note of notes) listEl.appendChild(noteItem(note));
    emptyEl.hidden = notes.length > 0;
    listEl.hidden = notes.length === 0;
    copyBtn.disabled = notes.length === 0;
    downloadBtn.disabled = notes.length === 0;
    renderMarkers(notes);
  }

  /* -------------------------------------------------------------- actions */

  function addNote() {
    const comment = commentInput.value.trim();
    if (!comment) {
      toast('warn', 'Add a comment before saving the note.');
      commentInput.focus();
      return;
    }
    const note = store.add({
      time,
      comment,
      severity: severitySelect.value,
      tag: tagInput.value,
      x: draft ? draft.x : 0,
      y: draft ? draft.y : 0,
      w: draft ? draft.w : 0,
      h: draft ? draft.h : 0,
    });
    if (!note) {
      toast('danger', 'Could not save that note.');
      return;
    }
    commentInput.value = '';
    setDraft(null);
    render();
    if (!store.isPersistent()) {
      toast('info', 'Browser storage is unavailable — notes stay in this tab only.');
    }
    bus.emit('review:note', { scene: sceneName, note });
  }

  function deleteNote(id) {
    if (!store.remove(id)) return;
    const focused = listEl.querySelector('[data-note-id]:focus');
    render();
    // Deleting the focused row must not strand keyboard focus on a dead node.
    if (focused) commentInput.focus();
  }

  function clearFlash() {
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = 0;
    if (!flashed.length) return;
    for (const node of flashed) node.classList.remove('af-review__flash');
    flashed = [];
  }

  function flash(note) {
    if (!note) return;
    // Clear the previous pulse first, otherwise a fast second click leaves the
    // first row outlined for good.
    clearFlash();
    const item = listEl.querySelector('[data-note-id="' + note.id + '"]');
    const marker = overlayMarkLayer
      ? overlayMarkLayer.querySelector('[data-note-id="' + note.id + '"]')
      : null;
    for (const node of [item, marker]) {
      if (!node) continue;
      node.classList.add('af-review__flash');
      flashed.push(node);
    }
    if (item && typeof item.scrollIntoView === 'function') {
      item.scrollIntoView({ block: 'nearest' });
    }
    flashTimer = setTimeout(() => {
      flashTimer = 0;
      const nodes = flashed;
      flashed = [];
      for (const node of nodes) node.classList.remove('af-review__flash');
    }, FLASH_MS);
  }

  function focusNote(id) {
    const note = store.list().find((item) => item.id === id);
    if (!note) return false;
    if (typeof options.onSeek === 'function') {
      options.onSeek(note.time);
    }
    flash(note);
    return true;
  }

  function briefPayload(brief) {
    return { scene: sceneName, count: store.list().length, brief };
  }

  function showFallback(brief) {
    fallbackEl.value = brief;
    fallbackEl.hidden = false;
    fallbackEl.focus();
    if (typeof fallbackEl.select === 'function') fallbackEl.select();
  }

  function hideFallback() {
    fallbackEl.hidden = true;
    fallbackEl.value = '';
  }

  function legacyCopy(text) {
    // Only reached when the async clipboard API is missing or refused; this is
    // the last honest attempt before asking the user to copy by hand.
    let field = null;
    try {
      field = el('textarea', { class: 'af-review__copy-sink', readonly: true });
      field.value = text;
      document.body.appendChild(field);
      field.select();
      const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      field.remove();
      return Boolean(ok);
    } catch (err) {
      if (field && field.parentNode) field.remove();
      return false;
    }
  }

  function copyBrief() {
    const brief = store.toAgentBrief();
    bus.emit('review:brief', briefPayload(brief));
    const succeed = () => {
      hideFallback();
      toast('ok', 'Agent brief copied to the clipboard.');
    };
    const fallback = () => {
      if (legacyCopy(brief)) succeed();
      else {
        showFallback(brief);
        toast('warn', 'Clipboard is blocked — the brief is selected below, copy it with your keyboard shortcut.');
      }
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard
      && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(brief).then(succeed).catch(fallback);
    } else {
      fallback();
    }
  }

  function briefFilename() {
    const slug = sceneName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (slug || 'scene') + '-review-brief.json';
  }

  function downloadBrief() {
    const brief = store.toAgentBrief();
    bus.emit('review:brief', briefPayload(brief));
    let url = '';
    try {
      const blob = new Blob([brief], { type: 'application/json' });
      url = URL.createObjectURL(blob);
      const link = el('a', { href: url, download: briefFilename() });
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (revokeTimer) clearTimeout(revokeTimer);
      revokeTimer = setTimeout(() => {
        URL.revokeObjectURL(url);
        revokeTimer = 0;
      }, 1000);
      toast('ok', 'Brief downloaded as ' + briefFilename() + '.');
    } catch (err) {
      if (url) URL.revokeObjectURL(url);
      showFallback(brief);
      toast('danger', 'Download failed — the brief is selected below so you can copy it.');
    }
  }

  /* --------------------------------------------------------------- public */

  function setScene(scene) {
    const name = sceneLabel(scene);
    if (!name || name === sceneName) return;
    sceneName = name;
    store = createStore({ sceneName });
    setDraft(null);
    render();
    updateStatus();
  }

  function setTime(value) {
    const n = Number(value);
    time = Number.isFinite(n) && n > 0 ? n : 0;
    updateStatus();
  }

  function exportBrief() {
    return store.toAgentBrief();
  }

  function unmount() {
    clearFlash();
    if (revokeTimer) clearTimeout(revokeTimer);
    revokeTimer = 0;
    if (overlay) {
      overlay.removeEventListener('pointerdown', onPointerDown);
      overlay.removeEventListener('pointermove', onPointerMove);
      overlay.removeEventListener('pointerup', onPointerUp);
      overlay.removeEventListener('pointercancel', onPointerUp);
      overlay.remove();
      overlay = null;
      overlayMarkLayer = null;
      selectionEl = null;
    }
    if (hostPosition !== null && options.canvasHost) {
      options.canvasHost.style.position = hostPosition;
      hostPosition = null;
    }
    root.remove();
  }

  setupOverlay();
  render();
  updateStatus();

  return {
    unmount,
    setScene,
    setTime,
    getNotes: () => store.list(),
    exportBrief,
    focusNote,
  };
}
