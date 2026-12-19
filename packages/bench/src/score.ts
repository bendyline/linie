import type { Finding } from '@bendyline/linie';
import { type Case, type Files, type Flaw, type Place, lineOf } from './fixtures.ts';

/** A finding this close to the place in the key points at the same problem. */
const LINE_SLACK = 3;
/** This many false alarms take a pair to zero. */
const MAX_FALSE_ALARMS = 4;

export type Reported = Pick<Finding, 'path' | 'line' | 'rule'>;

export interface PairScore {
  /** 0 to 1. Needs both: the flaw found, and the fixed version left alone. */
  score: number;
  /** Flaws reported in the flawed version, as a share. */
  found: number;
  /** Found, and also called by a fitting name. */
  named: number;
  /** Flaws that were reported in the fixed version too, as a share. */
  repeated: number;
  /** Reports about anything else, in both versions. */
  falseAlarms: number;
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
  const isFlaw = (flaw: Flaw) => isNear(files, flaw.places);
  const isRepeat = (flaw: Flaw) => {
    const isHere = isNear(fixed ?? {}, flaw.fixed);
    const paths = new Set([...flaw.places, ...flaw.fixed].map((place) => place.path));
    // `other` fits anything, so it says nothing about being the same problem.
    return (finding: Reported) =>
      isHere(finding) ||
      (paths.has(finding.path) && isCalled(flaw, finding) && finding.rule !== 'ai/other');
  };
  const share = (test: (flaw: Flaw) => boolean) => flaws.filter(test).length / flaws.length;

  const found = (flaw: Flaw) => inFlawed.some(isFlaw(flaw));
  const repeated = (flaw: Flaw) => inFixed.some(isRepeat(flaw));
  const falseAlarms =
    inFlawed.filter((finding) => !flaws.some((flaw) => isFlaw(flaw)(finding))).length +
    inFixed.filter((finding) => !flaws.some((flaw) => isRepeat(flaw)(finding))).length;
  const credit = share((flaw) => found(flaw) && !repeated(flaw));
  return {
    score: credit * (1 - Math.min(1, falseAlarms / MAX_FALSE_ALARMS)),
    found: share(found),
    named: share((flaw) =>
      inFlawed.some((finding) => isFlaw(flaw)(finding) && isCalled(flaw, finding)),
    ),
    repeated: share(repeated),
    falseAlarms,
  };
}

function isCalled(flaw: Flaw, { rule }: Reported): boolean {
  return flaw.categories.some((name) => rule === `ai/${name}`);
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
