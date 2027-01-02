import { PROBES, PROBE_IDS, type ProbeId } from './catalog.ts';
import { type Growth, slowPatterns } from './slow-patterns.ts';

/** Finds the places in a file that a probe asks about. Reads the text only, and never runs it. */

export interface Place {
  probe: ProbeId;
  /** Counted from 1. */
  line: number;
  /** What Linie already knows about it. Its own words, and nothing from the file. */
  known?: string;
}

/** Of one kind in one file. Whoever has more of them repeats the same thing, or wants to hide one. */
export const MAX_PLACES = 40;

/**
 * Lines that are all comment, and lines that only bring names in. Whoever wants to hide something puts
 * it behind one of these, so nothing else may stand on the line.
 */
const COMMENT = /^\s*(?:\/\/|#(?:\s|!)|<!--(?!.*-->\s*\S)|\/\*(?!.*\*\/\s*\S))/;
const IMPORT =
  /^\s*(?:import\b(?!\s*\()|export\s+(?:type\s+)?[*{])[^;()]*['"][^'"]*['"]\s*;?\s*$|^\s*(?:from\s+\S+\s+)?import\s[^;()'"]*;?\s*$/;
/** A further line of a comment that began before. Elsewhere, a `*` multiplies. */
const MORE_COMMENT = /^\s*(?!.*\*\/\s*\S)\*/;

/** Which lines hold code that does something. */
function codeLines(lines: readonly string[]): boolean[] {
  let isInside = false;
  return lines.map((line) => {
    const isComment = COMMENT.test(line) || (isInside && MORE_COMMENT.test(line));
    isInside = isComment && !line.includes('*/') && (isInside || /^\s*\/\*/.test(line));
    return !isComment && !IMPORT.test(line);
  });
}

const GROWTH: Record<Growth, string> = {
  exponential: 'exponential: each further character multiplies the time',
  cubic: 'cube: twice the text takes eight times as long, or longer',
  quadratic: 'square: twice the text takes four times as long',
};

/** Functions by name, wherever a language declares them. */
const FUNCTION =
  /\b(?:(?:function\*?|def|func|fn|fun)\s+|(?:const|let|var)\s+(?=[\w$]+\s*=\s*(?:async\s*)?(?:function\b|\(|[\w$]+\s*=>)))([A-Za-z_$][\w$]*)/;
/** One of a class. It gets to itself only by way of its object. */
const METHOD =
  /^\s+(?:(?:private|public|protected|static|async|override)\s+)*(#?[A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{=]{1,80})?\{/;
const NOT_A_NAME = /^(?:if|for|while|switch|catch|return|function|constructor|super|with)$/;
const MAX_BODY = 400;
/** Lines to look at in one file, as functions within functions are looked at again. */
const MAX_LINES_READ = 100_000;

const indentOf = (line: string) => line.length - line.trimStart().length;

/** The first line of each function that names itself in its own body, as those do that call themselves. */
function selfCalls(lines: readonly string[], isCode: readonly boolean[]): number[] {
  const found: number[] = [];
  let left = MAX_LINES_READ;
  for (const [index, line] of lines.entries()) {
    if (!isCode[index]) continue;
    const plain = FUNCTION.exec(line)?.[1];
    const name = plain ?? METHOD.exec(line)?.[1];
    if (!name || NOT_A_NAME.test(name)) continue;
    const before = `${plain ? '(?<![\\w$#.])|\\.\\.\\.|' : ''}\\b(?:this|self|cls)\\??\\.`;
    const isItself = new RegExp(`(?:${before})${name.replaceAll('$', '\\$')}(?![\\w$:])`);
    const indent = indentOf(line);
    let calls = isItself.test(line.slice(line.indexOf(name) + name.length));
    for (let at = index + 1; !calls && at < lines.length && at <= index + MAX_BODY; at++) {
      if (--left <= 0) return found;
      const text = lines[at] as string;
      // The body ends where something else starts at the same depth, and not at a closing bracket.
      if (text.trim() !== '' && indentOf(text) <= indent && !/^\s*[)\]}]/.test(text)) break;
      calls = isCode[at] === true && isItself.test(text);
    }
    if (calls) found.push(index + 1);
  }
  return found;
}

/** The places in a file that these probes ask about, by probe and then by line. */
export function findPlaces(
  probes: readonly ProbeId[],
  path: string,
  lines: readonly string[],
): Place[] {
  if (probes.length === 0) return [];
  const isCode = codeLines(lines);
  return PROBE_IDS.filter((id) => probes.includes(id)).flatMap((probe): Place[] => {
    const { places, onlyWith } = PROBES[probe];
    if (onlyWith && !lines.some((line) => onlyWith.test(line))) return [];
    if (places === 'slow-patterns') {
      return [...slowPatterns(path, lines)].map(([line, growth]) => ({
        ...{ probe, line },
        known: GROWTH[growth],
      }));
    }
    if (places === 'calls-itself') return selfCalls(lines, isCode).map((line) => ({ probe, line }));
    return lines.flatMap((text, index) =>
      isCode[index] && places.test(text) ? [{ probe, line: index + 1 }] : [],
    );
  });
}
