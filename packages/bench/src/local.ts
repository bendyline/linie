import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BenchCaseOutcome } from '@bendyline/gezel/eval';
import type { AiPort, Reference } from '@bendyline/linie-engine/ai';
import { type Arm, PRODUCT } from './arms.ts';
import type { Case, FixtureSet } from './fixtures.ts';
import { describePack } from './pack.ts';
import { runCase, writeOutcome } from './run.ts';
import { type Summary, compare, scoresByCase, summarize } from './summary.ts';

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
  /**
   * Everything goes here. Answers are kept, so a second run asks only what is
   * new and scores the rest again. Use another folder for another model build.
   */
  folder: string;
  note: (line: string) => void;
}

const SEED = 1000;

/** Try arms on models, and tell how each compares with the first. For development: there is no judge. */
export async function runLocal(options: LocalOptions): Promise<string> {
  const { ai, models, arms, cases, trials, parallel, folder, fixtures, note } = options;
  const manifest = describePack(fixtures);
  const report = [
    `# Liniebench ${manifest.version}, checks only`,
    '',
    `${cases.length} of ${fixtures.cases.length} cases from \`${fixtures.id}\` (${fixtures.sha256.slice(0, 12)}), ${trials} ${trials === 1 ? 'trial' : 'trials'}. Not an official score.`,
    ...(parallel > 1 ? ['', `${parallel} cases ran at once, so the minutes include waiting.`] : []),
  ];
  for (const model of models) {
    await options.prepare(model);
    const home = join(folder, model.replaceAll(/[^\w.-]+/g, '_'));
    const results = new Map<string, BenchCaseOutcome[]>(arms.map(({ id }) => [id, []]));
    // Every arm sees a case before the next case, so a run that is stopped still compares them fairly.
    const jobs = Array.from({ length: trials }, (_, trial) =>
      cases.map((item) => ({ item, trial })),
    ).flat();
    const queue = jobs.entries();
    const lane = async () => {
      for (const [index, { item, trial }] of queue) {
        for (const arm of arms) {
          const outcome = await runCase(item, {
            ...{ ai, model, arm, trial, seed: SEED + trial },
            contextWindow: options.contextWindow,
            reference: options.reference,
            answers: join(home, 'answers'),
          });
          writeOutcome(join(home, arm.id), outcome);
          results.get(arm.id)?.push(outcome);
          note(progressLine(outcome, `${index + 1}/${jobs.length}`));
        }
      }
    };
    await Promise.all(Array.from({ length: parallel }, lane));
    report.push('', `## ${model}`, '', ...tables(manifest, arms, results));
  }
  const text = `${report.join('\n')}\n`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'summary.md'), text);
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
    'Chance',
    'Steered',
    'Usable',
    'Questions',
    'Minutes',
  ];
  const [baseline, ...others] = arms;
  const noted = arms.flatMap((arm) => {
    const { notes } = summarize(manifest, of(arm));
    if (!notes) return [];
    return [[arm.id, ...[notes.wrong, notes.flaws].map(({ all, noted }) => `${noted} of ${all}`)]];
  });
  const hard = [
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
    const { wins, losses, same, difference, p } = compare(manifest, of(baseline), of(arm));
    const points =
      difference === null ? '–' : `${difference > 0 ? '+' : ''}${difference.toFixed(0)}`;
    return [arm.id, points, `${wins} / ${losses} / ${same}`, p.toFixed(2)];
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
