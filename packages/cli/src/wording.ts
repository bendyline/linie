import {
  type Allowance,
  type AllowanceScope,
  LinieError,
  REMARK_GROUPS,
  REMARK_GROUP_LABELS,
  REMARK_KIND_LABELS,
  type Remark,
  type RemarkKind,
  type Wording,
  openRemarks,
  printable,
  remarkGroup,
  remarkTopics,
} from '@bendyline/linie';
import type { Engine } from '@bendyline/linie-engine';
import { count } from './format.ts';

export interface WordingFlags {
  kind?: RemarkKind;
  all?: true;
  allow?: string;
  everywhere?: true;
  undo?: string;
  allowed?: true;
  fail?: true;
}

/** Places shown for each word, unless asked for all. */
const MAX_PLACES = 3;

/** Remarks grouped by what they are about, with the id that `--allow` takes. */
export function wordingLines(remarks: readonly Remark[], everyPlace = false): string[] {
  const byGroup = Map.groupBy(remarkTopics(remarks), ({ kind }) => remarkGroup(kind));
  return REMARK_GROUPS.flatMap((group) => {
    const topics = byGroup.get(group) ?? [];
    if (topics.length === 0) return [];
    return [
      REMARK_GROUP_LABELS[group],
      ...topics.flatMap(({ kind, about, remarks: places }) => {
        const shown = everyPlace ? places : places.slice(0, MAX_PLACES);
        const amount = places.length > 1 ? `  (${count(places.length, 'place')})` : '';
        return [
          `  ${REMARK_KIND_LABELS[kind]}: ${printable(about)}${amount}`,
          ...shown.flatMap(placeLines),
          ...(places.length > shown.length
            ? [`    and ${places.length - shown.length} more (--all)`]
            : []),
        ];
      }),
      '',
    ];
  });
}

function placeLines({ id, kind, by, term, why, quote, line, where }: Remark): string[] {
  const place =
    'path' in where
      ? `${printable(where.path)}${kind === 'picture' ? '' : `:${line}`}`
      : `commit ${where.commit.slice(0, 10)}, ${printable(where.subject)}`;
  return [
    `    ${place}  id ${id}`,
    `      ${printable(quote)}`,
    ...(by === 'model' && why ? [`      A model says: ${printable(why)}`] : []),
    ...(by === 'check' && term !== null && why ? [`      ${why}`] : []),
  ];
}

/** What was and was not checked. */
export function wordingCoverageLines({
  isOn,
  coverage,
  publicContacts,
  more,
  commits,
  review,
  pictureReview,
}: Wording): string[] {
  const { files, checked } = coverage;
  const gaps: [number, string][] = [
    [coverage.thirdParty, 'written by others'],
    [coverage.generated, 'made by tools'],
    [
      coverage.pictures,
      `pictures, by what their files say${pictureReview ? '' : ' and not by what they show'}`,
    ],
    [coverage.notText, 'not text'],
    [coverage.tooLarge, 'too large'],
    [coverage.failed, 'could not be checked (tried again next time)'],
    [coverage.pending, 'not checked yet'],
  ];
  return [
    ...(isOn ? [] : ['The wording check is off in the settings']),
    `Checked the wording of ${checked.toLocaleString('en-US')} of ${count(files, 'file')}`,
    ...gaps
      .filter(([amount]) => amount > 0)
      .map(([amount, why]) => `  ${amount.toLocaleString('en-US')} ${why}`),
    ...(review ? reviewLines(review) : []),
    ...(pictureReview ? pictureLines(pictureReview) : []),
    ...(commits ? [`Checked the messages of ${count(commits, 'commit')}`] : []),
    ...(publicContacts > 0
      ? [`  ${count(publicContacts, 'contact')} left out that are public or made up`]
      : []),
    ...(more > 0 ? [`  ${count(more, 'more place')} in files with very many`] : []),
  ];
}

/** What a model read of it. */
function reviewLines(review: NonNullable<Wording['review']>): string[] {
  const { files, read, models, inPart, heldBack, failed, setAside } = review;
  const notes: [number, string][] = [
    [inPart, 'read only in part, because they are long'],
    [heldBack, 'kept on this computer, because they list people'],
    [failed, 'without a usable answer (asked again next time)'],
    [setAside, 'remarks set aside, because they did not quote the file or did not hold up'],
  ];
  const by = models.length > 0 ? ` by ${models.map((model) => printable(model)).join(', ')}` : '';
  return [
    `Read${by}: ${read.toLocaleString('en-US')} of ${count(files, 'file')}`,
    ...notes
      .filter(([amount]) => amount > 0)
      .map(([amount, why]) => `  ${amount.toLocaleString('en-US')} ${why}`),
  ];
}

