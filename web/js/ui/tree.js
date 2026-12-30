/* Hierarchical tree with roving selection. Expansion and selection are tracked by
   item id so setItems() can re-render without losing where the user was. */

import { el, clear, on } from '../core/dom.js';

const ITEM_SEL = '.af-tree__item';
const SELECTED_CLASS = 'af-tree__item--selected';
const EXPANDED_CLASS = 'af-tree__item--expanded';

export function mount(root, opts = {}) {
  const state = {
    items: [],
    onSelect: typeof opts.onSelect === 'function' ? opts.onSelect : null,
    expanded: new Set(Array.isArray(opts.expanded) ? opts.expanded.map(String) : []),
    selectedId: opts.selectedId == null ? null : String(opts.selectedId),
    entries: new Map()
  };

  const tree = el('ul', {
    class: 'af-tree',
    role: 'tree',
    'aria-multiselectable': 'false'
  });
  root.appendChild(tree);

  function childList(item) {
    return Array.isArray(item.children) && item.children.length ? item.children : null;
  }

  function buildItem(item, depth, parentId) {
    const id = String(item.id);
    const children = childList(item);
    const open = state.expanded.has(id);
    const li = el('li', {
      class: 'af-tree__item',
      role: 'treeitem',
      'aria-level': String(depth + 1),
      'aria-selected': 'false',
      dataset: { id }
    });

    let toggle = null;
    if (children) {
      toggle = el('button', {
        class: 'af-tree__toggle',
        type: 'button',
        tabindex: '-1',
        'aria-expanded': open ? 'true' : 'false',
        'aria-label': `Toggle ${String(item.label ?? id)}`
      }, el('span', { class: 'af-tree__caret', 'aria-hidden': 'true' }));
      li.setAttribute('aria-expanded', open ? 'true' : 'false');
      li.appendChild(toggle);
    }

    const label = el('button', {
      class: 'af-tree__label',
      type: 'button',
      tabindex: '-1'
    }, String(item.label ?? id));
    if (typeof item.meta === 'string' && item.meta) label.setAttribute('title', item.meta);
    li.appendChild(label);

    let badge = null;
    if (item.badge != null && item.badge !== '') {
      badge = el('span', { class: 'af-tree__badge' }, String(item.badge));
      li.appendChild(badge);
    }

    let childrenUl = null;
    if (children) {
      childrenUl = el('ul', {
        class: 'af-tree__list',
        role: 'group',
        hidden: !open
      });
      li.appendChild(childrenUl);
    }

    const entry = { item, id, li, label, toggle, badge, childrenUl, parentId, depth };
    state.entries.set(id, entry);

    label.addEventListener('click', () => {
      select(id, true);
      label.focus();
    });
    if (toggle) {
      toggle.addEventListener('click', (event) => {
        // Keep the row's selection intact when the caret is used.
        event.stopPropagation();
        setExpanded(id, !state.expanded.has(id));
      });
    }

    if (children && childrenUl) {
      for (const child of children) {
        childrenUl.appendChild(buildItem(child, depth + 1, id));
      }
    }

    return li;
  }

  function render() {
    clear(tree);
    state.entries.clear();
    for (const item of state.items) {
      if (item == null) continue;
      tree.appendChild(buildItem(item, 0, null));
    }
    syncSelected();
    updateTabStops();
  }

  function syncSelected() {
    for (const [id, entry] of state.entries) {
      const on_ = id === state.selectedId;
      entry.li.classList.toggle(SELECTED_CLASS, on_);
      entry.li.setAttribute('aria-selected', on_ ? 'true' : 'false');
    }
  }

  function activeId() {
    if (state.selectedId && state.entries.has(state.selectedId)) return state.selectedId;
    const first = state.entries.keys().next();
    return first.done ? null : first.value;
  }

  function updateTabStops() {
    const id = activeId();
    for (const [key, entry] of state.entries) {
      entry.label.tabIndex = key === id ? 0 : -1;
      if (entry.toggle) entry.toggle.tabIndex = -1;
    }
  }

  function select(id, notify) {
    const entry = state.entries.get(id);
    if (!entry) return;
    state.selectedId = id;
    syncSelected();
    updateTabStops();
    if (notify && state.onSelect) state.onSelect(entry.item);
  }

  function setExpanded(id, value) {
    const entry = state.entries.get(id);
    if (!entry || !entry.childrenUl) return;
    if (value) state.expanded.add(id);
    else state.expanded.delete(id);
    entry.childrenUl.hidden = !value;
    entry.li.classList.toggle(EXPANDED_CLASS, value);
    entry.li.setAttribute('aria-expanded', value ? 'true' : 'false');
    if (entry.toggle) entry.toggle.setAttribute('aria-expanded', value ? 'true' : 'false');
  }

  // Depth-first walk of what is actually on screen, used for arrow navigation.
  function visibleEntries() {
    const out = [];
    const walk = (list) => {
      for (const li of Array.from(list.children)) {
        const entry = state.entries.get(li.dataset.id);
        if (!entry) continue;
        out.push(entry);
        if (entry.childrenUl && !entry.childrenUl.hidden) walk(entry.childrenUl);
      }
    };
    walk(tree);
    return out;
  }

  function moveTo(entry) {
    if (!entry) return;
    select(entry.id, true);
    entry.label.focus();
  }

  function entryFor(node) {
    const li = node instanceof Element ? node.closest(ITEM_SEL) : null;
    if (!li || !tree.contains(li)) return null;
    return state.entries.get(li.dataset.id) || null;
  }

  function onKeyDown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key;
    if (!key || key === 'Tab') return;

    const list = visibleEntries();
    if (!list.length) return;
    const current = entryFor(event.target);
    const index = current ? list.indexOf(current) : -1;

    switch (key) {
      case 'ArrowDown': {
        event.preventDefault();
        moveTo(list[Math.min(index + 1, list.length - 1)] || list[0]);
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        moveTo(list[Math.max(index - 1, 0)]);
        break;
      }
      case 'Home': {
        event.preventDefault();
        moveTo(list[0]);
        break;
      }
      case 'End': {
        event.preventDefault();
        moveTo(list[list.length - 1]);
        break;
      }
      case 'ArrowRight': {
        if (!current) return;
        event.preventDefault();
        if (current.childrenUl) {
          if (!state.expanded.has(current.id)) setExpanded(current.id, true);
          else {
            const first = current.childrenUl.querySelector(ITEM_SEL);
            const child = first ? state.entries.get(first.dataset.id) : null;
            if (child) moveTo(child);
          }
        }
        break;
      }
      case 'ArrowLeft': {
        if (!current) return;
        event.preventDefault();
        if (current.childrenUl && state.expanded.has(current.id)) setExpanded(current.id, false);
        else if (current.parentId) moveTo(state.entries.get(current.parentId));
        break;
      }
      case 'Enter': {
        if (!current) return;
        event.preventDefault();
        select(current.id, true);
        break;
      }
      default:
    }
  }

  const offKey = on(tree, 'keydown', onKeyDown);

  function setItems(items) {
    state.items = Array.isArray(items) ? items : [];
    const known = new Set();
    const collect = (list) => {
      for (const item of list) {
        if (item == null) continue;
        known.add(String(item.id));
        if (Array.isArray(item.children)) collect(item.children);
      }
    };
    collect(state.items);
    for (const id of Array.from(state.expanded)) {
      if (!known.has(id)) state.expanded.delete(id);
    }
    render();
  }

  function setSelected(id) {
    const next = id == null ? null : String(id);
    state.selectedId = next;
    syncSelected();
    updateTabStops();
  }

  function expandAll() {
    for (const [id, entry] of state.entries) {
      if (entry.childrenUl) setExpanded(id, true);
    }
  }

  function collapseAll() {
    for (const [id, entry] of state.entries) {
      if (entry.childrenUl) setExpanded(id, false);
    }
  }

  function unmount() {
    offKey();
    tree.remove();
    state.entries.clear();
  }

  setItems(opts.items || []);
  if (state.selectedId) syncSelected();

  return { unmount, setItems, setSelected, expandAll, collapseAll };
}
