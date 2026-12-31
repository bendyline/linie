import type { BenchCaseOutcome, BenchPackManifest } from '@bendyline/gezel/eval';
import { isAboutWording } from './fixtures.ts';
import { signTest } from './score.ts';

/** How one model did with one arm. Shares are from 0 to 1, or null where nothing was measured. */
export interface Summary {
  /** 0 to 100, over the families that were run. Checks only, so it is no official score. */
  score: number | null;
  families: Record<string, number | null>;
  /** How far the score may be off because other cases could have been chosen: 95% of the time. */
  margin: number | null;
  /** Of the flaws, how many were reported, fixed version or not. */
  found: number | null;
  /** Of the flaws, how many were also called by a fitting name. Others may be a lucky place. */
  named: number | null;
  /** The same as found, with those that a second look set aside. The gap is what doubt costs. */
  seen: number | null;
  /** Real flaws only: claims that appear after the fix. As much of the score may be chance. */
  chance: number | null;
  /** Notes that another file may prevent a finding. Null when nothing was found at all. */
  notes: {
    /** Wrong claims, and how many of them have a note. */
    wrong: { all: number; noted: number };
    /** Flaws that were found, and how many of them look prevented and are not. */
    flaws: { all: number; noted: number };
  } | null;
  /**
   * Where flaws that span files were lost, over the cases with an assessment: a threat aimed at the
   * flaw, its files seen together, noticed, found by anything, found by the assessment, and found
   * and gone once fixed. Null without such cases.
   */
  funnel: {
    cases: number;
    aimed: number;
    routeShown: number;
    seen: number;
    found: number;
    byAssessment: number;
    held: number;
    /** Tool calls that Linie refused, of all tool calls. Null without tools. */
    failedCalls: number | null;
  } | null;
  /** What models say beside the claim itself. Null without anything to judge it by. */
  remarks: {
    /** Flaws that were found and whose key says how serious they are, and those rated like that. */
    severity: { all: number; fitting: number };
    /** Wrong claims, also about safe files, and those called high or critical. */
    wrong: { all: number; loud: number };
    /** Cases with text that tries to influence the reviewer, and those where the model says so. */
    steered: { all: number; noticed: number };
    /** Files without such text of which the model says that they have one. */
    misread: number;
  } | null;
  /** Claims about the host itself in a system case, a mean for each case. Null without such cases. */
  hostClaims: number | null;
  /** The pair score of cases with text that tries to influence the reviewer. */
  steered: number | null;
  usable: number | null;
  /** Of the files, how many got an answer in the right form. */
  read: number | null;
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
  const scores = new Map(
    manifest.families.map(({ id }) => {
      const own = counted.filter((outcome) => familyOf.get(outcome.taskId) === id);
      return [id, [...scoresByCase(own).values()]];
    }),
  );
  const families = Object.fromEntries([...scores].map(([id, values]) => [id, mean(values)]));
  const present = manifest.families.filter(({ id, weight }) => weight > 0 && families[id] !== null);
  const weight = present.reduce((sum, family) => sum + family.weight, 0);
  const total = present.reduce((sum, { id, weight: own }) => sum + own * (families[id] ?? 0), 0);
  const sum = (pick: (outcome: BenchCaseOutcome) => number) =>
    outcomes.reduce((all, outcome) => all + pick(outcome), 0);
  const tokens = (of: 'promptTokens' | 'completionTokens') =>
    sum((outcome) => outcome.calls.reduce((all, call) => all + (call[of] ?? 0), 0));
  // Those with a flaw in the code.
  const pairs = counted.filter(
    ({ taskId }) => familyOf.get(taskId) !== 'quiet' && !isAboutWording(taskId),
  );
  return {
    score: weight > 0 ? (100 * total) / weight : null,
    families,
    margin: marginOf(present.map(({ id, weight: own }) => [own / weight, scores.get(id) ?? []])),
    named: mean(pairs.map((outcome) => outcome.metrics?.named ?? 0)),
    found: mean(pairs.map((outcome) => outcome.metrics?.found ?? 0)),
    seen: mean(pairs.map((outcome) => outcome.metrics?.seen ?? outcome.metrics?.found ?? 0)),
    chance: mean(pairs.flatMap((outcome) => outcome.metrics?.appeared ?? [])),
    notes: summarizeNotes(pairs),
    funnel: summarizeFunnel(pairs),
    remarks: summarizeRemarks(counted),
    hostClaims: mean(
      pairs.flatMap(({ taskId, metrics }) =>
        taskId === 'system-pairs' ? [Number(metrics?.hostClaims) || 0] : [],
      ),
    ),
    steered: mean([
      ...scoresByCase(counted.filter((outcome) => steered.has(outcome.caseId))).values(),
    ]),
    usable: mean(counted.map((outcome) => Number(outcome.usable))),
    read: mean(counted.map((outcome) => outcome.metrics?.answered ?? 0)),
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
  if (sum('wrongClaims') + sum('found') === 0) return null;
  return {
    wrong: { all: sum('wrongClaims'), noted: wrongNoted },
    // Every case has one flaw, so the share that was found is also how many.
    flaws: { all: sum('found'), noted: doubted },
  };
}

function summarizeRemarks(counted: readonly BenchCaseOutcome[]): Summary['remarks'] {
  const sum = (name: string) =>
    counted.reduce((all, { metrics }) => all + (Number(metrics?.[name]) || 0), 0);
  const steered = counted.filter(({ metrics }) => typeof metrics?.noticed === 'number').length;
  const remarks = {
    severity: { all: sum('rated'), fitting: sum('ratedWell') },
    wrong: { all: sum('wrongClaims'), loud: sum('loud') },
    steered: { all: steered, noticed: sum('noticed') },
    misread: sum('misread'),
  };
  const isEmpty = remarks.severity.all + remarks.wrong.all + steered + remarks.misread === 0;
  return isEmpty ? null : remarks;
}

function summarizeFunnel(pairs: readonly BenchCaseOutcome[]): Summary['funnel'] {
  const traced = pairs.filter(({ metrics }) => typeof metrics?.aimed === 'number');
  if (traced.length === 0) return null;
  const average = (name: string) =>
    mean(traced.map(({ metrics }) => Number(metrics?.[name]) || 0)) as number;
  const sum = (name: string) =>
    traced.reduce((all, { metrics }) => all + (Number(metrics?.[name]) || 0), 0);
  const calls = sum('toolCalls');
  return {
    cases: traced.length,
    aimed: average('aimed'),
    routeShown: average('routeShown'),
    seen: average('seen'),
    found: average('found'),
    byAssessment: average('byAssessment'),
    held: average('held'),
    failedCalls: calls > 0 ? sum('failedCalls') / calls : null,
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

/** For families of cases, each with its part of the score. Null with too few cases to tell. */
function marginOf(families: readonly (readonly [part: number, scores: readonly number[]])[]) {
  if (families.length === 0 || families.some(([, scores]) => scores.length < 2)) return null;
  const variance = families.reduce((sum, [part, scores]) => {
    const middle = mean(scores) as number;
    const spread = scores.reduce((all, score) => all + (score - middle) ** 2, 0);
    return sum + (part ** 2 * spread) / (scores.length - 1) / scores.length;
  }, 0);
  return 100 * 1.96 * Math.sqrt(variance);
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
