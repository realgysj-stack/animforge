/* Serial render queue. A REST render call is synchronous, so exactly one job is in
   flight at a time: a job is 'running' from the moment it is POSTed until its
   promise settles. Consumers learn about transitions through onChange instead of
   the event bus, so the render stage stays in charge of which bus events its
   users see (docs/WEB_CONTRACT.md section 6). */

const DEFAULT_LABEL = 'Render';
const FINISHED = new Set(['done', 'error', 'cancelled']);

function errorText(err) {
  if (err && typeof err.message === 'string' && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return 'Render failed';
}

export function createQueue(options = {}) {
  const onChange = typeof options.onChange === 'function' ? options.onChange : null;
  const run = typeof options.run === 'function' ? options.run : null;

  const jobs = [];
  let counter = 0;
  let paused = false;
  let looping = false;
  let active = null;

  function snapshot() {
    return jobs.map((job) => ({ ...job }));
  }

  function notify() {
    if (!onChange) return;
    try {
      onChange(snapshot());
    } catch (err) {
      // A listener that throws must never stall the queue or lose results.
      console.warn('render queue listener failed', err);
    }
  }

  function nextId(preferred) {
    // A caller-supplied id is kept so it can cancel the job it just handed over;
    // otherwise ids follow the 'job-N' pattern from the contract.
    if (typeof preferred === 'string' && preferred && !jobs.some((job) => job.id === preferred)) {
      return preferred;
    }
    do {
      counter += 1;
    } while (jobs.some((job) => job.id === 'job-' + counter));
    return 'job-' + counter;
  }

  function add(input) {
    const source = input && typeof input === 'object' ? input : {};
    const job = {
      ...source,
      id: nextId(source.id),
      scene: source.scene === undefined ? null : source.scene,
      settings: source.settings && typeof source.settings === 'object' ? { ...source.settings } : {},
      label: source.label == null || source.label === '' ? DEFAULT_LABEL : String(source.label),
      status: 'queued',
      progress: null,
      startedAt: null,
      endedAt: null,
      result: null,
      error: null,
    };
    jobs.push(job);
    notify();
    nudge();
    return job.id;
  }

  function cancel(id) {
    const job = jobs.find((entry) => entry.id === id);
    if (!job) return false;

    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.endedAt = Date.now();
      notify();
      return true;
    }

    if (job.status === 'running') {
      job.status = 'cancelled';
      // Aborting is best effort: run() may ignore the signal and simply resolve.
      if (active && active.job === job && active.controller) active.controller.abort();
      notify();
      return true;
    }

    return false;
  }

  function list() {
    return snapshot();
  }

  function clear() {
    const kept = jobs.filter((job) => !FINISHED.has(job.status));
    if (kept.length === jobs.length) return;
    jobs.length = 0;
    jobs.push(...kept);
    notify();
  }

  function start() {
    paused = false;
    nudge();
  }

  function stop() {
    paused = true;
  }

  function nudge() {
    if (!paused) void loop();
  }

  async function loop() {
    // Without a runner the queue is bookkeeping only: jobs stay queued for the
    // caller to drive, which is what a stage that owns its own render loop needs.
    if (!run || looping || paused) return;
    looping = true;
    try {
      while (!paused) {
        const next = jobs.find((job) => job.status === 'queued');
        if (!next) break;
        await execute(next);
      }
    } finally {
      looping = false;
    }
  }

  async function execute(job) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    active = { job, controller };
    job.status = 'running';
    job.startedAt = Date.now();
    job.endedAt = null;
    job.result = null;
    job.error = null;
    notify();

    try {
      // run(job, { signal }) — the signal aborts the in-flight request on cancel().
      const result = await run({ ...job }, controller ? { signal: controller.signal } : {});
      job.result = result == null ? null : result;
      // A job cancelled mid-flight keeps its cancelled status even if it resolves.
      if (job.status !== 'cancelled') job.status = 'done';
      job.endedAt = Date.now();
    } catch (err) {
      if (job.status !== 'cancelled') {
        job.status = 'error';
        job.error = errorText(err);
      }
      job.endedAt = Date.now();
    } finally {
      active = null;
    }

    notify();
  }

  return { add, cancel, list, clear, start, stop };
}
