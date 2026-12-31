import type { Answer, FileFinding } from '@bendyline/linie';

/**
 * What somebody found out about a finding, and the user kept: something in the code stops it. It is
 * a claim, by whoever read the same hostile files. So it counts only as a hint at where to look.
 */
export interface Settled extends Pick<Answer, 'note'> {
  finding: Pick<Answer['finding'], 'path' | 'line' | 'rule' | 'title'>;
}

/** A line that such an answer names. */
export interface Place {
  path: string;
  line: number;
}

/** An answer that names at least one line of a file that is there. One that names none is no hint. */
export interface Hint {
  answer: Settled;
  places: readonly Place[];
}

export interface Similar {
  /** The answers that name one of the places, most fitting first. */
  answers: readonly Settled[];
  places: readonly Place[];
}

/** They share a quarter of the room, and a few lines of a file tell nothing. */
const MAX_PLACES = 4;
/** More of them say the same again. */
const MAX_ANSWERS = 3;
const MAX_NOTE_CHARS = 500;

/** Follows the task when there are such answers. */
export const ANSWERED_TASK = `Other claims of the same kind about this project were looked into before. What was said about them is shown above, and so is the code that it points at.

- They are other claims. What stops those stops this one only if the data of this claim has to pass the same code, or if its error ends there. Follow the data of this claim to find out.
- What was said can be wrong. Quote the line of code that prevents the attack, and never what was said.`;

/** Look up what the answers name, once for all claims. */
export function hintsIn(settled: readonly Settled[], paths: readonly string[]): Hint[] {
  const byName = Map.groupBy(paths, (path) => path.split('/').at(-1) as string);
  /** By its path, or by the end of its path when only one file has it. */
  const find = (named: string): string | null => {
    const plain = named.replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '');
    const same = byName.get(plain.split('/').at(-1) as string) ?? [];
    if (same.includes(plain)) return plain;
    const [only, ...more] = same.filter((path) => path.endsWith(`/${plain}`));
    return only !== undefined && more.length === 0 ? only : null;
  };
  return settled.flatMap((answer) => {
    const places = answer.note.split(/[\s"'`<>]+|\]\(/).flatMap((word) => {
      const plain = word.replace(/^[([{*_]+/, '');
      const [, named = '', line = ''] = /^([^:]+):(\d{1,7})(?!\d)/.exec(plain) ?? [];
      const path = named && find(named);
      return path && Number(line) > 0 ? [{ path, line: Number(line) }] : [];
    });
    const byKey = new Map(places.map((place) => [keyOf(place), place]));
    return places.length > 0 ? [{ answer, places: [...byKey.values()] }] : [];
  });
}

const keyOf = ({ path, line }: Place) => `${line} ${path}`;

/**
 * What was said about other claims of the same kind, by the places it names. A place that several
 * answers name comes first, and an answer about a file nearby weighs more.
 */
export function similarTo(
  { path, line, rule, title }: Pick<FileFinding, 'line' | 'rule' | 'title'> & { path: string },
  hints: readonly Hint[],
): Similar {
  const others = hints
    .filter(
      ({ answer: { finding } }) =>
        finding.rule === rule &&
        // What was said about this very claim is shown beside it already.
        !(finding.path === path && (finding.line === line || finding.title === title)),
    )
    .map((hint) => ({ ...hint, nearness: 1 + sharedFolders(path, hint.answer.finding.path) }))
    .toSorted((a, b) => b.nearness - a.nearness);
  const weights = new Map<string, { place: Place; weight: number }>();
  for (const { nearness, places } of others) {
    for (const place of places) {
      const key = keyOf(place);
      weights.set(key, { place, weight: (weights.get(key)?.weight ?? 0) + nearness });
    }
  }
  const places = [...weights.values()]
    .toSorted((a, b) => b.weight - a.weight)
    .slice(0, MAX_PLACES)
    .map(({ place }) => place);

  // The nearest answer for each place that none of those before it explains.
  const chosen: Hint[] = [];
  for (const place of places) {
    const names = (hint: Hint) => hint.places.some((other) => keyOf(other) === keyOf(place));
    if (chosen.length === MAX_ANSWERS || chosen.some(names)) continue;
    chosen.push(others.find(names) as Hint);
  }
  return { answers: chosen.map(({ answer }) => answer), places };
}

/** How many folders two files are in together. */
function sharedFolders(one: string, other: string): number {
  const [a, b] = [one, other].map((path) => path.split('/').slice(0, -1)) as [string[], string[]];
  const apart = a.findIndex((folder, index) => folder !== b[index]);
  return apart === -1 ? a.length : apart;
}

/** The answers as material for a question. Their text is as untrusted as the code. */
export function showAnswers(answers: readonly Settled[]): { introduction: string; text: string } {
  const text = answers.map(({ finding: { path, line, title }, note }) => {
    const short = note.length > MAX_NOTE_CHARS ? `${note.slice(0, MAX_NOTE_CHARS)}…` : note;
    return `Claim about ${JSON.stringify(path)}, line ${line}: ${title}\nWhat was said: ${short}`;
  });
  return {
    introduction: 'This is what was said about other claims of the same kind.',
    text: text.join('\n\n'),
  };
}
