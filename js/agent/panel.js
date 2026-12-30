/* Human-facing panel for the agent API.
 *
 * The panel is a thin shell over `createOperations`: every run calls the real
 * operation and prints the object it returns, so what a person sees here is the
 * same response an agent gets. It never synthesises a success or a plausible
 * error of its own; parse failures are reported as panel status, not as API
 * output, because they never reached the API.
 */

import { el } from '../core/dom.js';
import { getState, setState, subscribe } from '../core/store.js';
import { createOperations, OPERATION_DOCS, VERSION } from './operations.js';

let panelCount = 0;

function pretty(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch (err) {
    return String(value);
  }
}

/* The reference text is generated from the same doc table the list renders, so
 * a copied reference cannot describe an operation that does not exist. */
function referenceText(operations) {
  const lines = [
    `AnimForge agent API v${VERSION}`,
    'Entry point: window.animforge = { version, operations }',
    'Every operation returns { ok: true, data } or { ok: false, error: { code, message, where, howToFix } }.',
    '',
    'Operations:',
  ];
  for (const doc of OPERATION_DOCS) {
    lines.push(`- ${doc.signature}`);
    lines.push(`  ${doc.summary}`);
  }
  const capabilities = operations.capabilities();
  lines.push('');
  lines.push('Capabilities:');
  lines.push(pretty(capabilities.ok ? capabilities.data : capabilities));
  return lines.join('\n');
}

