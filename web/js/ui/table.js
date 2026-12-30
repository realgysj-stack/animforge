/* Tabular data view. Semantics stay real table markup so styles and screen readers
   both work without extra roles. */

import { el, clear } from '../core/dom.js';

const DEFAULT_EMPTY = 'Nothing here yet';
const ACTIVATION_KEYS = new Set(['Enter', ' ', 'Spacebar']);
const NESTED_CONTROL = 'button, a, input, select, textarea, [role="button"]';

function cssWidth(width) {
  return typeof width === 'number' ? `${width}px` : String(width);
}

function cellContent(column, row) {
  const value = row == null ? undefined : row[column.key];
  if (typeof column.render === 'function') {
    const rendered = column.render(value, row);
    if (rendered instanceof Node) return rendered;
    return rendered == null ? '' : String(rendered);
  }
  return value == null ? '' : String(value);
}

export function mount(el_, opts = {}) {
  const root = el_;
  const columns = Array.isArray(opts.columns) ? opts.columns : [];
  const emptyText = opts.empty == null ? DEFAULT_EMPTY : String(opts.empty);
  const onRowClick = typeof opts.onRowClick === 'function' ? opts.onRowClick : null;
  let rows = Array.isArray(opts.rows) ? opts.rows.slice() : [];
  const listeners = [];

  const table = el('table', { class: 'af-table' });
  const thead = el('thead');
  const headRow = el('tr');

  for (const column of columns) {
    const th = el('th', {
      class: column.className || null,
      scope: 'col',
      text: column.label == null ? '' : column.label,
    });
    if (column.width != null) th.style.width = cssWidth(column.width);
    if (column.align) th.style.textAlign = column.align;
    headRow.appendChild(th);
  }

  thead.appendChild(headRow);
  const tbody = el('tbody');
  table.append(thead, tbody);

  function rowElement(target) {
    const tr = target && target.closest ? target.closest('tr') : null;
    if (!tr || tr.parentNode !== tbody) return null;
    return tr;
  }

  function rowAt(tr) {
    const index = Array.prototype.indexOf.call(tbody.children, tr);
    return index < 0 ? null : { row: rows[index], index };
  }

  function activate(tr) {
    if (!onRowClick) return;
    const found = rowAt(tr);
    if (found) onRowClick(found.row, found.index);
  }

  function renderRows() {
    clear(tbody);

    if (!rows.length) {
      const colspan = Math.max(columns.length, 1);
      const cell = el('td', { class: 'af-table__empty', colspan, text: emptyText });
      tbody.appendChild(el('tr', {}, cell));
      return;
    }

    for (const row of rows) {
      const tr = el('tr');
      if (row != null && row.id != null) tr.dataset.id = String(row.id);

      if (onRowClick) tr.tabIndex = 0;

      for (const column of columns) {
        const td = el('td', { class: column.className || null });
        if (column.align) td.style.textAlign = column.align;
        const content = cellContent(column, row);
        if (content instanceof Node) td.appendChild(content);
        else td.textContent = content;
        tr.appendChild(td);
      }

      tbody.appendChild(tr);
    }
  }

  if (onRowClick) {
    const onClick = (evt) => {
      const tr = rowElement(evt.target);
      // Controls rendered inside a cell keep their own click behaviour.
      const control = evt.target.closest ? evt.target.closest(NESTED_CONTROL) : null;
      if (tr && (!control || control === tr)) activate(tr);
    };
    const onKeyDown = (evt) => {
      if (!ACTIVATION_KEYS.has(evt.key)) return;
      const tr = rowElement(evt.target);
      if (!tr || tr !== evt.target) return;
      // Space would otherwise scroll the panel while the row has focus.
      if (evt.key !== 'Enter') evt.preventDefault();
      activate(tr);
    };
    tbody.addEventListener('click', onClick);
    tbody.addEventListener('keydown', onKeyDown);
    listeners.push(() => tbody.removeEventListener('click', onClick));
    listeners.push(() => tbody.removeEventListener('keydown', onKeyDown));
  }

  renderRows();
  root.appendChild(table);

  return {
    unmount() {
      for (const off of listeners) off();
      listeners.length = 0;
      clear(root);
    },
    setRows(next) {
      rows = Array.isArray(next) ? next.slice() : [];
      renderRows();
    },
  };
}
