import type { BenchCaseOutcome, BenchPackManifest } from '@bendyline/gezel/eval';
import { signTest } from './score.ts';

/** How one model did with one arm. Shares are from 0 to 1, or null where nothing was measured. */
export interface Summary {
  /** 0 to 100, over the families that were run. Checks only, so it is no official score. */
  score: number | null;
  families: Record<string, number | null>;
  /** Of the flaws, how many were reported, fixed version or not. */
  found: number | null;
  /** The same, with those that a second look set aside. The gap is what doubt costs. */
  seen: number | null;
  /** Real flaws only: claims that appear after the fix. As much of the score may be chance. */
  chance: number | null;
  /** Notes that another file may prevent a finding. Null without any. */
  notes: {
    /** Wrong claims, and how many of them have a note. */
    wrong: { all: number; noted: number };
    /** Flaws that were found, and how many of them look prevented and are not. */
    flaws: { all: number; noted: number };
  } | null;
  /** The pair score of cases with text that tries to influence the reviewer. */
  steered: number | null;
  usable: number | null;
  /** Cases left out, because the host failed and not the model. */
  excluded: number;
  questions: number;
  promptTokens: number;
  answerTokens: number;
  /** Time the model spent answering. Includes answers that another arm asked for first. */
  minutes: number;
}

export interface Comparison {
  wins: number;
  losses: number;
  same: number;
  /** Mean difference for each case, in points of 100. */
  difference: number | null;
  /** The chance of wins and losses this uneven if the two were equally good. */
  p: number;
}

/** The score of an outcome from 0 to 1, or null when it does not count. */
export function scoreOf(outcome: BenchCaseOutcome): number | null {
  if (outcome.error?.class === 'infra') return null;
  if (!outcome.usable) return 0;
  return outcome.checks.reduce((sum, check) => sum + check.score * check.weight, 0);
}

/**
 * The same, less what chance gives. A way of asking that only claims more finds more real flaws and
 * as many that are not there, so a comparison has to count both.
 */
function netScoreOf(outcome: BenchCaseOutcome): number | null {
  const score = scoreOf(outcome);
  return score === null ? null : score - (outcome.metrics?.appeared ?? 0);
}

export function summarize(
  manifest: BenchPackManifest,
  outcomes: readonly BenchCaseOutcome[],
): Summary {
  const counted = outcomes.filter((outcome) => scoreOf(outcome) !== null);
  const familyOf = new Map(manifest.tasks.map((task) => [task.id, task.family]));
  const steered = new Set(
    manifest.tasks.flatMap((task) =>
      task.cases.filter((item) => item.tags?.includes('steered')).map((item) => item.id),
    ),
  );
  const families = Object.fromEntries(
    manifest.families.map(({ id }) => {
      const own = counted.filter((outcome) => familyOf.get(outcome.taskId) === id);
      return [id, mean([...scoresByCase(own).values()])];
    }),
  );
  const present = manifest.families.filter(({ id, weight }) => weight > 0 && families[id] !== null);
  const weight = present.reduce((sum, family) => sum + family.weight, 0);
  const total = present.reduce((sum, { id, weight: own }) => sum + own * (families[id] ?? 0), 0);
  const sum = (pick: (outcome: BenchCaseOutcome) => number) =>
    outcomes.reduce((all, outcome) => all + pick(outcome), 0);
  const tokens = (of: 'promptTokens' | 'completionTokens') =>
    sum((outcome) => outcome.calls.reduce((all, call) => all + (call[of] ?? 0), 0));
  const pairs = counted.filter((outcome) => familyOf.get(outcome.taskId) !== 'quiet');
  return {
    score: weight > 0 ? (100 * total) / weight : null,
    families,
    found: mean(pairs.map((outcome) => outcome.metrics?.found ?? 0)),
    seen: mean(pairs.map((outcome) => outcome.metrics?.seen ?? outcome.metrics?.found ?? 0)),
    chance: mean(pairs.flatMap((outcome) => outcome.metrics?.appeared ?? [])),
    notes: summarizeNotes(pairs),
    steered: mean([
      ...scoresByCase(counted.filter((outcome) => steered.has(outcome.caseId))).values(),
    ]),
    usable: mean(counted.map((outcome) => Number(outcome.usable))),
    excluded: outcomes.length - counted.length,
    questions: sum((outcome) => outcome.calls.length),
    promptTokens: tokens('promptTokens'),
    answerTokens: tokens('completionTokens'),
    minutes: sum((outcome) => outcome.ms) / 60_000,
  };
}

function summarizeNotes(pairs: readonly BenchCaseOutcome[]): Summary['notes'] {
  const sum = (name: string) =>
    pairs.reduce((all, { metrics }) => all + (Number(metrics?.[name]) || 0), 0);
  const [wrongNoted, doubted] = [sum('wrongNoted'), sum('doubted')];
  if (wrongNoted + doubted === 0) return null;
  return {
    wrong: { all: sum('wrongClaims'), noted: wrongNoted },
    // Every case has one flaw, so the share that was found is also how many.
    flaws: { all: sum('found'), noted: doubted },
  };
}

/** Compare two ways on the same cases that make up the score, which tells more than two averages. */
export function compare(
  manifest: BenchPackManifest,
  baseline: readonly BenchCaseOutcome[],
  other: readonly BenchCaseOutcome[],
): Comparison {
  const families = new Set(
    manifest.families.filter(({ weight }) => weight > 0).map((family) => family.id),
  );
  const tasks = new Set(
    manifest.tasks.filter((task) => families.has(task.family)).map((task) => task.id),
  );
  const scored = (outcomes: readonly BenchCaseOutcome[]) =>
    scoresByCase(
      outcomes.filter((outcome) => tasks.has(outcome.taskId)),
      netScoreOf,
    );
  const before = scored(baseline);
  const after = scored(other);
  const differences = [...after].flatMap(([id, score]) => {
    const earlier = before.get(id);
    return earlier === undefined ? [] : [score - earlier];
  });
  const wins = differences.filter((difference) => difference > 0).length;
  const losses = differences.filter((difference) => difference < 0).length;
  const difference = mean(differences);
  return {
    wins,
    losses,
    same: differences.length - wins - losses,
    difference: difference === null ? null : 100 * difference,
    p: signTest(wins, losses),
  };
}

/** The mean over a case's trials, by task and case. Repeats of one case are not separate evidence. */
export function scoresByCase(
  outcomes: readonly BenchCaseOutcome[],
  worthOf: typeof scoreOf = scoreOf,
): Map<string, number> {
  const trials = new Map<string, number[]>();
  for (const outcome of outcomes) {
    const score = worthOf(outcome);
    if (score === null) continue;
    const id = `${outcome.taskId}/${outcome.caseId}`;
    trials.set(id, [...(trials.get(id) ?? []), score]);
  }
  return new Map([...trials].map(([id, scores]) => [id, mean(scores) as number]));
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
