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

export type SizeOf = (path: string) => number;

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
export function showFiles(
  material: Pick<ProjectMaterial, 'read'>,
  paths: readonly string[],
  room: number,
) {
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

/**
 * Files with line numbers, each around the lines that matter. A file that fits
 * its share of the room is shown whole. `lines` holds every line shown, and
 * `byFile` those of each file at their own place, with nothing before the first.
 */
export function showAround(
  read: (path: string) => string | null,
  places: readonly { path: string; line: number }[],
  room: number,
) {
  const wanted = new Map<string, number[]>();
  for (const { path, line } of places) wanted.set(path, [...(wanted.get(path) ?? []), line]);
  const blocks: { introduction: string; text: string }[] = [];
  const lines: string[] = [];
  const byFile = new Map<string, readonly string[]>();
  const share = room / Math.max(1, wanted.size);
  for (const [path, at] of wanted) {
    const text = read(path);
    if (text === null) continue;
    const all = text.split(/\r\n|\n|\r/);
    const [from, to] = windowOf(all, at, share);
    const part = all.slice(from - 1, to);
    const whole = from === 1 && to === all.length;
    blocks.push({
      introduction: whole
        ? `This is the file ${JSON.stringify(path)}.`
        : `This is part of the file ${JSON.stringify(path)}, lines ${from} to ${to} of ${all.length}.`,
      text: numberLines(part, from - 1),
    });
    for (const line of part) lines.push(line);
    byFile.set(path, [...Array<string>(from - 1).fill(''), ...part]);
  }
  return { blocks, lines, byFile };
}

/** The first and last line to show, counted from 1: the lines wanted, and as many around them as fit. */
function windowOf(
  all: readonly string[],
  wanted: readonly number[],
  room: number,
): [number, number] {
  const inFile = wanted.map((line) => Math.min(Math.max(line, 1), all.length));
  let from = Math.min(...inFile);
  let to = Math.max(...inFile);
  // Too far apart to show both, so the first one, which is what the claim is about.
  if (sizeOfLines(all.slice(from - 1, to)) > room) {
    from = inFile[0] ?? 1;
    to = from;
  }
  let size = sizeOfLines(all.slice(from - 1, to));
  for (let grew = true; grew; ) {
    grew = false;
    const before = from > 1 ? sizeOfLines([all[from - 2] ?? '']) : Number.POSITIVE_INFINITY;
    if (size + before <= room) {
      from -= 1;
      size += before;
      grew = true;
    }
    const after = to < all.length ? sizeOfLines([all[to] ?? '']) : Number.POSITIVE_INFINITY;
    if (size + after <= room) {
      to += 1;
      size += after;
      grew = true;
    }
  }
  return [from, to];
}

/** With the line numbers that are added to them. */
function sizeOfLines(lines: readonly string[]): number {
  return lines.reduce((sum, line) => sum + line.length + 6, 0);
}
