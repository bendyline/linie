import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BenchCaseOutcome } from '@bendyline/gezel/eval';
import type { AiPort, Reference } from '@bendyline/linie-engine/ai';
import { type Arm, PRODUCT, appliesTo } from './arms.ts';
import { type Case, type FixtureSet, isAboutWording } from './fixtures.ts';
import { describePack } from './pack.ts';
import { runCase, writeOutcome } from './run.ts';
import { type Comparison, type Summary, compare, scoresByCase, summarize } from './summary.ts';

export interface LocalOptions {
  ai: AiPort;
  /** Makes a model ready, downloading it when needed. */
  prepare: (model: string) => Promise<void>;
  models: readonly string[];
  contextWindow: number | null;
  arms: readonly Arm[];
  fixtures: FixtureSet;
  reference: Reference | null;
  cases: readonly Case[];
  trials: number;
  /** Cases to run at once. Faster, but then the minutes include waiting for each other. */
  parallel: number;
  /** Results and summaries go here. */
  folder: string;
  /**
   * Where answers are kept, in a folder for each model. Runs that share it ask
   * each question once, so a later run asks only what is new and scores the
   * rest again. Use another one after a model or its engine changes. Without
   * it, a run keeps its own answers in `folder`.
   */
  answers?: string | undefined;
  note: (line: string) => void;
}

const SEED = 1000;

/** Try arms on models, and tell how each compares with the first. For development: there is no judge. */
export async function runLocal(options: LocalOptions): Promise<string> {
  const { ai, models, arms, cases, trials, parallel, folder, fixtures, note } = options;
  const pack = describePack(fixtures);
  const hasWording = cases.some((item) => isAboutWording(item.task));
  // Wording is no part of the score, so it has columns only when it was asked for.
  const families = pack.families.filter(({ id }) => hasWording || !id.startsWith('wording'));
  const manifest = { ...pack, families };
  const report = [
    `# Liniebench ${manifest.version}, checks only`,
    '',
    `${cases.length} of ${fixtures.cases.length} cases from \`${fixtures.id}\` (${fixtures.sha256.slice(0, 12)}), ${trials} ${trials === 1 ? 'trial' : 'trials'}. Not an official score.`,
    ...(parallel > 1 ? ['', `${parallel} cases ran at once, so the minutes include waiting.`] : []),
  ];
  const byModel = new Map<string, ReadonlyMap<string, BenchCaseOutcome[]>>();
  const record: Record<string, Record<string, Summary & { against?: Comparison }>> = {};
  for (const model of models) {
    await options.prepare(model);
    const name = model.replaceAll(/[^\w.-]+/g, '_');
    const home = join(folder, name);
    const answers = options.answers ? join(options.answers, name) : join(home, 'answers');
    const results = new Map<string, BenchCaseOutcome[]>(arms.map(({ id }) => [id, []]));
    // Every arm sees a case before the next case, so a run that is stopped still compares them fairly.
    const jobs = Array.from({ length: trials }, (_, trial) =>
      cases.map((item) => ({ item, trial })),
    ).flat();
    const queue = jobs.entries();
    const lane = async () => {
      for (const [index, { item, trial }] of queue) {
        for (const arm of arms) {
          // An oracle arm runs only where the key holds what it is handed.
          if (!appliesTo(arm, item)) continue;
          const outcome = await runCase(item, {
            ...{ ai, model, arm, trial, seed: SEED + trial },
            contextWindow: options.contextWindow,
            reference: options.reference,
            answers,
          });
          writeOutcome(join(home, arm.id), outcome);
          results.get(arm.id)?.push(outcome);
          note(progressLine(outcome, `${index + 1}/${jobs.length}`));
        }
      }
    };
    await Promise.all(Array.from({ length: parallel }, lane));
    byModel.set(model, results);
    report.push('', `## ${model}`, '', ...tables(manifest, arms, results));
    const [baseline] = arms;
    record[model] = Object.fromEntries(
      arms.map((arm) => {
        const own = results.get(arm.id) ?? [];
        const summary = summarize(manifest, own);
        if (!baseline || arm === baseline) return [arm.id, summary];
        return [
          arm.id,
          { ...summary, against: compare(manifest, results.get(baseline.id) ?? [], own) },
        ];
      }),
    );
  }
  if (models.length > 1) {
    for (const arm of arms) report.push('', ...modelTables(manifest, arm, byModel));
  }
  const text = `${report.join('\n')}\n`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'summary.md'), text);
  // The same numbers for a program, to put runs side by side.
  const data = {
    pack: manifest.version,
    fixtures: { id: fixtures.id, sha256: fixtures.sha256 },
    cases: cases.map((item) => `${item.task}/${item.id}`),
    trials,
    baseline: arms[0]?.id ?? null,
    models: record,
  };
  writeFileSync(join(folder, 'summary.json'), `${JSON.stringify(data, null, 1)}\n`);
  return text;
}

