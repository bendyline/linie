import { hash } from 'node:crypto';
import { type FileFinding, SEVERITIES } from '@bendyline/linie';
import { PROBES, type ProbeId } from './catalog.ts';

/**
 * A probe asks about each place by itself, so one mistake that three lines of a function share comes
 * back as three claims. Here they become one finding that names every line.
 */

/** Names for many weaknesses. Two claims with such a name may be about different ones. */
const BROAD = new Set(
  ['denial-of-service', 'missing-input-validation', 'other'].map((name) => `ai/${name}`),
);

const indentOf = (line: string) => line.length - line.trimStart().length;
/** Holds functions, and is none. Also an object that lists them. */
const CONTAINER =
  /^\s*(?:(?:export|default|abstract|public|private|static|final|declare|pub)\s+)*(?:class|interface|namespace|module|impl|trait|struct|object|extension)\b|(?:=|\bdefault)\s*\{\s*$/;
/** Belongs to what stands above it at the same depth: an end, a brace of its own, or another branch. */
const CONTINUES = /^\s*(?:[)\]}{]|(?:else|elif|except|catch|finally|rescue|ensure|end)\b)/;
const COMMENT = /^\s*(?:\/\/|\/\*|\*|#(?:\s|!|$))/;
/** Stands above what it is about, and begins it. */
const DECORATOR = /^\s*@\w/;

/**
 * For each line, where the function that holds it begins, counted from 0. Goes by how the code is
 * indented, so it works for most languages. Code that is indented badly is split too much, and then
 * claims stay apart.
 */
export function functionStarts(lines: readonly string[]): number[] {
  const open: { indent: number; start: number; isContainer: boolean }[] = [];
  let decorated: { indent: number; start: number } | null = null;
  let start = 0;
  return lines.map((line, index) => {
    if (line.trim() === '' || COMMENT.test(line)) return start;
    const indent = indentOf(line);
    const isMore = CONTINUES.test(line);
    while ((open.at(-1)?.indent ?? -1) > indent) open.pop();
    const above = open.at(-1);
    if (isMore && above?.indent === indent) {
      start = above.start;
      return start;
    }
    if (above?.indent === indent) open.pop();
    const parent = open.at(-1);
    const isOwn = !parent || parent.isContainer;
    const begins = decorated?.indent === indent ? decorated.start : index;
    start = isOwn ? begins : parent.start;
    decorated = DECORATOR.test(line) ? { indent, start: begins } : null;
    open.push({ indent, start, isContainer: isOwn && CONTAINER.test(line) });
    return start;
  });
}

const rank = ({ severity }: FileFinding) => SEVERITIES.indexOf(severity);

const contentOf = ({ evidence, around = '' }: FileFinding) => `${evidence}\0${around}`;

/**
 * Put what a probe said into an earlier finding about the same weakness in the same function. What the
 * model raised by itself is never put together with other such claims, only with those of probes.
 * No line gets lost: the finding lists them all.
 */
export function mergeRepeats(
  findings: readonly FileFinding[],
  probeOf: ReadonlyMap<FileFinding, ProbeId>,
  lines: readonly string[],
): FileFinding[] {
  if (probeOf.size === 0) return [...findings];
  const starts = functionStarts(lines);
  const startOf = ({ line }: FileFinding) => starts[line - 1];
  const isSame = (a: FileFinding, b: FileFinding) => {
    const [one, other] = [probeOf.get(a), probeOf.get(b)];
    return a.rule === b.rule && startOf(a) === startOf(b) && (!BROAD.has(a.rule) || one === other);
  };
  const merged = new Map<FileFinding, FileFinding[]>();
  const own = findings.filter((finding) => !probeOf.has(finding));
  for (const finding of own) merged.set(finding, []);
  for (const finding of findings) {
    const probe = probeOf.get(finding);
    if (!probe) continue;
    // Every slow pattern has to be rewritten by itself.
    const isItsOwn = PROBES[probe].places === 'slow-patterns';
    const fitting = isItsOwn
      ? []
      : [...merged.keys()].filter((earlier) => isSame(earlier, finding));
    const far = (earlier: FileFinding) => Math.abs(earlier.line - finding.line);
    const [nearest] = fitting.toSorted((a, b) => far(a) - far(b));
    if (nearest) merged.get(nearest)?.push(finding);
    else merged.set(finding, []);
  }
  return findings.flatMap((finding) => {
    const repeats = merged.get(finding);
    if (!repeats) return [];
    const others = repeats
      .filter(({ line }, at) => repeats.findIndex((other) => other.line === line) === at)
      .filter(({ line }) => line !== finding.line)
      .toSorted((a, b) => a.line - b.line);
    if (others.length === 0) return [finding];
    const alsoAt = others.map(({ line }) => line);
    const worst = [finding, ...repeats].toSorted((a, b) => rank(b) - rank(a))[0] as FileFinding;
    const places = `The same weakness is at ${alsoAt.length === 1 ? 'line' : 'lines'} ${alsoAt.join(', ')}.`;
    return [
      {
        ...finding,
        severity: worst.severity,
        detail: `${finding.detail} ${places}`.trim(),
        alsoAt,
        // What the user decides about a finding holds while this stays the same. With a further line
        // it is another finding, or the decision would hide that line.
        around: hash('sha256', [finding, ...others].map(contentOf).join('\0')).slice(0, 16),
      },
    ];
  });
}
