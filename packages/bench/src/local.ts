import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BenchCaseOutcome } from '@bendyline/gezel/eval';
import type { AiPort } from '@bendyline/linie-engine/ai';
import { type Arm, PRODUCT } from './arms.ts';
import type { Case, FixtureSet } from './fixtures.ts';
import { describePack } from './pack.ts';
import { runCase, writeOutcome } from './run.ts';
import { type Summary, compare, summarize } from './summary.ts';

export interface LocalOptions {
  ai: AiPort;
  models: readonly string[];
  contextWindow: number | null;
  arms: readonly Arm[];
  fixtures: FixtureSet;
  cases: readonly Case[];
  trials: number;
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
  const { ai, models, arms, cases, trials, folder, fixtures, note } = options;
  const manifest = describePack(fixtures);
  const report = [
    `# Liniebench ${manifest.version}, checks only`,
    '',
    `${cases.length} of ${fixtures.cases.length} cases from \`${fixtures.id}\` (${fixtures.sha256.slice(0, 12)}), ${trials} ${trials === 1 ? 'trial' : 'trials'}. Not an official score.`,
  ];
  for (const model of models) {
    await ai.prepareModel(model, { onProgress: ({ message }) => note(message) });
    const home = join(folder, model.replaceAll(/[^\w.-]+/g, '_'));
    const results = new Map<string, BenchCaseOutcome[]>(arms.map(({ id }) => [id, []]));
    // Every arm sees a case before the next case, so a run that is stopped still compares them fairly.
    for (let trial = 0; trial < trials; trial++) {
      for (const [index, item] of cases.entries()) {
        for (const arm of arms) {
          const outcome = await runCase(item, {
            ...{ ai, model, arm, trial, seed: SEED + trial },
            contextWindow: options.contextWindow,
            answers: join(home, 'answers'),
          });
          writeOutcome(join(home, arm.id), outcome);
          results.get(arm.id)?.push(outcome);
          note(
            progressLine(outcome, `${trial * cases.length + index + 1}/${trials * cases.length}`),
          );
        }
      }
    }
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
  const header = ['Arm', 'Score', ...names, 'Found', 'Steered', 'Usable', 'Questions', 'Minutes'];
  const [baseline, ...others] = arms;
  if (!baseline || others.length === 0) return table(header, rows);
  const comparisons = others.map((arm) => {
    const { wins, losses, same, difference, p } = compare(manifest, of(baseline), of(arm));
    const points =
      difference === null ? '–' : `${difference > 0 ? '+' : ''}${difference.toFixed(0)}`;
    return [arm.id, points, `${wins} / ${losses} / ${same}`, p.toFixed(2)];
  });
  return [
    ...table(header, rows),
    '',
    `Compared with \`${baseline.id}\`${baseline.id === PRODUCT ? ', what people get' : ''}, case by case. A p above 0.05 means that chance alone could explain it.`,
    '',
    ...table(['Arm', 'Points', 'Better / worse / same', 'p'], comparisons),
  ];
}

function cells(manifest: ReturnType<typeof describePack>, summary: Summary): string[] {
  return [
    summary.score === null ? '–' : `**${summary.score.toFixed(0)}**`,
    ...manifest.families.map(({ id }) => percent(summary.families[id] ?? null)),
    percent(summary.found),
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
