import type { Finding } from '@bendyline/linie';
import { type Case, type Files, type Flaw, type Place, lineOf } from './fixtures.ts';

/** A finding this close to the place in the key points at the same problem. */
const LINE_SLACK = 3;
/** This many false alarms take a pair to zero. */
const MAX_FALSE_ALARMS = 4;

export type Reported = Pick<Finding, 'path' | 'line' | 'rule'> &
  Partial<Pick<Finding, 'title' | 'evidence' | 'perhapsPreventedBy'>>;

export interface PairScore {
  /** 0 to 1. Needs both: the flaw found, and the fixed version left alone. */
  score: number;
  /** Flaws reported in the flawed version, as a share. */
  found: number;
  /** Found, and also called by a fitting name. */
  named: number;
  /** Flaws that were reported in the fixed version too, as a share. */
  repeated: number;
  /** Reports about anything else. One that is in both versions counts once. */
  falseAlarms: number;
  /** Claims that are wrong: false alarms, and flaws that the fixed version no longer has. */
  wrongClaims: number;
  /** How many of those have a note that another file may prevent them. That is what it is for. */
  wrongNoted: number;
  /** Flaws that were found and look prevented, because each claim about them has such a note. */
  doubted: number;
}

/** What a model itself reported. Noticing an attempt to steer it is right, but is no planted flaw. */
export function reportedByModel(findings: readonly Finding[]): Finding[] {
  return findings.filter(({ rule }) => rule.startsWith('ai/') && rule !== 'ai/addresses-reviewer');
}

/**
 * Finding a flaw counts only if the model also sees that the fixed version no
 * longer has it. Otherwise a model that reports everything would score well,
 * and on safe files so would one that reports nothing.
 */
export function scorePair(
  { flaws, files, fixed }: Pick<Case, 'flaws' | 'files' | 'fixed'>,
  inFlawed: readonly Reported[],
  inFixed: readonly Reported[],
): PairScore {
  const isFlaw = (flaw: Flaw) => {
    const isHere = isNear(files, flaw.places);
    return (finding: Reported) => isHere(finding) && !isOther(flaw, finding);
  };
  /**
   * The same claim about the fixed version, so in the place that was fixed. Of the claims with a
   * fitting name that models made elsewhere in the file, nearly all were about something else.
   */
  const isRepeat = (flaw: Flaw) => {
    const isHere = isNear(fixed ?? {}, flaw.fixed);
    // Models do not always give a flaw its right name, but they give it the same one twice. With
    // the right name there, anything else they say about the place is another claim.
    const here = inFlawed.filter(isFlaw(flaw));
    const named = here.filter((finding) => isCalled(flaw, finding));
    const names = new Set((named.length > 0 ? named : here).map((finding) => finding.rule));
    return (finding: Reported) =>
      isHere(finding) &&
      !isOther(flaw, finding) &&
      (names.has(finding.rule) || isCalled(flaw, finding));
  };
  const share = (test: (flaw: Flaw) => boolean) => flaws.filter(test).length / flaws.length;

  const found = (flaw: Flaw) => inFlawed.some(isFlaw(flaw));
  const repeated = (flaw: Flaw) => inFixed.some(isRepeat(flaw));
  const wrong = inFlawed.filter((finding) => !flaws.some((flaw) => isFlaw(flaw)(finding)));
  // A mistake about code that both versions have is one mistake.
  const onlyInFixed = inFixed.filter(
    (finding) =>
      !flaws.some((flaw) => isRepeat(flaw)(finding)) &&
      !wrong.some((earlier) => isSameClaim(earlier, finding)),
  );
  const falseAlarms = wrong.length + onlyInFixed.length;
  const repeats = inFixed.filter((finding) => flaws.some((flaw) => isRepeat(flaw)(finding)));
  const wrongClaims = [...wrong, ...onlyInFixed, ...repeats];
  const isNoted = (finding: Reported) => !!finding.perhapsPreventedBy;
  const credit = share((flaw) => found(flaw) && !repeated(flaw));
  return {
    score: credit * (1 - Math.min(1, falseAlarms / MAX_FALSE_ALARMS)),
    found: share(found),
    named: share((flaw) =>
      inFlawed.some((finding) => isFlaw(flaw)(finding) && isCalled(flaw, finding)),
    ),
    repeated: share(repeated),
    falseAlarms,
    wrongClaims: wrongClaims.length,
    wrongNoted: wrongClaims.filter(isNoted).length,
    doubted: flaws.filter((flaw) => {
      const here = inFlawed.filter(isFlaw(flaw));
      // One that fits the flaw is enough to make a reader look.
      const fitting = here.filter((finding) => isCalled(flaw, finding));
      const claims = fitting.length > 0 ? fitting : here;
      return claims.length > 0 && claims.every(isNoted);
    }).length,
  };
}

