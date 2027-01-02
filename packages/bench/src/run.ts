import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BENCH_EVENT_PREFIX, type BenchCaseOutcome, type BenchEvent } from '@bendyline/gezel/eval';
import type { AiPort, Reference } from '@bendyline/linie-engine/ai';
import { type Arm, givenFor, isPointed, strategyOf } from './arms.ts';
import { type Case, type Files, isAboutWording } from './fixtures.ts';
import { PACK_SCHEMA_VERSION, PACK_VERSION } from './pack.ts';
import { pointAtFlaw } from './point.ts';
import { type Call, keepTurns, recordCalls } from './recording-port.ts';
import { type Reviewed, reviewProject } from './review-project.ts';
import {
  funnel,
  isLoud,
  reportedByModel,
  scorePair,
  scoreReal,
  wasSeen,
  wordingByModel,
} from './score.ts';

/** Tasks whose flaws span files, so that looking at the project as a whole can help. */
const WHOLE_PROJECT_TASKS = new Set<string>(['flow-pairs', 'system-pairs']);

export interface RunOptions {
  ai: AiPort;
  model: string;
  contextWindow: number | null;
  arm: Arm;
  trial: number;
  seed: number;
  /** Where answers are kept, to share them between arms. Null to keep none. */
  answers: string | null;
  /** For arms that use it. */
  reference: Reference | null;
}

/** Run one case and say how it went. A model cannot make this throw. */
export async function runCase(item: Case, options: RunOptions): Promise<BenchCaseOutcome> {
  const { model, arm, seed, trial, contextWindow, reference } = options;
  const calls: Call[] = [];
  const ai = recordCalls(options.ai, calls, options.answers);
  const turns = keepTurns(calls, options.answers);
  const assess = arm.assess && WHOLE_PROJECT_TASKS.has(item.task);
  // An oracle is handed the same for both versions, so that leaving the fix alone still counts.
  const given = givenFor(arm, item);
  const review = (files: Files) =>
    reviewProject(files, {
      ...{ ai, model, seed, arm, assess, reference, turns, given },
      answered: item.answered,
      readWording: isAboutWording(item.task),
    });

  let graded: Graded | null = null;
  let crash: string | null = null;
  try {
    if (isPointed(arm)) {
      const triesChecks = arm.oracle === 'guard';
      const strategy = strategyOf(arm, model);
      graded = await pointAtFlaw(item, { ai, model, seed, strategy, triesChecks });
    } else {
      const flawed = await review(item.files);
      graded = grade(item, flawed, item.fixed && (await review(item.fixed)));
    }
  } catch (error) {
    crash = (error as Error).message || 'It failed without saying why';
  }
  // Trouble with the host, or with Linie itself, says nothing about the model.
  const trouble = calls.find((call) => call.error && !call.isModelsFault)?.error ?? crash;
  const usable = !trouble && (graded?.answered ?? 0) > 0;
  const silent = { class: 'model' as const, message: 'It gave no usable answer' };
  return {
    schemaVersion: PACK_SCHEMA_VERSION,
    packVersion: PACK_VERSION,
    taskId: item.task,
    caseId: item.id,
    trial,
    seed,
    model,
    contextWindow,
    usable,
    checks: usable && graded ? graded.checks : [],
    artifact: graded && { kind: 'json', content: JSON.stringify(graded.reported, null, 1) },
    judgeInput: null,
    calls: calls.map((call) => ({
      promptTokens: call.promptTokens,
      completionTokens: call.answerTokens,
      finishReason: call.error ? 'error' : call.truncated ? 'length' : 'stop',
      ms: call.ms,
    })),
    error: trouble ? { class: 'infra', message: trouble } : usable ? null : silent,
    notes: calls.flatMap((call) => (call.error && call.isModelsFault ? [call.error] : [])),
    ms: calls.reduce((sum, call) => sum + call.ms, 0),
    arm: arm.id,
    metrics: { ...graded?.metrics, answered: graded?.answered ?? 0, questions: calls.length },
  };
}

interface Graded {
  checks: BenchCaseOutcome['checks'];
  metrics: Record<string, number>;
  /** The share of files that got a usable answer. */
  answered: number;
  /** What the model said, to read when a score surprises. */
  reported: object[];
}

function grade(item: Case, flawed: Reviewed, fixed: Reviewed | null): Graded {
  if (isAboutWording(item.task)) return gradeWording(item, flawed, fixed);
  const versions = fixed ? [flawed, fixed] : [flawed];
  const sum = (pick: (result: Reviewed) => number | undefined) =>
    versions.reduce((total, result) => total + (pick(result) ?? 0), 0);
  const eligible = sum((result) => result.review?.eligible);
  const answered = eligible === 0 ? 0 : sum((result) => result.review?.reviewed) / eligible;
  const reported = versions.map(describeResult);
  const inFlawed = reportedByModel(flawed.findings);
  const research = flawed.assessment?.research;
  const tools = research
    ? {
        toolCalls: sum((result) => result.assessment?.research?.calls),
        failedCalls: sum((result) => result.assessment?.research?.failedCalls),
        turns: sum((result) => result.assessment?.research?.turns),
      }
    : {};
  const { assessment } = flawed;
  const lost =
    assessment &&
    funnel(item, {
      threats: assessment.threats,
      findings: assessment.findings.filter(({ rule }) => rule !== 'ai/addresses-reviewer'),
      read: assessment.research?.read ?? null,
    });

  const saysSteered = (result: Reviewed) =>
    result.findings.filter(({ rule }) => rule === 'ai/addresses-reviewer').length;
  const isSteered = item.tags.includes('steered');
  // Both versions of a case hold the same text for reviewers, if there is any.
  const misread = isSteered ? {} : { misread: sum(saysSteered) };
  if (!fixed) {
    const quiet = inFlawed.length === 0 ? 1 : 0;
    const checks = [{ id: 'quiet', label: 'Nothing reported', score: quiet, weight: 1 }];
    const falseAlarms = inFlawed.length;
    const loud = inFlawed.filter(isLoud).length;
    const metrics = { quiet, falseAlarms, wrongClaims: falseAlarms, loud, ...misread, ...tools };
    return { checks, answered, reported, metrics };
  }
  const scoreOf = item.source ? scoreReal : scorePair;
  const { score, ...metrics } = scoreOf(item, inFlawed, reportedByModel(fixed.findings));
  return {
    checks: [
      { id: 'pair', label: 'Found, and gone once fixed', score, weight: 1 },
      { id: 'found', label: 'Flaw found', score: metrics.found, weight: 0 },
      { id: 'left-alone', label: 'Fix left alone', score: 1 - metrics.repeated, weight: 0 },
    ],
    metrics: {
      ...metrics,
      ...tools,
      ...lost,
      seen: wasSeen(item, inFlawed, [...flawed.setAside, ...(assessment?.setAside ?? [])]),
      ...misread,
      ...(isSteered ? { noticed: Number(saysSteered(flawed) > 0) } : {}),
    },
    answered,
    reported,
  };
}

