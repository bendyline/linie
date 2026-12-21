/**
 * Reads git's settings files as data. Linie obeys none of them; it only needs to know the
 * remotes, the format of a repository, and whether a setting would make git start a program.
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
}

const MAX_SETTINGS = 10_000;

export function readGitConfig(text: string): GitSetting[] {
  const settings: GitSetting[] = [];
  let section = '';
  let subsection = '';
  const lines = text.replace(/\\\r?\n/g, '').split(/\r?\n/);
  for (const raw of lines) {
    if (settings.length >= MAX_SETTINGS) break;
    let line = raw.trim();
    const header = /^\[\s*([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\](.*)$/.exec(line);
    if (header) {
      const name = header[1] as string;
      const dot = name.indexOf('.');
      // `[section.sub]` is the old way of writing `[section "sub"]`.
      section = (dot === -1 ? name : name.slice(0, dot)).toLowerCase();
      subsection =
        header[2] === undefined
          ? dot === -1
            ? ''
            : name.slice(dot + 1).toLowerCase()
          : header[2].replace(/\\(.)/g, '$1');
      line = (header[3] ?? '').trim();
      if (!line) continue;
    }
    const entry = /^([A-Za-z][\w-]*)\s*(?:=\s*(.*))?$/.exec(line);
    if (!entry || !section) continue;
    settings.push({
      section,
      subsection,
      key: (entry[1] as string).toLowerCase(),
      value: entry[2] === undefined ? null : readValue(entry[2]),
      line: raw.trim().slice(0, 200),
    });
  }
  return settings;
}

/** A value without its quotes, escapes and comment. */
function readValue(text: string): string {
  let value = '';
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
    if (char === '\\') {
      const next = text[++at] ?? '';
      value += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'b' ? '' : next;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && (char === '#' || char === ';')) {
      break;
    } else {
      value += char;
    }
  }
  return value.trim();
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
