/** A file inside an archive. Its content is in memory only. */
export interface ArchiveFile {
  /** Relative, with `/`, and checked not to leave the archive. */
  path: string;
  content: Buffer;
  /** Unix permissions, when the format has them. */
  mode: number | null;
}

/** Something an honest tool does not produce, or that needs a look. */
export interface Oddity {
  kind:
    | 'path-escape'
    | 'duplicate'
    | 'link'
    /** Two parts of the archive disagree about a file's name. */
    | 'name-mismatch'
    | 'encrypted'
    /** Linie has no way to unpack this kind of file. */
    | 'cannot-unpack';
  path: string;
}

export interface ArchiveContent {
  files: ArchiveFile[];
  oddities: Oddity[];
}

/** The path inside the archive, or null when it points out of it. */
export function insidePath(path: string): string | null {
  const parts = path.replaceAll('\\', '/').split('/');
  if (/^(?:\/|[a-zA-Z]:)/.test(path) || parts.includes('..')) return null;
  return parts.filter((part) => part !== '' && part !== '.').join('/');
}

/** Collects files by path. Like most tools, the last of two with one name wins. */
export class FileCollector {
  readonly #files = new Map<string, ArchiveFile>();
  readonly oddities: Oddity[] = [];

  add(path: string, content: Buffer, mode: number | null): void {
    if (this.#files.has(path)) this.oddities.push({ kind: 'duplicate', path });
    this.#files.set(path, { path, content, mode });
  }

  finish(): ArchiveContent {
    return { files: [...this.#files.values()], oddities: this.oddities };
  }
}
