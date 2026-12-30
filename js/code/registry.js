/* Language registry for the code stage.
 *
 * Each language lives in ./langs/<id>.js and is imported only on demand, so opening
 * the stage does not pull two dozen generators into the page. Nothing in this module
 * may statically import a lang module: the dynamic import in loadLanguage() is the
 * single entry point, which keeps startup cheap and the import graph flat.
 *
 * LANGUAGES is ordered alphabetically by `label`, compared as lower-case strings by
 * code unit (so 'C' < 'C#' < 'C++' and 'JavaScript' < 'Julia'). The order is part of
 * the UI contract: selects and lists render it as-is, so insert new languages in
 * place instead of appending, or the visible ordering drifts.
 */

export const LANGUAGES = [
  { id: 'bash', label: 'Bash', ext: 'sh', family: 'scripting' },
  { id: 'c', label: 'C', ext: 'c', family: 'systems' },
  { id: 'csharp', label: 'C#', ext: 'cs', family: 'dotnet' },
  { id: 'cpp', label: 'C++', ext: 'cpp', family: 'systems' },
  { id: 'dart', label: 'Dart', ext: 'dart', family: 'web' },
  { id: 'elixir', label: 'Elixir', ext: 'ex', family: 'functional' },
  { id: 'go', label: 'Go', ext: 'go', family: 'systems' },
  { id: 'haskell', label: 'Haskell', ext: 'hs', family: 'functional' },
  { id: 'java', label: 'Java', ext: 'java', family: 'jvm' },
  { id: 'javascript', label: 'JavaScript', ext: 'js', family: 'web' },
  { id: 'julia', label: 'Julia', ext: 'jl', family: 'data' },
  { id: 'kotlin', label: 'Kotlin', ext: 'kt', family: 'jvm' },
  { id: 'lua', label: 'Lua', ext: 'lua', family: 'scripting' },
  { id: 'perl', label: 'Perl', ext: 'pl', family: 'scripting' },
  { id: 'php', label: 'PHP', ext: 'php', family: 'web' },
  { id: 'powershell', label: 'PowerShell', ext: 'ps1', family: 'scripting' },
  { id: 'python', label: 'Python', ext: 'py', family: 'scripting' },
  { id: 'r', label: 'R', ext: 'r', family: 'data' },
  { id: 'ruby', label: 'Ruby', ext: 'rb', family: 'scripting' },
  { id: 'rust', label: 'Rust', ext: 'rs', family: 'systems' },
  { id: 'scala', label: 'Scala', ext: 'scala', family: 'jvm' },
  { id: 'swift', label: 'Swift', ext: 'swift', family: 'systems' },
  { id: 'typescript', label: 'TypeScript', ext: 'ts', family: 'web' },
  { id: 'zig', label: 'Zig', ext: 'zig', family: 'systems' },
];

const BY_ID = new Map(LANGUAGES.map((language) => [language.id, language]));

/* One promise per language so parallel callers share a single module request. */
const PENDING = new Map();

/**
 * Metadata for a language id, or null when the id is not registered.
 * @param {string} id
 * @returns {{id: string, label: string, ext: string, family: string}|null}
 */
export function getLanguage(id) {
  const meta = BY_ID.get(id);
  return meta === undefined ? null : meta;
}

/**
 * Load one language module and resolve with its default export.
 * Rejects with a descriptive Error for an unregistered id; a failed import is
 * dropped from the cache so a transient error can be retried.
 * @param {string} id
 * @returns {Promise<{id: string, label: string, ext: string, family: string,
 *   client: Function, snippet: Function}>}
 */
export function loadLanguage(id) {
  const meta = getLanguage(id);
  if (!meta) {
    return Promise.reject(new Error(`Unknown language id "${String(id)}"`));
  }
  const cached = PENDING.get(meta.id);
  if (cached) return cached;

  const pending = import(`./langs/${meta.id}.js`).then((module) => {
    const language = module ? module.default : null;
    if (!language || typeof language !== 'object') {
      throw new Error(`Language module "${meta.id}" has no default export`);
    }
    return language;
  });

  const tracked = pending.catch((error) => {
    PENDING.delete(meta.id);
    throw error;
  });
  PENDING.set(meta.id, tracked);
  return tracked;
}

/**
 * Choices for a language <select>: {value, label} pairs in LANGUAGES order.
 * @returns {Array<{value: string, label: string}>}
 */
export function languageOptions() {
  return LANGUAGES.map((language) => ({ value: language.id, label: language.label }));
}
