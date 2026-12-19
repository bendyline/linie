import type { FileFinding } from '@bendyline/linie';
import { numberLines } from './ask.ts';
import { findQuote } from './concerns.ts';

export interface ProjectFile {
  path: string;
  /** Content hash. */
  hash: string;
  lines: number;
  capabilities: readonly string[];
  /** From an earlier file review, when there was one. */
  purpose: string | null;
  untrustedInput: string | null;
  /** From `contracts` notes. */
  assumes: string | null;
  passesOn: string | null;
  /** Files of the project that it imports. Empty unless the strategy asks for links. */
  imports: readonly string[];
  /** What a model found when it saw nothing but this file. */
  findings: readonly FileFinding[];
}

export interface ProjectMaterial {
  /** Most important first. */
  files: readonly ProjectFile[];
  /** Folder names with how many files they hold. */
  folders: readonly string[];
  /** Short texts that introduce the project, such as its readme and manifest. */
  introductions: readonly { path: string; text: string }[];
  read(path: string): string | null;
}

/** Which files of a project import each other. */
export type Links = ReadonlyMap<
  string,
  { imports: readonly string[]; importedBy: readonly string[] }
>;

export function linksOf(files: readonly ProjectFile[]): Links {
  const importedBy = new Map<string, string[]>(files.map(({ path }) => [path, []]));
  for (const { path, imports } of files) {
    for (const other of imports) importedBy.get(other)?.push(path);
  }
  return new Map(
    files.map(({ path, imports }) => [path, { imports, importedBy: importedBy.get(path) ?? [] }]),
  );
}

/** A file and those that import it or that it imports, nearest first, as many as fit. */
export function nearest(first: string, links: Links, room: number, sizeOf: SizeOf): string[] {
  const group = [first];
  // New files join the group while it is gone through.
  for (const path of group) {
    const { imports = [], importedBy = [] } = links.get(path) ?? {};
    fill(group, [...importedBy, ...imports], room, sizeOf);
  }
  return group;
}

/** Add the files that still fit. */
export function fill(group: string[], more: readonly string[], room: number, sizeOf: SizeOf): void {
  let size = group.reduce((sum, path) => sum + sizeOf(path), 0);
  for (const path of more) {
    if (group.includes(path) || size + sizeOf(path) > room) continue;
    group.push(path);
    size += sizeOf(path);
  }
}

type SizeOf = (path: string) => number;

export function sizesIn(material: ProjectMaterial): SizeOf {
  const sizes = new Map<string, number>();
  return (path) => {
    const known = sizes.get(path);
    if (known !== undefined) return known;
    const text = material.read(path);
    const size = text === null ? Number.POSITIVE_INFINITY : sizeOfLines(text.split('\n'));
    sizes.set(path, size);
    return size;
  };
}

/** The line that a model quotes, in the file it names or else in any other that it was shown. */
export function findLine(
  shown: ReadonlyMap<string, readonly string[]>,
  quote: string,
  path: string,
) {
  const named = shown.get(path);
  for (const [file, lines] of [...(named ? [[path, named] as const] : []), ...shown]) {
    const line = findQuote(lines, quote, 1);
    if (line === null) continue;
    return { path: file, line, code: (lines[line - 1] as string).trim().slice(0, 200) };
  }
  return null;
}

/** Files with line numbers. They share the room, and short ones leave theirs to the others. */
export function showFiles(material: ProjectMaterial, paths: readonly string[], room: number) {
  const blocks: { introduction: string; text: string }[] = [];
  const lines = new Map<string, readonly string[]>();
  const readable = paths.flatMap((path) => {
    const text = material.read(path);
    if (text === null) return [];
    const all = text.split(/\r\n|\n|\r/);
    return [{ path, all, size: sizeOfLines(all) }];
  });
  const shares = new Map<string, number>();
  let left = room;
  for (const [index, { path, size }] of readable.toSorted((a, b) => a.size - b.size).entries()) {
    const share = Math.min(size, left / (readable.length - index));
    shares.set(path, share);
    left -= share;
  }
  for (const { path, all } of readable) {
    let size = 0;
    const end = all.findIndex((line) => {
      size += sizeOfLines([line]);
      return size > (shares.get(path) ?? 0);
    });
    const part = end === -1 ? all : all.slice(0, end);
    if (part.length === 0) continue;
    const rest = part.length < all.length ? ` It shows the first ${part.length} lines.` : '';
    blocks.push({
      introduction: `This is the file ${JSON.stringify(path)}.${rest}`,
      text: numberLines(part),
    });
    lines.set(path, part);
  }
  return { blocks, lines };
}

/** With the line numbers that are added to them. */
function sizeOfLines(lines: readonly string[]): number {
  return lines.reduce((sum, line) => sum + line.length + 6, 0);
}