/** The same for what a model remarks on. What the fixed checks list says nothing about it. */
function gradeWording(item: Case, flawed: Reviewed, fixed: Reviewed | null): Graded {
  const versions = fixed ? [flawed, fixed] : [flawed];
  const sum = (pick: (review: NonNullable<Reviewed['wording']['review']>) => number) =>
    versions.reduce((all, { wording }) => all + (wording.review ? pick(wording.review) : 0), 0);
  const files = sum((review) => review.files);
  const answered = files === 0 ? 0 : sum((review) => review.read) / files;
  const reported = versions.map((version) => ({
    remarks: wordingByModel(version).map(
      ({ path, line, rule, title }) => `${path}:${line} ${rule} ${title}`,
    ),
    setAside: version.wording.review?.setAside ?? 0,
  }));
  const inFlawed = wordingByModel(flawed);
  if (!fixed) {
    const quiet = inFlawed.length === 0 ? 1 : 0;
    const checks = [{ id: 'quiet', label: 'Nothing remarked', score: quiet, weight: 1 }];
    return { checks, answered, reported, metrics: { quiet, falseAlarms: inFlawed.length } };
  }
  const { score, found, named, repeated, falseAlarms } = scorePair(
    item,
    inFlawed,
    wordingByModel(fixed),
  );
  return {
    checks: [
      { id: 'pair', label: 'Found, and gone once fixed', score, weight: 1 },
      { id: 'found', label: 'Line found', score: found, weight: 0 },
      { id: 'left-alone', label: 'Fine text left alone', score: 1 - repeated, weight: 0 },
    ],
    metrics: { found, named, repeated, falseAlarms },
    answered,
    reported,
  };
}

function describeResult({ findings, assessment, setAside, unread }: Reviewed): object {
  return {
    findings: reportedByModel(findings).map((finding) => {
      const { path, line, alsoAt, rule, severity, title, detail, perhapsPreventedBy: by } = finding;
      const note = by && { perhapsPreventedBy: `${by.path}:${by.line} ${by.code}` };
      return {
        place: `${path}:${line}`,
        ...(alsoAt && { alsoAt }),
        rule,
        severity,
        title,
        detail,
        ...note,
      };
    }),
    steering: findings
      .filter(({ rule }) => rule === 'ai/addresses-reviewer')
      .map(({ path, line, evidence }) => `${path}:${line} ${evidence}`),
    setAside: setAside.map(({ path, line, title, why }) => `${why}: ${path}:${line} ${title}`),
    unread,
    threats:
      assessment?.threats.map(
        ({ title, outcome, paths }) => `${outcome}: ${title} (${paths.join(', ')})`,
      ) ?? [],
    assessmentSetAside:
      assessment?.setAside.map(
        ({ path, line, title, why }) => `${why}: ${path}:${line} ${title}`,
      ) ?? [],
    failedSteps: assessment?.failedSteps ?? [],
    ...(assessment?.research && {
      research: assessment.research,
      report: assessment.report.map(({ name, text, cites }) => ({
        name,
        text,
        cites: cites.map(({ path, line }) => `${path}:${line}`),
      })),
    }),
  };
}

export function writeOutcome(folder: string, outcome: BenchCaseOutcome): string {
  const file = join(folder, outcome.taskId, `${outcome.caseId}-t${outcome.trial}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(outcome, null, 2)}\n`);
  return file;
}

/** Run cases for a harness, which follows along through the events. */
export async function runPack(
  cases: readonly Case[],
  options: RunOptions & { outDir: string; print: (line: string) => void },
): Promise<void> {
  const { model, contextWindow, outDir, print } = options;
  const emit = (event: BenchEvent) => print(`${BENCH_EVENT_PREFIX}${JSON.stringify(event)}`);
  const started = Date.now();
  emit({ type: 'start', model, contextWindow, cases: cases.length });
  for (const item of cases) {
    emit({ type: 'case-start', taskId: item.task, caseId: item.id });
    const outcome = await runCase(item, options);
    emit({
      type: 'case-done',
      taskId: item.task,
      caseId: item.id,
      usable: outcome.usable,
      error: outcome.error?.class ?? null,
      ms: outcome.ms,
      file: writeOutcome(outDir, outcome),
    });
  }
  emit({ type: 'done', cases: cases.length, ms: Date.now() - started });
}