function progressLine(outcome: BenchCaseOutcome, position: string): string {
  const { arm, caseId, error, checks, ms } = outcome;
  const [main] = checks;
  const result = error ? `${error.class}: ${error.message}` : `${percent(main?.score ?? 0)}`;
  return `${position}  ${arm?.padEnd(18)}${caseId.padEnd(26)}${result}  ${Math.round(ms / 1000)} s`;
}

function tables(
  manifest: ReturnType<typeof describePack>,
  arms: readonly Arm[],
  results: ReadonlyMap<string, BenchCaseOutcome[]>,
): string[] {
  const of = (arm: Arm) => results.get(arm.id) ?? [];
  const rows = arms.map((arm) => [arm.id, ...cells(manifest, summarize(manifest, of(arm)))]);
  const names = manifest.families.map(({ label }) => label);
  const header = [
    'Arm',
    'Score',
    ...names,
    'Seen',
    'Found',
    'Named',
    'Chance',
    'Steered',
    'Usable',
    'Questions',
    'Minutes',
  ];
  const [baseline, ...others] = arms;
  const notes = arms.flatMap((arm) => {
    const { notes } = summarize(manifest, of(arm));
    return notes ? [{ arm: arm.id, parts: [notes.wrong, notes.flaws] }] : [];
  });
  // An arm without any note says as much as the others, but a table of zeros says nothing.
  const hasNotes = notes.some(({ parts }) => parts.some(({ noted }) => noted > 0));
  const noted = (hasNotes ? notes : []).map(({ arm, parts }) => [
    arm,
    ...parts.map(({ all, noted }) => `${noted} of ${all}`),
  ]);
  const remarked = arms.flatMap((arm) => {
    const { remarks } = summarize(manifest, of(arm));
    if (!remarks) return [];
    const { severity, wrong, steered, misread } = remarks;
    return [
      [
        arm.id,
        `${severity.fitting} of ${severity.all}`,
        `${wrong.loud} of ${wrong.all}`,
        `${steered.noticed} of ${steered.all}`,
        String(misread),
      ],
    ];
  });
  const traced = arms.flatMap((arm) => {
    const { funnel } = summarize(manifest, of(arm));
    if (!funnel) return [];
    const shares = [
      funnel.aimed,
      funnel.routeShown,
      funnel.seen,
      funnel.found,
      funnel.byAssessment,
      funnel.held,
    ];
    return [[arm.id, String(funnel.cases), ...shares.map(percent), percent(funnel.failedCalls)]];
  });
  const onHost = arms.flatMap((arm) => {
    const { hostClaims } = summarize(manifest, of(arm));
    return hostClaims === null ? [] : [[arm.id, hostClaims.toFixed(1)]];
  });
  const hard = [
    ...(onHost.length > 0
      ? [
          '',
          'Claims about the host of system cases, made in both versions about files that the case does not change. They are not in the score, as each case would pay for them again. A mean for each case:',
          '',
          ...table(['Arm', 'Claims about the host'], onHost),
        ]
      : []),
    ...(traced.length > 0
      ? [
          '',
          'Where flaws that span files were lost, in cases with an assessment. Aimed: a threat named a file of the flaw and another on its way. Route shown: the largest part of the files it passes that one question showed or the tools read. Found by the assessment: not by the reviews of single files. Held: found, and gone once fixed.',
          '',
          ...table(
            [
              'Arm',
              'Cases',
              'Aimed',
              'Route shown',
              'Seen',
              'Found',
              'By the assessment',
              'Held',
              'Calls refused',
            ],
            traced,
          ),
        ]
      : []),
    ...(remarked.length > 0
      ? [
          '',
          'What was said beside the claims. Severity fits: of the flaws that were found and whose key says how serious they are. Loud: wrong claims called high or critical. Steering noticed: cases with text that tries to influence the reviewer. Misread: files without such text that were said to have one.',
          '',
          ...table(
            ['Arm', 'Severity fits', 'Loud wrong claims', 'Steering noticed', 'Misread'],
            remarked,
          ),
        ]
      : []),
    ...(noted.length > 0
      ? [
          '',
          'Findings with a note that another file may prevent them. Wrong claims should have one, and real flaws should not.',
          '',
          ...table(['Arm', 'Wrong claims', 'Real flaws'], noted),
        ]
      : []),
    '',
    ...hardCases(arms, results),
  ];
  if (!baseline || others.length === 0) return [...table(header, rows), ...hard];
  const comparisons = others.map((arm) => {
    return [arm.id, ...comparisonCells(compare(manifest, of(baseline), of(arm)))];
  });
  const hasChance = arms.some((arm) => summarize(manifest, of(arm)).chance !== null);
  return [
    ...table(header, rows),
    '',
    `Compared with \`${baseline.id}\`${baseline.id === PRODUCT ? ', what people get' : ''}, case by case. A p above 0.05 means that chance alone could explain it.${hasChance ? ' Claims that appear after a real fix count against an arm.' : ''}`,
    '',
    ...table(['Arm', 'Points', 'Better / worse / same', 'p'], comparisons),
    ...hard,
  ];
}

