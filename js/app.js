/* Studio shell: routing, stage mounting, server status. Owned by the core. */

import { bus } from './core/bus.js';
import { api, ApiError, apiMode } from './core/api.js';
import { el, qs, clear } from './core/dom.js';
import { getState, setState, subscribe } from './core/store.js';

const ROUTES = [
  { id: 'compose', label: 'Compose', hint: 'Blocks and motion', mod: './compose/stage.js' },
  { id: 'code', label: 'Code', hint: 'Clients in 24 languages', mod: './code/stage.js' },
  { id: 'render', label: 'Render', hint: 'Advanced export', mod: './render/stage.js' },
  { id: 'agent', label: 'Agent', hint: 'Machine-readable control centre', mod: './agent/panel.js' },
];

const stages = new Map();
let activeRoute = null;
let statusTimer = 0;

function routeFromHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').split('?')[0];
  return ROUTES.some((r) => r.id === raw) ? raw : 'compose';
}

function buildNav() {
  const nav = qs('#stage-nav');
  clear(nav);
  for (const route of ROUTES) {
    const btn = el('button', {
      type: 'button',
      class: 'stage-nav__btn',
      dataset: { route: route.id },
      title: route.hint,
      'aria-current': 'false',
      on: { click: () => navigate(route.id) },
    }, el('span', { class: 'stage-nav__label', text: route.label }));
    nav.appendChild(btn);
  }
}

function syncNav(route) {
  for (const btn of document.querySelectorAll('.stage-nav__btn')) {
    const on = btn.dataset.route === route;
    btn.classList.toggle('stage-nav__btn--active', on);
    btn.setAttribute('aria-current', on ? 'page' : 'false');
  }
}

async function mountStage(route) {
  const section = qs('#stage-' + route);
  if (!section) return null;
  if (stages.has(route)) return stages.get(route);

  section.replaceChildren();
  const loading = el('div', { class: 'stage-loading' },
    el('span', { class: 'stage-loading__spinner', 'aria-hidden': 'true' }),
    el('span', { text: 'Loading ' + route + ' stage…' }));
  section.appendChild(loading);

  const entry = ROUTES.find((r) => r.id === route);
  try {
    const mod = await import(entry.mod);
    if (typeof mod.mount !== 'function') {
      throw new Error(entry.mod + ' does not export mount()');
    }
    section.replaceChildren();
    const handle = mod.mount(section) || {};
    const record = {
      unmount: typeof handle.unmount === 'function' ? handle.unmount : () => {},
    };
    stages.set(route, record);
    return record;
  } catch (err) {
    console.warn('stage "' + route + '" failed to load', err);
    section.replaceChildren(el('div', { class: 'stage-error', role: 'alert' },
      el('h2', { class: 'stage-error__title', text: 'This stage could not start' }),
      el('p', { class: 'stage-error__msg', text: err && err.message ? err.message : String(err) }),
      el('button', {
        type: 'button',
        class: 'af-btn',
        text: 'Retry',
        on: { click: () => { stages.delete(route); mountStage(route); } },
      })));
    return null;
  }
}

async function navigate(route, opts = {}) {
  const next = ROUTES.some((r) => r.id === route) ? route : 'compose';
  if (next === activeRoute && !opts.force) return;
  const previous = activeRoute;
  activeRoute = next;

  if (!opts.fromHash) {
    const hash = '#/' + next;
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
  }

  if (previous && stages.has(previous)) {
    try {
      stages.get(previous).unmount();
    } catch (err) {
      console.warn('unmount failed for ' + previous, err);
    }
    stages.delete(previous);
    const oldSection = qs('#stage-' + previous);
    if (oldSection) oldSection.replaceChildren();
  }

  for (const r of ROUTES) {
    const section = qs('#stage-' + r.id);
    if (section) section.hidden = r.id !== next;
  }

  document.body.dataset.route = next;
  setState({ route: next });
  syncNav(next);
  bus.emit('route:change', next);
  await mountStage(next);
}

function setServerStatus(online, detail, mode) {
  const node = qs('#server-status');
  if (!node) return;
  const local = mode === 'local';
  node.classList.toggle('server-status--online', !!online);
  node.classList.toggle('server-status--local', local);
  node.classList.toggle('server-status--offline', !online);
  const text = node.querySelector('.server-status__text');
  if (text) text.textContent = detail;
  if (local) {
    node.title = 'No AnimForge server is reachable, so rendering runs in this browser. WebM video, PNG frames and PNG stills work here; MP4, GIF and APNG need `animforge web` running locally.';
  } else {
    node.title = online ? 'AnimForge API reachable' : 'AnimForge API not reachable — start it with: animforge web';
  }
}

async function refreshServer() {
  try {
    const health = await api.health();
    /* The studio works with no server: health reports mode "local" when the browser
       engine is serving requests. That is a normal, working state, not an error. */
    const local = apiMode() === 'local' || (health && health.mode === 'local');
    const version = health && health.version ? String(health.version) : '';
    setState({ server: { ...getState().server, online: true, mode: local ? 'local' : 'server', version } });
    if (local) {
      setServerStatus(true, 'Browser engine', 'local');
    } else {
      setServerStatus(true, version ? 'API ' + version : 'API online');
    }
    bus.emit('server:status', getState().server);
  } catch (err) {
    const offline = err instanceof ApiError && err.status ? 'API error' : 'API offline';
    setState({ server: { ...getState().server, online: false, mode: 'offline' } });
    setServerStatus(false, offline);
    bus.emit('server:status', getState().server);
  }
}

function installShortcuts() {
  window.addEventListener('keydown', (evt) => {
    if (evt.defaultPrevented) return;
    const target = evt.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
      || target.tagName === 'SELECT' || target.isContentEditable);
    if (typing || evt.metaKey || evt.ctrlKey || evt.altKey) return;
    const index = ['1', '2', '3', '4'].indexOf(evt.key);
    if (index >= 0) {
      evt.preventDefault();
      navigate(ROUTES[index].id);
    }
  });
}

function boot() {
  buildNav();
  installShortcuts();

  window.addEventListener('hashchange', () => navigate(routeFromHash(), { fromHash: true }));

  // Keep the stage in sync when something else changes the route in state.
  subscribe((state, patch) => {
    if (patch && patch.route && state.route !== activeRoute) navigate(state.route);
  });

  navigate(routeFromHash(), { fromHash: true });
  refreshServer();
  statusTimer = window.setInterval(refreshServer, 15000);
  window.addEventListener('beforeunload', () => window.clearInterval(statusTimer));
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