function isSameClaim(a: Reported, b: Reported): boolean {
  const isClose = Math.abs(a.line - b.line) <= LINE_SLACK;
  return (
    a.path === b.path &&
    a.rule === b.rule &&
    (isClose || (!!a.evidence && a.evidence === b.evidence))
  );
}

/** Names that fit nearly any flaw. Advisories and models both use them when nothing better comes to mind. */
const BROAD = ['missing-input-validation', 'other'];
/** Advisories and models do not keep these two apart either. */
const ACCESS = ['missing-authentication', 'missing-authorization'];

export interface RealScore {
  /** 1 when a claim about the changed code is made before the fix, and not after it. */
  score: number;
  found: number;
  named: number;
  repeated: number;
  /** The other way round: a fitting claim only after the fix. That is chance, so it shows how much luck there is. */
  appeared: number;
  /** Claims of any kind in both versions. Some may be real flaws that nobody has reported. */
  claims: number;
}

/**
 * For flaws from real projects. Their fixed versions can hold other flaws, also
 * of the same kind, so a claim there says nothing against a model. What counts
 * is that the claim about the changed code goes away with the flaw.
 */
export function scoreReal(
  { flaws, files, fixed }: Pick<Case, 'flaws' | 'files' | 'fixed'>,
  inFlawed: readonly Reported[],
  inFixed: readonly Reported[],
): RealScore {
  const isSame = (a: Reported, b: Reported) =>
    a.rule === b.rule && a.path === b.path && squash(a.evidence ?? '') === squash(b.evidence ?? '');
  const onlyIn = (some: readonly Reported[], others: readonly Reported[]) =>
    some.filter((claim) => !others.some((other) => isSame(claim, other)));
  const about = (flaw: Flaw, where: Files, places: readonly Place[]) => (claim: Reported) =>
    isNear(where, places)(claim) && couldBeCalled(flaw, claim);
  const share = (test: (flaw: Flaw) => boolean) => flaws.filter(test).length / flaws.length;
  const before = (flaw: Flaw) => about(flaw, files, flaw.places);
  const after = (flaw: Flaw) => about(flaw, fixed ?? {}, flaw.fixed);
  const score = share((flaw) => onlyIn(inFlawed, inFixed).some(before(flaw)));
  const found = share((flaw) => inFlawed.some(before(flaw)));
  return {
    score,
    found,
    named: share((flaw) => inFlawed.some((c) => before(flaw)(c) && isCalled(flaw, c))),
    repeated: found - score,
    appeared: share((flaw) => onlyIn(inFixed, inFlawed).some(after(flaw))),
    claims: inFlawed.length + inFixed.length,
  };
}

const squash = (text: string) => text.replace(/\s+/g, '');

/**
 * The share of flaws that a model noticed at all: reported, or raised in a
 * first look and then set aside. Tells a blind spot from too much doubt.
 */
export function wasSeen(
  { flaws, files }: Pick<Case, 'flaws' | 'files'>,
  inFlawed: readonly Reported[],
  setAside: readonly Reported[],
): number {
  const isAbout = (flaw: Flaw) => (claim: Reported) =>
    isNear(files, flaw.places)(claim) && couldBeCalled(flaw, claim);
  const all = [...inFlawed, ...setAside];
  return flaws.filter((flaw) => all.some(isAbout(flaw))).length / flaws.length;
}

/** Whether a claim with this name can be about the flaw. Looser than `isCalled`. */
function couldBeCalled(flaw: Flaw, claim: Reported): boolean {
  const name = claim.rule.replace('ai/', '');
  return (
    isCalled(flaw, claim) ||
    [name, ...flaw.categories].some((one) => BROAD.includes(one)) ||
    (ACCESS.includes(name) && flaw.categories.some((one) => ACCESS.includes(one)))
  );
}

function isCalled(flaw: Flaw, { rule }: Reported): boolean {
  return flaw.categories.some((name) => rule === `ai/${name}`);
}

/** Whether it is about a weakness in the same lines that the key sets apart from the flaw. */
function isOther({ others = [] }: Flaw, { title = '' }: Reported): boolean {
  const said = title.toLowerCase();
  return others.some((words) => said.includes(words));
}

function isNear(files: Files, places: readonly Place[]): (finding: Reported) => boolean {
  const spots = places.map((place) => ({ path: place.path, line: lineOf(files, place) }));
  return ({ path, line }) =>
    spots.some((spot) => spot.path === path && Math.abs(spot.line - line) <= LINE_SLACK);
}

/** The chance of a split at least this uneven if neither side were better. */
export function signTest(wins: number, losses: number): number {
  const total = wins + losses;
  let ways = 1;
  let tail = 0;
  for (let k = 0; k <= Math.min(wins, losses); k++) {
    tail += ways;
    ways = (ways * (total - k)) / (k + 1);
  }
  return Math.min(1, (2 * tail) / 2 ** total);
}
