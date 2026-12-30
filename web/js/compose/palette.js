/* Compose palette: the block list a user drags onto the graph canvas. Group layout
   comes from TOOLBAR_GROUPS in node-types.js; this module only renders and filters it,
   and reports additions on the bus so the stage owns placement. */

import { bus } from '../core/bus.js';
import { clear, el, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { mount as mountEmpty } from '../ui/empty.js';
import { NODE_TYPES, TOOLBAR_GROUPS, getType } from './node-types.js';

const HINT = 'Drag a block onto the canvas, or click it (or press Enter) to add it at the centre.';
const SEARCH_LABEL = 'Filter blocks by name, type, description or parameter';

/* node-types.js only promises the export name, so accept the plausible catalog shapes
   (type strings or full definitions, "types"/"items"/"nodes" keys) instead of guessing. */
function resolveType(type) {
  try {
    const found = typeof getType === 'function' ? getType(type) : null;
    if (found) return found;
  } catch (err) {
    console.warn('palette: unknown node type "' + type + '"', err);
  }
  return (NODE_TYPES && NODE_TYPES[type]) || { type };
}

function entryList(group) {
  const raw = group.types || group.items || group.nodes || group.blocks || [];
  if (!Array.isArray(raw)) return [];
  const entries = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      entries.push({ ...resolveType(entry), type: entry });
      continue;
    }
    if (!entry || !entry.type) continue;
    const type = String(entry.type);
    entries.push({ ...resolveType(type), ...entry, type });
  }
  return entries;
}

function collectGroups() {
  const raw = TOOLBAR_GROUPS;
  let list = [];
  if (Array.isArray(raw)) list = raw.map((group) => (typeof group === 'string' ? { label: group, types: [group] } : group || {}));
  else if (raw && typeof raw === 'object') {
    list = Object.entries(raw).map(([key, value]) => (Array.isArray(value)
      ? { id: key, label: key, types: value }
      : { id: key, ...(value || {}) }));
  }
  return list
    .map((group, index) => {
      const entries = entryList(group);
      return {
        id: String(group.id || group.label || 'group-' + index),
        label: String(group.label || group.title || group.name || group.id || 'Blocks'),
        description: group.description ? String(group.description) : '',
        entries,
      };
    })
    .filter((group) => group.entries.length > 0);
}

function haystack(def) {
  const parts = [def.label, def.type, def.description];
  const params = def.params && typeof def.params === 'object' ? def.params : {};
  for (const [name, param] of Object.entries(params)) {
    parts.push(name);
    if (param && param.label) parts.push(param.label);
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
}

function matches(def, terms) {
  if (terms.length === 0) return true;
  const text = haystack(def);
  return terms.every((term) => text.includes(term));
}

export function mount(target, opts = {}) {
  if (!target) throw new Error('palette.mount needs an element');
  const options = opts || {};
  const groups = collectGroups();
  const disposers = [];
  let groupSeq = 0;
  let query = '';

  function add(type) {
    bus.emit('palette:add', { type });
    if (typeof options.onAdd === 'function') options.onAdd({ type });
  }

  function buildItem(def) {
    const label = def.label ? String(def.label) : def.type;
    const tip = label + ' — ' + (def.description ? String(def.description) : HINT);
    const button = el('button', {
      class: 'af-palette__item',
      type: 'button',
      draggable: 'true',
      title: tip,
      dataset: { type: def.type },
      on: {
        // A native button already turns Enter and Space into a click, so one handler
        // covers pointer and keyboard without risking a double add.
        click: () => add(def.type),
        dragstart: (event) => {
          if (!event.dataTransfer) return;
          event.dataTransfer.setData('text/plain', def.type);
          event.dataTransfer.effectAllowed = 'copy';
        },
      },
    },
    el('span', { class: 'af-palette__name', text: label }),
    el('span', { class: 'af-palette__type af-mono', text: def.type }));
    return el('li', { class: 'af-palette__cell' }, button);
  }

  function buildGroup(group) {
    groupSeq += 1;
    const headingId = 'af-palette-group-' + groupSeq;
    const count = group.entries.length;
    const description = group.description
      || count + (count === 1 ? ' block' : ' blocks');
    const section = el('section', {
      class: 'af-palette__group',
      'aria-labelledby': headingId,
    },
    el('h3', { class: 'af-palette__group-title', id: headingId, text: group.label }),
    el('p', { class: 'af-palette__group-desc', text: description }));
    const listEl = el('ul', { class: 'af-palette__list' });
    for (const def of group.entries) listEl.append(buildItem(def));
    section.append(listEl);
    return section;
  }

  const input = el('input', {
    class: 'af-input af-palette__search',
    type: 'search',
    placeholder: 'Filter blocks',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': SEARCH_LABEL,
  });

  const body = el('div', { class: 'af-palette__body' });
  const emptyBox = el('div', { class: 'af-palette__empty' });
  const emptyState = mountEmpty(emptyBox, {
    icon: icon('blocks', 20),
    title: 'No blocks match',
    message: 'Try a different word, or clear the filter to see every block again.',
  });
  emptyBox.hidden = true;

  const rootEl = el('div', { class: 'af-palette' },
    el('div', { class: 'af-palette__head' },
      input,
      el('p', { class: 'af-hint', text: HINT })),
    body,
    emptyBox);

  function apply() {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    clear(body);
    let shown = 0;
    for (const group of groups) {
      const matchesGroup = group.entries.filter((def) => matches(def, terms));
      if (matchesGroup.length === 0) continue;
      shown += matchesGroup.length;
      body.append(buildGroup({ ...group, entries: matchesGroup }));
    }
    body.hidden = shown === 0;
    emptyBox.hidden = shown > 0;
  }

  function setFilter(text) {
    query = text == null ? '' : String(text);
    input.value = query;
    apply();
  }

  disposers.push(on(input, 'input', () => {
    query = input.value;
    apply();
  }));

  apply();
  clear(target);
  target.append(rootEl);

  return {
    unmount() {
      for (const dispose of disposers) dispose();
      disposers.length = 0;
      emptyState.unmount();
      rootEl.remove();
    },
    setFilter,
  };
}
