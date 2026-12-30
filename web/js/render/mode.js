/* Where render work happens: the AnimForge API or this browser. The API client
   exposes apiMode() once the in-browser engine exists; a studio that never got a
   probe result still has store.server.online, so both are consulted rather than
   guessing from a failed request. */

import * as apiModule from '../core/api.js';

/* 'server' | 'local' | 'probing', or null when this build has no probe at all.
   Null is deliberately distinct from 'probing': the panels only claim an
   in-browser engine when something actually says so. */
export function currentMode() {
  try {
    if (typeof apiModule.apiMode === 'function') {
      const mode = apiModule.apiMode();
      if (mode === 'server' || mode === 'local' || mode === 'probing') return mode;
    }
  } catch (err) {
    console.warn('render: reading the API mode failed', err);
  }
  return null;
}

export function isLocal() {
  return currentMode() === 'local';
}

/* Static hosting answers unknown routes with 404 HTML, so a status-less failure,
   a network TypeError or a 404/501-style answer means "no server to ask" rather
   than an API that answered with a real verdict. 0 covers responses with no
   status at all (a synthetic ApiError). */
const NO_SERVER_STATUS = [0, 404, 405, 501, 502, 503];

export function looksOffline(error) {
  if (!error) return true;
  if (error.name === 'TypeError') return true;
  const status = Number(error.status);
  return Number.isFinite(status) && NO_SERVER_STATUS.indexOf(status) !== -1;
}