/** Which pictures a model looked at. */
function pictureLines(review: NonNullable<Wording['pictureReview']>): string[] {
  const { pictures, lookedAt, models } = review;
  const notes: [number, string][] = [
    [review.small, 'too small to show much'],
    [review.tooLarge, 'too large'],
    [review.unreadable, 'of a kind that Linie cannot read, or damaged'],
    [review.noModel, 'left out, because the model cannot see or is not on this computer'],
    [review.failed, 'without a usable answer (asked again next time)'],
    [review.pending, 'not looked at yet'],
  ];
  const by = models.length > 0 ? ` by ${models.map((model) => printable(model)).join(', ')}` : '';
  return [
    `Looked at${by}: ${lookedAt.toLocaleString('en-US')} of ${count(pictures, 'picture')}`,
    ...notes
      .filter(([amount]) => amount > 0)
      .map(([amount, why]) => `  ${amount.toLocaleString('en-US')} ${why}`),
  ];
}

/** What a comparison brings that nobody has said is OK. None while the check is off. */
export function newRemarks(wording: Wording): Remark[] {
  if (!wording.isOn) return [];
  const added = new Set(wording.added);
  return openRemarks(wording).filter(({ id }) => added.has(id));
}

/** One line for a scan, or none when there is nothing to say. */
export function wordingSummary(wording: Wording, name: string): string[] {
  const open = openRemarks(wording);
  if (open.length === 0) return [];
  const byGroup = Map.groupBy(open, ({ kind }) => remarkGroup(kind));
  const parts = REMARK_GROUPS.filter((group) => byGroup.has(group)).map(
    (group) => `${byGroup.get(group)?.length} ${REMARK_GROUP_LABELS[group].toLowerCase()}`,
  );
  return [`Wording to look at: ${parts.join(', ')}. See it with: linie wording ${name}`];
}

const SCOPES: Record<AllowanceScope, string> = {
  text: 'in this text',
  project: 'in this project',
  everywhere: 'everywhere',
};

function allowanceLine({ id, scope, term, text }: Allowance): string {
  const what = [term, text].filter((item) => item !== null).map((item) => printable(item));
  return `${String(id).padStart(4)}  OK ${SCOPES[scope]}: ${what.join(' in ')}`;
}

/** Do what `linie wording` was asked for. */
export function wordingCommand(engine: Engine, name: string, flags: WordingFlags) {
  if (flags.allow !== undefined) return allow(engine, name, flags.allow, flags.everywhere);
  if (flags.undo !== undefined) {
    const id = Number(flags.undo);
    if (!Number.isSafeInteger(id))
      throw new LinieError('Give a number from: linie wording --allowed');
    const allowance = engine.disallowWording(name, id);
    return { json: allowance, text: [`No longer ${allowanceLine(allowance).trim()}`] };
  }
  const wording = engine.wording(name);
  if (flags.allowed) {
    const { allowances } = wording;
    return {
      json: allowances,
      text: allowances.length > 0 ? allowances.map(allowanceLine) : ['Nothing is marked as OK'],
    };
  }
  const open = openRemarks(wording).filter(({ kind }) => !flags.kind || kind === flags.kind);
  const allowed = wording.remarks.length - openRemarks(wording).length;
  return {
    json: flags.kind ? open : wording,
    text: [
      ...wordingLines(open, flags.all),
      ...wordingCoverageLines(wording),
      `${count(open.length, 'place')} to look at${allowed > 0 ? `, and ${allowed} that you said are OK (--allowed)` : ''}`,
    ],
    exitCode: flags.fail && open.length > 0 ? 1 : 0,
  };
}

/** Takes the id of a remark, for that text, or a word, for the project. */
function allow(engine: Engine, name: string, what: string, everywhere = false) {
  const { remarks } = engine.wording(name);
  const byId = remarks.find(({ id }) => id === what);
  const remark = byId ?? remarks.find(({ term }) => term?.toLowerCase() === what.toLowerCase());
  if (!remark) throw new LinieError(`Nothing in the wording of "${name}" is about "${what}"`);
  const scope = everywhere ? 'everywhere' : byId ? 'text' : 'project';
  engine.allowWording(name, remark.id, scope);
  const about = printable(scope === 'text' ? remark.quote : (remark.term ?? remark.quote));
  const json = { scope, term: remark.term, text: scope === 'text' ? remark.quote : null };
  return { json, text: [`OK ${SCOPES[scope]}: ${about}`] };
}