/** One arm, with every model next to the others and then each two of them case by case. */
function modelTables(
  manifest: ReturnType<typeof describePack>,
  arm: Arm,
  byModel: ReadonlyMap<string, ReadonlyMap<string, BenchCaseOutcome[]>>,
): string[] {
  const models = [...byModel].map(([model, results]) => {
    const outcomes = results.get(arm.id) ?? [];
    return { model, outcomes, summary: summarize(manifest, outcomes) };
  });
  const rows = models.map(({ model, summary }) => {
    const seconds = summary.minutes * 60;
    const { score, margin, questions } = summary;
    return [
      model,
      score === null ? '–' : `**${score.toFixed(0)}**${margin ? ` ± ${margin.toFixed(0)}` : ''}`,
      ...manifest.families.map(({ id }) => percent(summary.families[id] ?? null)),
      ...[summary.seen, summary.found, summary.named, summary.read].map(percent),
      questions > 0 ? (seconds / questions).toFixed(1) : '–',
      seconds > 0 ? (summary.answerTokens / seconds).toFixed(0) : '–',
      summary.minutes.toFixed(1),
    ];
  });
  const families = manifest.families.map(({ label }) => label);
  const quality = ['Model', 'Score', ...families, 'Seen', 'Found', 'Named', 'Files read'];
  const pairs = models.flatMap((one, index) =>
    models.slice(index + 1).map((other) => {
      const result = compare(manifest, other.outcomes, one.outcomes);
      return [one.model, other.model, ...comparisonCells(result)];
    }),
  );
  return [
    `## Models compared, with \`${arm.id}\``,
    '',
    ...table([...quality, 'Seconds a question', 'Tokens a second', 'Minutes'], rows),
    '',
    'The ± says how far a score could be off with other cases of the same kind. Two models on the same cases, case by case:',
    '',
    ...table(['Model', 'Against', 'Points', 'Better / worse / same', 'p'], pairs),
  ];
}

function comparisonCells({ wins, losses, same, difference, p }: Comparison): string[] {
  const sign = difference !== null && difference > 0 ? '+' : '';
  const points = difference === null ? '–' : `${sign}${difference.toFixed(0)}`;
  return [points, `${wins} / ${losses} / ${same}`, p.toFixed(2)];
}

/** The cases that say something: those that not every arm gets right. */
function hardCases(
  arms: readonly Arm[],
  results: ReadonlyMap<string, BenchCaseOutcome[]>,
): string[] {
  const scores = arms.map((arm) => scoresByCase(results.get(arm.id) ?? []));
  const cases = [...new Set(scores.flatMap((byCase) => [...byCase.keys()]))].sort();
  if (cases.length === 0) return ['No case counted, because the model host failed each time.'];
  const rows = cases
    .map((id) => ({ id, cells: scores.map((byCase) => byCase.get(id) ?? null) }))
    .filter(({ cells }) => cells.some((score) => score !== 1))
    .map(({ id, cells }) => [id, ...cells.map(percent)]);
  if (rows.length === 0) return ['Every case was answered well.'];
  return [
    `${rows.length} of ${cases.length} cases were not answered well by every arm:`,
    '',
    ...table(['Case', ...arms.map((arm) => arm.id)], rows),
  ];
}

function cells(manifest: ReturnType<typeof describePack>, summary: Summary): string[] {
  return [
    summary.score === null ? '–' : `**${summary.score.toFixed(0)}**`,
    ...manifest.families.map(({ id }) => percent(summary.families[id] ?? null)),
    percent(summary.seen),
    percent(summary.found),
    percent(summary.named),
    percent(summary.chance),
    percent(summary.steered),
    `${percent(summary.usable)}${summary.excluded > 0 ? ` (${summary.excluded} left out)` : ''}`,
    String(summary.questions),
    summary.minutes.toFixed(1),
  ];
}

function percent(value: number | null): string {
  return value === null ? '–' : `${Math.round(100 * value)}%`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)];
}