export function mount(host, opts = {}) {
  if (!host || typeof host.appendChild !== 'function') {
    throw new Error('agent panel mount() needs a host element');
  }
  const supplied = opts && opts.operations;
  const operations = supplied && typeof supplied.capabilities === 'function'
    ? supplied
    : createOperations({ getState, setState });

  panelCount += 1;
  const uid = `af-agent-${panelCount}`;
  const selectId = `${uid}-operation`;
  const argsId = `${uid}-args`;

  let selected = OPERATION_DOCS[0].name;
  let outputLabel = 'No operation has been run yet.';

  const status = el('p', { class: 'af-agent__status', role: 'status', 'aria-live': 'polite' });
  const summary = el('p', { class: 'af-agent__summary' });
  const output = el('pre', { class: 'af-agent__output', tabindex: '0', 'aria-label': 'Operation response' });
  const outputCaption = el('p', { class: 'af-agent__caption' }, outputLabel);

  const select = el('select', { class: 'af-agent__select', id: selectId });
  for (const doc of OPERATION_DOCS) {
    select.appendChild(el('option', { value: doc.name }, doc.name));
  }

  const args = el('textarea', {
    class: 'af-agent__args',
    id: argsId,
    rows: '6',
    spellcheck: 'false',
    'aria-describedby': `${uid}-args-help`,
  });

  const signature = el('code', { class: 'af-agent__signature' });
  const list = el('ul', { class: 'af-agent__list' });
  const runButton = el('button', { class: 'af-agent__run', type: 'button' }, 'Run');

  function setStatus(message, kind) {
    status.textContent = message || '';
    status.className = `af-agent__status${kind ? ` af-agent__status--${kind}` : ''}`;
  }

  function setOutput(label, text) {
    outputLabel = label;
    outputCaption.textContent = label;
    output.textContent = text;
  }

  function docFor(name) {
    return OPERATION_DOCS.find((doc) => doc.name === name) || OPERATION_DOCS[0];
  }

  function syncList() {
    for (const button of list.querySelectorAll('button[data-op]')) {
      const active = button.dataset.op === selected;
      button.classList.toggle('af-agent__op--active', active);
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  }

  function refreshSummary() {
    const result = operations.inspectScene();
    if (!result.ok) {
      summary.textContent = `Scene unavailable: ${result.error.message}`;
      return;
    }
    const data = result.data;
    const validation = data.validation;
    const state = validation.ok
      ? (validation.warningCount > 0 ? `${validation.warningCount} warning(s)` : 'valid')
      : `${validation.errorCount} error(s)`;
    const duration = typeof data.duration === 'number' ? `${data.duration}s` : 'no duration';
    const fps = typeof data.fps === 'number' ? `${data.fps} fps` : 'no fps';
    summary.textContent = `${data.layerCount} layer(s) · ${data.trackCount} track(s) · ${duration} · ${fps} · ${state}`;
  }

  function selectOperation(name) {
    const doc = docFor(name);
    selected = doc.name;
    select.value = doc.name;
    signature.textContent = doc.signature;
    args.value = pretty(doc.example);
    syncList();
    setStatus(doc.summary);
  }

  function run() {
    const doc = docFor(selected);
    const text = args.value.trim();
    let callArgs = {};
    if (text !== '') {
      try {
        callArgs = JSON.parse(text);
      } catch (err) {
        setStatus(`Could not parse the arguments as JSON: ${err.message}. Nothing was run.`, 'danger');
        return;
      }
    }
    let result;
    try {
      result = operations[doc.name](callArgs);
    } catch (err) {
      setStatus(`The operation threw an error: ${err && err.message ? err.message : String(err)}`, 'danger');
      return;
    }
    setOutput(`${doc.signature} → ${result && result.ok ? 'ok' : 'error'}`, pretty(result));
    if (result && result.ok) {
      setStatus('Success. The response is shown below.', 'ok');
    } else {
      const code = result && result.error ? result.error.code : 'unknown';
      setStatus(`Failed with code '${code}'. The response explains where and how to fix it.`, 'danger');
    }
    refreshSummary();
  }

  async function copyReference() {
    const text = referenceText(operations);
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        throw new Error('clipboard access is unavailable in this browser');
      }
      await navigator.clipboard.writeText(text);
      setStatus('API reference copied to the clipboard.', 'ok');
    } catch (err) {
      setStatus(`Could not copy automatically (${err.message}). The reference is in the response panel so it can be selected and copied by hand.`, 'danger');
      setOutput('API reference (plain text)', text);
    }
  }

  for (const doc of OPERATION_DOCS) {
    list.appendChild(el(
      'li',
      { class: 'af-agent__item' },
      el(
        'button',
        {
          class: 'af-agent__op',
          type: 'button',
          dataset: { op: doc.name },
          on: { click: () => selectOperation(doc.name) },
        },
        el('code', { class: 'af-agent__op-name' }, doc.name),
        el('code', { class: 'af-agent__signature' }, doc.signature),
        el('span', { class: 'af-agent__op-summary' }, doc.summary),
      ),
    ));
  }

  select.addEventListener('change', () => selectOperation(select.value));
  runButton.addEventListener('click', run);

  const root = el(
    'section',
    { class: 'af-agent', 'aria-label': 'Agent control centre' },
    el(
      'header',
      { class: 'af-agent__header' },
      el(
        'div',
        { class: 'af-agent__heading' },
        el('h2', { class: 'af-agent__title' }, 'Agent control centre'),
        el('p', { class: 'af-agent__subtitle' }, `${OPERATION_DOCS.length} operations over the live scene · API v${VERSION}`),
      ),
      el(
        'button',
        {
          class: 'af-agent__copy',
          type: 'button',
          on: { click: () => { copyReference(); } },
        },
        'Copy API reference',
      ),
    ),
    summary,
    el(
      'div',
      { class: 'af-agent__grid' },
      el(
        'section',
        { class: 'af-agent__pane af-agent__pane--list', 'aria-label': 'Operation list' },
        el('h3', { class: 'af-agent__pane-title' }, 'Operations'),
        list,
      ),
      el(
        'section',
        { class: 'af-agent__pane af-agent__pane--run', 'aria-label': 'Run an operation' },
        el('h3', { class: 'af-agent__pane-title' }, 'Run an operation'),
        el('label', { class: 'af-agent__label', for: selectId }, 'Operation'),
        select,
        el('p', { class: 'af-agent__sig-line' }, signature),
        el('label', { class: 'af-agent__label', for: argsId }, 'Arguments (JSON)'),
        args,
        el('p', { class: 'af-agent__hint', id: `${uid}-args-help` }, 'One JSON object matching the signature, or empty for no arguments.'),
        el('div', { class: 'af-agent__actions' }, runButton),
        status,
        outputCaption,
        output,
      ),
    ),
    el(
      'p',
      { class: 'af-agent__note' },
      'Console and agent access: window.animforge = { version, operations }. Every call reads and writes the same scene store the editor uses.',
    ),
  );

  host.appendChild(root);
  selectOperation(selected);
  refreshSummary();
  const unsubscribe = subscribe(() => refreshSummary());

  return {
    unmount() {
      unsubscribe();
      root.remove();
    },
    refresh() {
      refreshSummary();
      syncList();
    },
  };
}
