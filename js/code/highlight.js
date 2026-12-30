/* Hand-written syntax scanner for the code editor. A single left-to-right pass over
   the source keeps every token's position exact; strings, comments and numbers are
   consumed as whole runs so nothing is re-scanned and the cost stays linear in the
   length of the document, however mangled the input is. */

const KINDS = new Set([
  'plain', 'keyword', 'string', 'comment', 'number', 'type', 'function', 'operator', 'punctuation',
]);

const OPERATORS = '+-*/%=<>!&|^~?@$.:';
const PUNCTUATION = '(){}[],;';

// Words only ever appear as space-separated lists, so splitting on whitespace is safe.
function list(text) {
  return text.trim().split(/\s+/);
}

function profile(keywords, types, lineComment, blockComment, strings) {
  return {
    keywords: list(keywords),
    types: list(types),
    lineComment,
    blockComment,
    strings,
  };
}

const GENERIC = profile(
  'if else for while do switch case break continue return function class struct enum const let var new delete true false null this import export async await try catch finally throw typeof instanceof',
  'int float double char bool void string long short byte unsigned signed',
  '//',
  ['/*', '*/'],
  ['"', "'", '`'],
);

export const LANGS = {
  csharp: profile(
    'abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern false finally fixed for foreach goto if implicit in interface internal is lock namespace new null operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw true try typeof unchecked unsafe using virtual volatile while yield var get set init record when where',
    'bool byte char decimal double dynamic float int long object sbyte short string uint ulong ushort nint nuint Task List Dictionary',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  cpp: profile(
    'alignas alignof asm auto break case catch class concept const consteval constexpr const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern false for friend goto if inline mutable namespace new noexcept nullptr operator private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union using virtual void volatile while override final constinit',
    'bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t string vector unique_ptr shared_ptr uint8_t uint16_t uint32_t int8_t int16_t int32_t int64_t std',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  c: profile(
    'auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while _Bool _Complex _Generic _Static_assert',
    'char double float int long short signed unsigned void size_t FILE ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t bool',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  python: profile(
    'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case None True False',
    'int float complex bool str bytes list dict set tuple frozenset object type range Exception ValueError TypeError RuntimeError',
    '#',
    null,
    ['"', "'"],
  ),
  javascript: profile(
    'as async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield',
    'Array Boolean Date Error Function JSON Map Math Number Object Promise Proxy Reflect RegExp Set String Symbol WeakMap WeakSet BigInt ArrayBuffer Int8Array Uint8Array',
    '//',
    ['/*', '*/'],
    ['"', "'", '`'],
  ),
  typescript: profile(
    'as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in instanceof interface is keyof let namespace new of private protected public readonly return satisfies set static super switch this throw try type typeof var void while with yield abstract',
    'any unknown never string number boolean object symbol bigint void Array Boolean Date Error Function JSON Map Math Number Object Promise Record Partial Readonly Pick Omit Set String Symbol',
    '//',
    ['/*', '*/'],
    ['"', "'", '`'],
  ),
  rust: profile(
    'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
    'bool char str String i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 Vec Option Result Box Rc Arc HashMap',
    '//',
    ['/*', '*/'],
    ['"'],
  ),
  go: profile(
    'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var',
    'bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any',
    '//',
    ['/*', '*/'],
    ['"', "'", '`'],
  ),
  java: profile(
    'abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while var record sealed permits yield true false null',
    'boolean byte char double float int long short void String Integer Long Double Float Boolean Character Byte Short Object List Map Set ArrayList HashMap Optional',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  kotlin: profile(
    'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while by catch constructor delegate dynamic field file finally get import init param property receiver set setparam where actual abstract annotation companion const crossinline data enum expect external final infix inline inner internal lateinit noinline open operator out override private protected public reified sealed suspend tailrec vararg',
    'Int Long Double Float Boolean Char String Any Unit Nothing List Map Set Array',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  swift: profile(
    'associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch false is nil super self Self throw throws true try async await',
    'Int Double Float Bool String Character Array Dictionary Set Optional Any AnyObject Void',
    '//',
    ['/*', '*/'],
    ['"'],
  ),
  ruby: profile(
    'alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require attr_accessor attr_reader attr_writer',
    'String Integer Float Array Hash Symbol Range Proc Time',
    '#',
    ['=begin', '=end'],
    ['"', "'"],
  ),
  php: profile(
    'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield',
    'int float string bool array object mixed void never iterable self parent',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  lua: profile(
    'and break do else elseif end false for function goto if in local nil not or repeat return then true until while',
    'string number boolean table function thread userdata',
    '--',
    ['--[[', ']]'],
    ['"', "'"],
  ),
  perl: profile(
    'my our local sub use no package require if elsif else unless while until for foreach do last next redo return not and or xor eq ne lt gt le ge cmp',
    'scalar array hash',
    '#',
    null,
    ['"', "'"],
  ),
  r: profile(
    'if else repeat while function for in next break TRUE FALSE NULL Inf NaN NA return library',
    'numeric character logical integer complex list vector matrix factor data.frame',
    '#',
    null,
    ['"', "'"],
  ),
  julia: profile(
    'begin end function if elseif else for while break continue return try catch finally throw using import export module struct mutable abstract primitive where let do const global local quote macro',
    'Int Float64 Float32 String Bool Char Array Dict Tuple Vector Any Nothing',
    '#',
    ['#=', '=#'],
    ['"', "'"],
  ),
  haskell: profile(
    'case class data default deriving do else if import in infix infixl infixr instance let module newtype of then type where forall foreign mdo proc rec',
    'Int Integer Float Double Char Bool String Maybe Either IO',
    '--',
    ['{-', '-}'],
    ['"'],
  ),
  scala: profile(
    'abstract case catch class def do else extends false final finally for if implicit import lazy match new null object override package private protected return sealed super this throw trait try true type val var while with yield given using enum export',
    'Int Long Double Float Boolean Char String Unit Any Nothing List Map Set Option Either Array',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  elixir: profile(
    'after and case catch cond def defmodule defp defstruct do else end fn for if import in not or quote raise receive require rescue try unless unquote use when',
    'atom binary bitstring boolean charlist float function integer list map nil pid port reference tuple String Integer Enum List Map',
    '#',
    null,
    ['"', "'"],
  ),
  dart: profile(
    'abstract as assert async await break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory false final finally for hide if implements import in interface is late library mixin new null on operator part required rethrow return set show static super switch sync this throw true try typedef var void while with yield',
    'int double num bool String List Map Set Future Stream Object',
    '//',
    ['/*', '*/'],
    ['"', "'"],
  ),
  zig: profile(
    'addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline noalias noinline nosuspend opaque or orelse packed pub resume return linksection suspend switch test threadlocal try union unreachable usingnamespace var volatile while',
    'bool f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize c_int c_uint void noreturn type anyerror',
    '//',
    null,
    ['"'],
  ),
  bash: profile(
    'if then elif else fi for while until do done case esac function in select time coproc local export readonly declare typeset unset shift return exit break continue eval exec source alias set trap wait read echo cd',
    '',
    '#',
    null,
    ['"', "'", '`'],
  ),
  powershell: profile(
    'begin break catch class continue data define do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using var while workflow parallel sequence',
    'string int bool array hashtable psobject datetime void',
    '#',
    ['<#', '#>'],
    ['"', "'"],
  ),
};

// Short ids the toolbars and snippets use interchangeably with the canonical language ids.
const ALIASES = {
  js: 'javascript',
  mjs: 'javascript',
  ts: 'typescript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  pwsh: 'powershell',
  cs: 'csharp',
  'c#': 'csharp',
  'c++': 'cpp',
  rs: 'rust',
  rb: 'ruby',
  golang: 'go',
  kt: 'kotlin',
};

function compile(base) {
  return {
    keywords: new Set(base.keywords),
    types: new Set(base.types),
    lineComment: base.lineComment || null,
    blockComment: base.blockComment || null,
    strings: new Set(base.strings || []),
  };
}

const CACHE = new Map();

// Compiled sets are cached per profile so repeated keystrokes never rebuild word lists.
function resolve(langId) {
  const raw = typeof langId === 'string' ? langId.trim().toLowerCase() : '';
  let id = '';
  if (Object.prototype.hasOwnProperty.call(LANGS, raw)) id = raw;
  else if (Object.prototype.hasOwnProperty.call(ALIASES, raw)) id = ALIASES[raw];
  const key = id || '\u0000generic';
  const hit = CACHE.get(key);
  if (hit) return hit;
  const built = compile(id ? LANGS[id] : GENERIC);
  CACHE.set(key, built);
  return built;
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isHexDigit(ch) {
  return isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$';
}

function isIdentPart(ch) {
  return isIdentStart(ch) || isDigit(ch);
}

function isSpace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v';
}

// Returns the index just past the number literal starting at `start`.
function readNumber(src, start) {
  const n = src.length;
  let j = start;
  if (src[j] === '.') {
    j += 1;
    while (j < n && (isDigit(src[j]) || src[j] === '_')) j += 1;
  } else if (src[j] === '0' && (src[j + 1] === 'x' || src[j + 1] === 'X')) {
    j += 2;
    while (j < n && (isHexDigit(src[j]) || src[j] === '_')) j += 1;
    if (src[j] === 'p' || src[j] === 'P') {
      let k = j + 1;
      if (src[k] === '+' || src[k] === '-') k += 1;
      if (isDigit(src[k])) {
        j = k;
        while (j < n && isDigit(src[j])) j += 1;
      }
    }
  } else {
    if (src[j] === '0' && (src[j + 1] === 'b' || src[j + 1] === 'B' || src[j + 1] === 'o' || src[j + 1] === 'O')) {
      j += 2;
      while (j < n && (isIdentPart(src[j]))) j += 1;
    } else {
      while (j < n && (isDigit(src[j]) || src[j] === '_')) j += 1;
      if (src[j] === '.') {
        const k = j + 1;
        if (isDigit(src[k]) || k >= n) {
          j += 1;
          while (j < n && (isDigit(src[j]) || src[j] === '_')) j += 1;
        }
      }
      if (src[j] === 'e' || src[j] === 'E') {
        let k = j + 1;
        if (src[k] === '+' || src[k] === '-') k += 1;
        if (isDigit(src[k])) {
          j = k;
          while (j < n && isDigit(src[j])) j += 1;
        }
      }
    }
  }
  // Type suffixes such as 10u32, 1.5f, 3n and 0xFFull ride along with the literal.
  while (j < n && isIdentPart(src[j])) j += 1;
  return j > start ? j : start + 1;
}

// Returns the index just past the string literal starting at `start`.
function readString(src, start, quote) {
  const n = src.length;
  const triple = quote + quote + quote;
  if (src.startsWith(triple, start)) {
    let j = start + 3;
    while (j < n) {
      if (src[j] === '\\') {
        j += 2;
        continue;
      }
      if (src.startsWith(triple, j)) return j + 3;
      j += 1;
    }
    return n;
  }
  const multiline = quote === '`';
  let j = start + 1;
  while (j < n) {
    const ch = src[j];
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === quote) return j + 1;
    // A newline inside a single-line quote means the literal was never closed; stop
    // there so one stray apostrophe cannot paint the rest of the file as a string.
    if (ch === '\n' && !multiline) return j;
    j += 1;
  }
  return n;
}

export function tokenize(source, langId) {
  const src = typeof source === 'string' ? source : source == null ? '' : String(source);
  const lang = resolve(langId);
  const n = src.length;
  const tokens = [];
  const blockOpen = lang.blockComment ? lang.blockComment[0] : '';
  const blockClose = lang.blockComment ? lang.blockComment[1] : '';
  const lineComment = lang.lineComment;
  const strings = lang.strings;
  const keywords = lang.keywords;
  const types = lang.types;

  const push = (kind, text) => {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (kind === 'plain' && last && last.kind === 'plain') {
      last.text += text;
      return;
    }
    tokens.push({ text, kind });
  };

  let i = 0;
  while (i < n) {
    const ch = src[i];

    if (blockOpen && src.startsWith(blockOpen, i)) {
      const close = src.indexOf(blockClose, i + blockOpen.length);
      const end = close === -1 ? n : close + blockClose.length;
      push('comment', src.slice(i, end));
      i = end;
      continue;
    }

    if (lineComment && src.startsWith(lineComment, i)) {
      const nl = src.indexOf('\n', i + lineComment.length);
      const end = nl === -1 ? n : nl;
      push('comment', src.slice(i, end));
      i = end;
      continue;
    }

    if (strings.has(ch)) {
      const end = readString(src, i, ch);
      push('string', src.slice(i, end));
      i = end;
      continue;
    }

    if (isDigit(ch) || (ch === '.' && isDigit(src[i + 1]))) {
      const end = readNumber(src, i);
      push('number', src.slice(i, end));
      i = end;
      continue;
    }

    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(src[j])) j += 1;
      const word = src.slice(i, j);
      let kind = 'plain';
      if (keywords.has(word)) {
        kind = 'keyword';
      } else if (types.has(word)) {
        kind = 'type';
      } else {
        // Calls are recognised by a following parenthesis; spaces are allowed between.
        let k = j;
        while (k < n && (src[k] === ' ' || src[k] === '\t')) k += 1;
        if (src[k] === '(') kind = 'function';
      }
      push(kind, word);
      i = j;
      continue;
    }

    if (OPERATORS.includes(ch)) {
      push('operator', ch);
      i += 1;
      continue;
    }

    if (PUNCTUATION.includes(ch)) {
      push('punctuation', ch);
      i += 1;
      continue;
    }

    if (isSpace(ch)) {
      let j = i + 1;
      while (j < n && isSpace(src[j])) j += 1;
      push('plain', src.slice(i, j));
      i = j;
      continue;
    }

    push('plain', ch);
    i += 1;
  }

  return tokens;
}

const ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export function toHtml(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) return '';
  const parts = [];
  for (const token of tokens) {
    if (!token || typeof token.text !== 'string' || token.text === '') continue;
    const text = escapeHtml(token.text);
    if (token.kind === 'plain' || !KINDS.has(token.kind)) {
      parts.push(text);
    } else {
      parts.push('<span class="tok-' + token.kind + '">' + text + '</span>');
    }
  }
  return parts.join('');
}
