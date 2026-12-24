/**
 * Reads git's settings files as data. Linie obeys none of them; it only needs to know the
 * remotes, the format of a repository, and whether a setting would make git start a program.
 *
 * It reads them as git does, down to what git takes for a space or for the end of a comment.
 * Otherwise an odd spelling would hide a setting from Linie that git still follows.
 */

export interface GitSetting {
  /** Lowercase, such as `remote`. */
  section: string;
  /** As written, such as `origin`. Empty when there is none. */
  subsection: string;
  /** Lowercase, such as `url`. */
  key: string;
  /** Null for a key without `=`, which git takes as true. */
  value: string | null;
  /** The line as written, for messages. */
  line: string;
  /** Where the key starts in the text. */
  offset: number;
}

const MAX_LINE = 200;
/** How much of a long line to show from before the key. */
const BEFORE_KEY = 40;

/** Git skips this mark at the start of a file. The second form is for text read as Latin-1. */
const BYTE_ORDER_MARK = /^(?:\uFEFF|\u00EF\u00BB\u00BF)/;
/** `[section]`, `[section "sub"]`, or `[section.sub]`, the old way of writing the second. */
const HEADER = /\[([\w.-]*)(?:[ \t\r]+"((?:[^"\\\n]|\\[^\n])*)")?\]/y;
const KEY = /([A-Za-z][\w-]*)[ \t]*/y;
const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', b: '\b' };

/**
 * The settings in a file, in order. Git refuses a whole file with a mistake in it, but Linie goes
 * on with the next line, as another version of git may think otherwise.
 */
export function* gitSettings(text: string): Generator<GitSetting> {
  let section = '';
  let subsection = '';
  let at = BYTE_ORDER_MARK.exec(text)?.[0].length ?? 0;
  while (at < text.length) {
    const char = text[at] as string;
    if (isSpace(char)) {
      at++;
      continue;
    }
    if (char === '[') {
      HEADER.lastIndex = at;
      const header = HEADER.exec(text);
      if (header) {
        at = HEADER.lastIndex;
        // Several can share a line, with a setting after the last one.
        [section, subsection] = readHeader(header[1] as string, header[2]);
        continue;
      }
    }
    KEY.lastIndex = at;
    const key = KEY.exec(text);
    if (key) {
      const offset = at;
      at = KEY.lastIndex;
      let value: string | null = null;
      if (text[at] === '=') [value, at] = readValue(text, at + 1);
      const isWhole = at >= text.length || text[at] === '\n' || text.startsWith('\r\n', at);
      if (isWhole && section) {
        const name = (key[1] as string).toLowerCase();
        const line = lineAround(text, offset);
        yield { section, subsection, key: name, value, line, offset };
      }
    }
    // A comment, a mistake, or what is left of the line.
    at = endOfLine(text, at);
  }
}

export function readGitConfig(text: string): GitSetting[] {
  return [...gitSettings(text)];
}

function readHeader(name: string, quoted: string | undefined): [string, string] {
  const dot = name.indexOf('.');
  const section = (dot === -1 ? name : name.slice(0, dot)).toLowerCase();
  if (quoted !== undefined) return [section, quoted.replace(/\\(.)/g, '$1')];
  return [section, dot === -1 ? '' : name.slice(dot + 1).toLowerCase()];
}

/** A value without its quotes, escapes and comment, and where it ends. */
function readValue(text: string, start: number): [value: string, end: number] {
  let value = '';
  /** How much of it counts. Spaces at the end do not, unless they are in quotes. */
  let length = 0;
  let isQuoted = false;
  let at = start;
  for (; at < text.length; at++) {
    let char = text[at] as string;
    if (char === '\r' && text[at + 1] === '\n') char = text[++at] as string;
    if (char === '\n') break;
    if (!isQuoted && (char === '#' || char === ';')) {
      at = endOfLine(text, at);
      break;
    }
    if (!isQuoted && isSpace(char)) {
      if (value) value += char;
      continue;
    }
    if (char === '"') {
      isQuoted = !isQuoted;
    } else if (char === '\\') {
      at++;
      if (text.startsWith('\r\n', at)) at++;
      const next = text[at] ?? '\n';
      // At the end of a line, it joins the next one.
      if (next !== '\n') value += ESCAPES[next] ?? next;
    } else {
      value += char;
    }
    length = value.length;
  }
  value = value.slice(0, length);
  // Git keeps values as C strings, which end at a zero byte.
  const zero = value.indexOf('\0');
  return [zero === -1 ? value : value.slice(0, zero), at];
}

