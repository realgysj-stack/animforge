/* Code stage toolbar: mode switch, language picker and output actions.
   It performs no work itself — every action is a bus event the stage handles. */

import { el, on } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { icon } from '../core/icons.js';
import { install as installKeys } from '../core/keys.js';
import { API_BASE } from '../core/api.js';
import * as tabs from '../ui/tabs.js';
import * as menu from '../ui/menu.js';
import { attach as attachTooltip, detach as detachTooltip } from '../ui/tooltip.js';
import { LANGUAGES } from './registry.js';

const MODES = [
  { id: 'client', label: 'Client' },
  { id: 'snippet', label: 'Snippet' },
  { id: 'scene', label: 'Scene' },
];

const MODE_IDS = new Set(MODES.map((entry) => entry.id));
const DEFAULT_LANG = 'python';
const SCENE_MODE = 'scene';
const ENDPOINT = `POST ${API_BASE}/render`;

function iconSlot(name) {
  return el('span', { class: 'af-btn__icon' }, icon(name, 16));
}

export function mount(host) {
  if (!host) throw new Error('code toolbar requires a host element');

  const languages = Array.isArray(LANGUAGES) ? LANGUAGES : [];
  const firstId = languages.length ? String(languages[0].id) : '';

  let mode = 'client';
  let langId = languages.some((entry) => String(entry.id) === DEFAULT_LANG) ? DEFAULT_LANG : firstId;
  let menuQuery = '';
  let menuApi = null;
  let searchInput = null;
  let anchor = { x: 0, y: 0 };
  const tooltips = [];

  const root = el('div', { class: 'af-toolbar' });
  host.appendChild(root);

  function labelFor(id) {
    const key = String(id);
    const found = languages.find((entry) => String(entry.id) === key);
    return found ? String(found.label) : key;
  }

  function addTooltip(target, text) {
    attachTooltip(target, text);
    tooltips.push(target);
  }

  /* ------------------------------------------------------------ mode tabs */

  const modeHost = el('div', { class: 'af-toolbar__group' });
  root.appendChild(modeHost);

  const tabsApi = tabs.mount(modeHost, {
    tabs: MODES,
    value: mode,
    onChange(id) {
      // tabs.js already shows the new tab, so only the dependent buttons move.
      applyMode(id, true, false);
    },
  });

  /* ----------------------------------------------------------- language UI */

  const langHost = el('div', { class: 'af-code__lang-menu' });
  const langName = el('span', { class: 'af-code__lang-name', text: labelFor(langId) });
  const langButton = el(
    'button',
    {
      class: 'af-btn af-btn--sm af-code__lang',
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-label': `Language: ${labelFor(langId)}`,
      on: { click: toggleLanguageMenu },
    },
    iconSlot('code'),
    langName,
    iconSlot('chevron-down')
  );
  if (!languages.length) {
    langButton.disabled = true;
    langName.textContent = 'No languages';
  }
  addTooltip(langButton, 'Generated language');

  const langGroup = el('div', { class: 'af-toolbar__group' }, langButton, langHost);
  root.appendChild(langGroup);

  /* ------------------------------------------------------------- endpoint */

  const endpointGroup = el(
    'div',
    { class: 'af-toolbar__group' },
    el(
      'span',
      { class: 'af-hint af-code__endpoint' },
      'Targets ',
      el('span', { class: 'af-mono', text: ENDPOINT })
    )
  );
  root.appendChild(endpointGroup);

  root.appendChild(el('div', { class: 'af-toolbar__spacer' }));

  /* --------------------------------------------------------------- actions */

  function actionButton(name, label, tooltip, onClick) {
    const button = el(
      'button',
      {
        class: 'af-btn af-btn--ghost af-btn--icon',
        type: 'button',
        'aria-label': label,
        on: { click: onClick },
      },
      iconSlot(name)
    );
    addTooltip(button, tooltip);
    return button;
  }

  const formatButton = actionButton('code', 'Format JSON', 'Format JSON (Scene mode)', () => {
    bus.emit('code:format');
  });
  const copyButton = actionButton('copy', 'Copy code', 'Copy code to clipboard', () => {
    bus.emit('code:copy');
  });
  const downloadButton = actionButton('download', 'Download code', 'Download code (mod+Enter)', () => {
    bus.emit('code:download');
  });

  const actions = el('div', { class: 'af-toolbar__group' }, formatButton, copyButton, downloadButton);
  root.appendChild(actions);

  /* ----------------------------------------------------------- menu logic */

  function languageItems(query) {
    const needle = query.trim().toLowerCase();
    const matches = languages.filter((entry) => {
      if (!needle) return true;
      return [entry.id, entry.label, entry.ext, entry.family].some(
        (value) => value != null && String(value).toLowerCase().includes(needle)
      );
    });
    if (!matches.length) return [{ label: 'No language matches', disabled: true }];
    return matches.map((entry) => ({ label: String(entry.label), langId: String(entry.id) }));
  }

  function enabledMenuItems() {
    return Array.from(langHost.querySelectorAll('.af-menu__item')).filter(
      (node) => node.getAttribute('aria-disabled') !== 'true'
    );
  }

  function pickLanguage(item) {
    if (!item || item.langId == null) return;
    setExpanded(false);
    applyLang(item.langId, true);
  }

  function buildMenu() {
    if (menuApi) menuApi.unmount();
    menuApi = menu.mount(langHost, {
      items: languageItems(menuQuery),
      onSelect: pickLanguage,
    });
    const panel = langHost.querySelector('.af-menu');
    if (!panel) return;
    searchInput = el('input', {
      type: 'search',
      class: 'af-input af-code__lang-search',
      'aria-label': 'Search languages',
      placeholder: 'Search languages',
      autocomplete: 'off',
      spellcheck: 'false',
      value: menuQuery,
      style: { width: '100%' },
      on: { input: handleSearchInput, keydown: handleSearchKeydown },
    });
    // menu.js has no slot for a filter field, so it rides inside the panel;
    // that keeps outside-click and Escape handling working untouched.
    panel.insertBefore(searchInput, panel.firstChild);
  }

  function openMenuAt(x, y) {
    buildMenu();
    menuApi.open(x, y);
    focusSearch();
  }

  function focusSearch() {
    if (!searchInput) return;
    searchInput.focus();
    const end = searchInput.value.length;
    if (typeof searchInput.setSelectionRange === 'function') {
      searchInput.setSelectionRange(end, end);
    }
  }

  function handleSearchInput(event) {
    menuQuery = event.target.value;
    if (!menuApi) return;
    // Rebuild keeps the item list in sync; the panel is reopened at the same
    // anchor so filtering does not move it around.
    openMenuAt(anchor.x, anchor.y);
  }

  function handleSearchKeydown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const items = enabledMenuItems();
      if (!items.length) return;
      const target = event.key === 'ArrowDown' ? items[0] : items[items.length - 1];
      target.focus();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const first = enabledMenuItems()[0];
      if (first) first.click();
    }
  }

  function setExpanded(open) {
    langButton.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function toggleLanguageMenu() {
    if (!languages.length) return;
    if (langButton.getAttribute('aria-expanded') === 'true') {
      if (menuApi) menuApi.close();
      setExpanded(false);
      return;
    }
    const rect = langButton.getBoundingClientRect();
    anchor = { x: rect.left, y: rect.bottom + 4 };
    menuQuery = '';
    setExpanded(true);
    openMenuAt(anchor.x, anchor.y);
  }

  // menu.js closes itself on an outside press or Escape, so the trigger's
  // aria-expanded has to be reset from the same two gestures.
  const offOutside = on(
    document,
    'pointerdown',
    (event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (langButton.contains(target) || langHost.contains(target)) return;
      setExpanded(false);
    },
    true
  );

  const offEscape = on(
    document,
    'keydown',
    (event) => {
      if (event.key === 'Escape') setExpanded(false);
    },
    true
  );

  /* --------------------------------------------------------- state syncing */

  function syncModeUi(withTabs) {
    if (withTabs) tabsApi.setValue(mode);
    const sceneOnly = mode === SCENE_MODE;
    formatButton.disabled = !sceneOnly;
    if (sceneOnly) formatButton.removeAttribute('aria-disabled');
    else formatButton.setAttribute('aria-disabled', 'true');
  }

  function applyMode(id, emit, withTabs) {
    const next = String(id);
    if (!MODE_IDS.has(next)) return;
    mode = next;
    syncModeUi(withTabs === undefined ? true : withTabs);
    if (emit) bus.emit('code:mode', { mode });
  }

  function applyLang(id, emit) {
    if (id == null) return;
    const next = String(id);
    if (!next) return;
    langId = next;
    langName.textContent = labelFor(next);
    langButton.setAttribute('aria-label', `Language: ${labelFor(next)}`);
    if (emit) bus.emit('code:lang', { id: next });
  }

  /* ------------------------------------------------------------- keyboard */

  const keys = installKeys({
    'mod+enter': () => {
      bus.emit('code:download');
    },
  });

  syncModeUi();

  return {
    unmount() {
      keys.uninstall();
      offOutside();
      offEscape();
      if (menuApi) menuApi.unmount();
      menuApi = null;
      searchInput = null;
      tabsApi.unmount();
      for (const target of tooltips) detachTooltip(target);
      tooltips.length = 0;
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    setLang(id) {
      applyLang(id, false);
    },
    setMode(next) {
      applyMode(next, false);
    },
  };
}
