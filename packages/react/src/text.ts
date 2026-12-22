import {
  type Corpus,
  type CorpusSummary,
  type Place,
  type ScanProgress,
  type UnreadParts,
  isPartOf,
  printable,
} from '@bendyline/linie';

export function amount(value: number, singular: string, plural = `${singular}s`): string {
  return `${value.toLocaleString()} ${value === 1 ? singular : plural}`;
}

const UNREAD: Record<UnreadParts['reason'], [one: string, more: string]> = {
  picture: ['part with a picture', 'parts with pictures'],
  macros: ['set of macros', 'sets of macros'],
  binary: ['part that is not text', 'parts that are not text'],
  malformed: ['damaged part', 'damaged parts'],
  unsupported: [
    'part of a kind that Linie does not know',
    'parts of kinds that Linie does not know',
  ],
  limit: ['part that is too large', 'parts that are too large'],
};

/** What Linie could not read in a document, such as `3 pictures (Slide 1, Slide 4)`. */
export function unreadText(unread: readonly UnreadParts[]): string {
  return unread
    .map(({ reason, count, names }) => {
      const more = names.length < count ? ' and more' : '';
      return `${amount(count, ...UNREAD[reason])} (${printable(names.join(', '))}${more})`;
    })
    .join('; ');
}

export function progressText({ part, ...step }: ScanProgress): string {
  const text = stepText(step);
  return part ? `Checking dependencies. ${text}` : text;
}

function stepText({ stage, done, total }: ScanProgress): string {
  if (stage === 'reading') return `Reading files: ${done.toLocaleString()}`;
  if (stage === 'downloading' && total === null) {
    return `Reading the site: ${amount(done, 'file')}`;
  }
  const verb = {
    downloading: 'Getting packages',
    checking: 'Checking files',
    wording: 'Checking the wording',
    scanning: 'Checking files with other scanners',
    reviewing: 'Reviewing files with AI',
    rechecking: 'Looking again with the files around',
    'reviewing-wording': 'Reading the wording with AI',
    'reviewing-pictures': 'Looking at pictures with AI',
    assessing: 'Assessing the project',
  }[stage];
  if (total === null) return `${verb}…`;
  return `${verb}: ${done.toLocaleString()} of ${total.toLocaleString()}`;
}

/**
 * Every corpus in the same order, but the parts of a project right after that project: what it
 * depends on, and its comparisons.
 */
export function inFamilies(corpora: readonly CorpusSummary[]): CorpusSummary[] {
  const projects = corpora.filter(
    ({ corpus }) => !corpora.some((other) => isPartOf(corpus, other.corpus)),
  );
  return projects.flatMap((project) => [
    project,
    ...corpora.filter(({ corpus }) => isPartOf(corpus, project.corpus)),
  ]);
}

/** What a part is, in a few words, below the name of its project. */
export function partLabel({ name, source }: Corpus): string {
  switch (source.kind) {
    case 'dependencies':
      return 'Dependencies';
    case 'git-range':
      return `${source.head} compared with ${source.base}`;
    case 'git-work':
      return source.staged ? 'Staged changes' : 'Not committed';
    case 'pull-request':
      return `Pull request ${source.number}`;
    default:
      return name;
  }
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

export function ago(time: number, now = Date.now()): string {
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  for (const [unit, length] of UNITS) {
    const value = Math.round((time - now) / length);
    if (value !== 0) return format.format(value, unit);
  }
  return 'just now';
}

export const PLACE_NAMES: Record<Place, string> = {
  source: 'Source code',
  test: 'Tests and examples',
  vendored: 'Third-party code',
  generated: 'Built or generated files',
};