/** What git takes for a space. A carriage return is one, unless a line feed follows. */
function isSpace(char: string): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r';
}

function endOfLine(text: string, at: number): number {
  const end = text.indexOf('\n', at);
  return end === -1 ? text.length : end;
}

function lineAround(text: string, offset: number): string {
  const start = Math.max(text.lastIndexOf('\n', offset) + 1, offset - BEFORE_KEY);
  return text.slice(start, Math.min(endOfLine(text, offset), start + MAX_LINE)).trim();
}

/** A setting as git reads it from one file, where the last value counts. */
export function settingOf(
  settings: readonly GitSetting[],
  section: string,
  key: string,
  subsection = '',
): string | null {
  let found: string | null = null;
  for (const item of settings) {
    if (item.section === section && item.subsection === subsection && item.key === key) {
      found = item.value ?? 'true';
    }
  }
  return found;
}

/** Whether git reads another file of settings because of this one. */
export function isInclude({ section, key }: GitSetting): boolean {
  return (section === 'include' || section === 'includeif') && key === 'path';
}

/** Keys whose value names a program, or a folder of programs. */
const PROGRAM_KEYS = new Set([
  'alternaterefscommand',
  'askpass',
  'cccmd',
  'clean',
  'cmd',
  'command',
  'defaultkeycommand',
  'difffilter',
  'driver',
  'editor',
  'external',
  'fsmonitor',
  'gitproxy',
  'headercmd',
  'helper',
  'hookspath',
  'pager',
  'process',
  'program',
  'receivepack',
  'recentobjectshook',
  'sendmailcmd',
  'smudge',
  'sshcommand',
  'textconv',
  'tocmd',
  'tunnel',
  'uploadpack',
]);
/** Sections where `path` says where a program is. */
const TOOL_SECTIONS = new Set(['browser', 'difftool', 'man', 'mergetool']);

/** An answer to "whether" and not to "which program". */
const YES_OR_NO = /^(?:true|false|yes|no|on|off|\d*)$/i;
/**
 * Programs that are safe and common, as `key value`. The whole value has to match, because a shell
 * runs most of them, and more commands can follow. `less` can run others with some of its switches.
 */
const HARMLESS =
  /^(?:helper (?:(?:manager|manager-core|osxkeychain|store|cache)(?: [\w.~/=:-]+)*|!?\/usr\/bin\/gh auth git-credential)|hookspath (?:\.husky(?:\/_)?\/?)?|(?:clean|smudge|process) git-lfs(?: [\w%./-]+)*|(?!hookspath)\S+ (?:cat|less(?: -[FRXSEKMNiqx\d]+)*))$/;

/** Whether git would start a program because of a setting, apart from ones that are safe and common. */
export function runsProgram({ section, subsection, key, value }: GitSetting): boolean {
  // An address like this is a command.
  if (/^ext::/i.test(subsection)) return true;
  if (value === null) return false;
  const isHarmless = HARMLESS.test(`${key} ${value}`);
  if (/^(?:!|ext::)/i.test(value)) return !isHarmless;
  const namesProgram =
    PROGRAM_KEYS.has(key) || section === 'pager' || (key === 'path' && TOOL_SECTIONS.has(section));
  // Hooks can be in a folder named `true`.
  return namesProgram && !isHarmless && (key === 'hookspath' || !YES_OR_NO.test(value));
}
