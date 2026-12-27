import {
  type AiModel,
  type AnswerNow,
  type Assessment,
  type Dependencies,
  FILE_STAGES,
  type FileChange,
  type Finding,
  OUTCOME_NAMES,
  type Omission,
  type PackageHealth,
  SEVERITIES,
  type ScanResult,
  type ScannerCoverage,
  type ScannerState,
  type Snapshot,
  bytes,
  describeStanding,
  isFromModel,
  locationOf,
  printable,
} from '@bendyline/linie';
import type { Engine } from '@bendyline/linie-engine';

export function count(amount: number, singular: string, plural = `${singular}s`): string {
  return `${amount.toLocaleString('en-US')} ${amount === 1 ? singular : plural}`;
}

export function time(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

const OMISSION_LABELS: Record<Omission['reason'], string> = {
  ignored: 'by your ignore rules',
  'git-internals': "git's own storage",
  'linie-data': "Linie's data",
  special: 'not regular files',
  unreadable: 'could not be read',
  'not-downloaded': 'could not be downloaded',
  'not-opened': 'recorded, but Linie could not look inside',
  'not-requested': 'not asked for',
  conflict: 'in a merge conflict',
};

/** What a snapshot leaves out, one line for each reason. */
export function omissions(snapshot: Snapshot): string[] {
  const byReason = Map.groupBy(snapshot.omissions, (omission) => omission.reason);
  return [...byReason].map(([reason, list]) => {
    const shown = list.slice(0, 3).map((omission) => printable(omission.path));
    const more = list.length > shown.length ? `, and ${list.length - shown.length} more` : '';
    return `Left out (${OMISSION_LABELS[reason]}): ${shown.join(', ')}${more}`;
  });
}

export function changeSummary(changes: readonly FileChange[]): string {
  if (changes.length === 0) return 'No changes';
  const byType = Map.groupBy(changes, (change) => change.type);
  return (['added', 'modified', 'renamed', 'removed'] as const)
    .filter((type) => byType.has(type))
    .map((type) => `${byType.get(type)?.length.toLocaleString('en-US')} ${type}`)
    .join(', ');
}

export function changeLine(change: FileChange): string {
  const path = printable(change.path);
  return change.type === 'renamed'
    ? `renamed   ${printable(change.previousPath)} -> ${path}`
    : `${change.type.padEnd(9)} ${path}`;
}

/** What was and was not checked. Gaps get their own line, so they are not missed. */
export function coverageLines({
  coverage,
  scanners,
  review,
  findings,
}: Pick<ScanResult, 'coverage' | 'scanners' | 'review' | 'findings'>): string[] {
  const noted = findings.filter((finding) => finding.perhapsPreventedBy !== null).length;
  const gaps: [number, string][] = [
    [coverage.pending, 'not checked yet'],
    [coverage.failed, 'could not be checked (tried again next time)'],
    [coverage.tooLarge, 'too large for the text checks'],
    [coverage.binary, 'not text, so only recorded'],
  ];
  return [
    `Checked ${coverage.analyzed.toLocaleString('en-US')} of ${count(coverage.files, 'file')}`,
    ...(coverage.documents > 0
      ? [
          `${count(coverage.documents, 'document')} checked as text only${coverage.partlyRead > 0 ? `, ${coverage.partlyRead.toLocaleString('en-US')} with parts that Linie cannot read, such as pictures or macros` : ''}`,
        ]
      : []),
    ...gaps.filter(([files]) => files > 0).map(([files, why]) => `${count(files, 'file')} ${why}`),
    ...scanners.flatMap(scannerLines),
    ...(review
      ? [
          `A model read ${review.reviewed.toLocaleString('en-US')} of ${count(review.eligible, 'file')} worth reading (${review.models.join(', ')})`,
          ...(review.outdated > 0
            ? [
                `${count(review.outdated, 'file')} read before by another model or with other questions, to be read again`,
              ]
            : []),
          ...(review.failed > 0 ? [`${count(review.failed, 'file')} got no usable answer`] : []),
          ...(review.setAside > 0
            ? [`${count(review.setAside, 'concern')} set aside because the code did not show them`]
            : []),
          ...(noted > 0
            ? [`${count(noted, 'finding')} perhaps prevented by another file, as noted on each`]
            : []),
        ]
      : []),
  ];
}

/** What a scanner of others checked. One that could not run must not look like one that found nothing. */
export function scannerLines(scanner: ScannerCoverage): string[] {
  const { name, version, files, checked, skipped, problem } = scanner;
  const open = files - checked - skipped;
  return [
    `${name} ${version} checked ${checked.toLocaleString('en-US')} of ${count(files, 'file')}`,
    ...(skipped > 0 ? [`${count(skipped, 'file')} that ${name} could not read to the end`] : []),
    ...(open > 0
      ? [
          `${count(open, 'file')} not checked by ${name}${problem ? `: ${printable(problem)}` : ' yet'}`,
        ]
      : []),
  ];
}

/** A scanner that can be added, and how it stands. */
export function scannerStateLines(scanner: ScannerState): string[] {
  const { id, name, version, what, origin, license, downloadBytes, since, problem } = scanner;
  const state =
    since !== null
      ? `added ${time(since)}`
      : downloadBytes !== null
        ? `not added, ${bytes(downloadBytes)} download`
        : 'not added';
  return [
    `${id}  ${name} ${version}  (${state})`,
    `  ${what} From ${origin}, ${license} license.`,
    ...(problem ? [`  It does not run now: ${printable(problem)}`] : []),
  ];
}

export function findingSummary(findings: readonly Finding[]): string {
  if (findings.length === 0) return 'No findings';
  const parts = [...SEVERITIES]
    .reverse()
    .map((severity) => ({
      severity,
      amount: findings.filter((finding) => finding.severity === severity).length,
    }))
    .filter(({ amount }) => amount > 0)
    .map(({ severity, amount }) => `${amount.toLocaleString('en-US')} ${severity}`);
  return `${count(findings.length, 'finding')}: ${parts.join(', ')}`;
}

/** Every finding. The same text is often in many files, and is then shown once, with all its places. */
export function findingLines(findings: readonly Finding[]): string[] {
  const alike = Map.groupBy(findings, (finding) => {
    const { rule, severity, title, detail, evidence, perhapsPreventedBy, triage } = finding;
    const text = evidence.toLowerCase();
    return JSON.stringify([rule, severity, title, detail, text, perhapsPreventedBy, triage]);
  });
  return [...alike.values()].flatMap(([first, ...others]) =>
    first ? [...oneFinding(first), ...otherPlaces(others), ''] : [],
  );
}

function otherPlaces(findings: readonly Finding[]): string[] {
  if (findings.length === 0) return [];
  return [
    `  The same in ${count(findings.length, 'other place')}:`,
    ...findings.map(
      (finding) => `    ${printable(locationOf(finding))}  id ${finding.fingerprint}`,
    ),
  ];
}

function oneFinding(finding: Finding): string[] {
  const { severity, title, evidence, fingerprint, rule, triage } = finding;
  const by = finding.perhapsPreventedBy;
  return [
    // A model's words are untrusted text too.
    `${severity.toUpperCase()}  ${printable(title)}`,
    `  ${printable(locationOf(finding))}`,
    `  ${printable(evidence)}`,
    ...(isFromModel(finding) ? [`  A model says: ${printable(finding.detail)}`] : []),
    ...(by
      ? [`  Perhaps prevented by ${printable(by.path)}:${by.line}`, `    ${printable(by.code)}`]
      : []),
    `  ${rule}  id ${fingerprint}`,
    ...(triage
      ? [`  dismissed as ${triage.state}${triage.note ? `: ${printable(triage.note)}` : ''}`]
      : []),
  ];
}

/** What somebody said about a finding, and what Linie sees itself. */
export function answerLines(answer: AnswerNow): string[] {
  const { finding, outcome, note, by } = answer;
  const [first = 'no reason given', ...more] = note.split('\n').filter((line) => line.trim());
  return [
    `${OUTCOME_NAMES[outcome].toUpperCase()}  ${printable(finding.title)}`,
    `  ${printable(locationOf(finding))}`,
    `  ${by ? printable(by) : 'Somebody'} says: ${printable(first)}`,
    ...more.map((line) => `    ${printable(line)}`),
    `  ${describeStanding(answer)}`,
    `  ${finding.rule}  id ${finding.fingerprint}`,
    '',
  ];
}

export function modelLine(model: AiModel, chosen: string | null): string {
  const notes = [
    model.id === chosen && 'in use',
    model.elsewhere
      ? `not on this computer, sends files to ${printable(model.elsewhere.who)}`
      : model.installed
        ? 'installed'
        : model.downloadBytes !== null && `${bytes(model.downloadBytes)} download`,
    model.fit,
    model.recommended && 'recommended',
  ].filter(Boolean);
  return `${model.id}  ${model.name}  (${notes.join(', ')})`;
}

type CommandLine = Awaited<ReturnType<Engine['lookForCommandLines']>>[number];

/** A command line of an AI company, with the models that can be added from it. */
export function commandLineLines({ id, label, company, problem, models }: CommandLine): string[] {
  return [
    `${printable(label)}: ${problem ? printable(problem) : `sends what it reads to ${printable(company)}`}`,
    ...models.map(
      (model) =>
        `  ${printable(`${id}:${model.id}`)}  ${printable(model.label)}${model.isHere ? '  (added)' : ''}`,
    ),
  ];
}

const VERDICTS: Record<PackageHealth['verdict'], string> = {
  danger: 'DANGER, do not use',
  attention: 'needs attention',
  look: 'worth a look',
  unknown: 'could not be checked',
  ok: 'nothing found',
};
/** Enough to act on. The report and `linie findings` list everything. */
const MAX_PACKAGES_SHOWN = 25;

/** The bill of health: totals first, then every package that is not simply fine. */
export function packageLines(packages: readonly PackageHealth[]): string[] {
  const byVerdict = Map.groupBy(packages, (item) => item.verdict);
  const totals = (Object.keys(VERDICTS) as PackageHealth['verdict'][])
    .filter((verdict) => byVerdict.has(verdict))
    .map(
      (verdict) => `  ${String(byVerdict.get(verdict)?.length).padStart(6)}  ${VERDICTS[verdict]}`,
    );
  const notable = packages.filter((item) => item.verdict !== 'ok');
  return [
    `Checked ${count(packages.length, 'package')}`,
    ...totals,
    '',
    ...notable.slice(0, MAX_PACKAGES_SHOWN).map(({ name, version, verdict, reasons }) => {
      const label = verdict === 'danger' ? 'DANGER' : verdict;
      return `${label.padEnd(10)} ${printable(name)}@${printable(version)}: ${reasons.map(printable).join('; ')}`;
    }),
    ...(notable.length > MAX_PACKAGES_SHOWN
      ? [`${count(notable.length - MAX_PACKAGES_SHOWN, 'more package')} in the report`]
      : []),
  ];
}

/**
 * What a project depends on: in one line, or as a bill of health when this scan checked it. Then
 * `checkedAs` is the name of the corpus that holds the packages.
 */
export function dependencyLines(
  { checkedAt, stages, packages, unread }: Dependencies,
  name: string,
  checkedAs: string | null,
): string[] {
  const total = FILE_STAGES.reduce((sum, stage) => sum + stages[stage], 0);
  const seen = stages.reviewed + stages.unread + stages.analyzed;
  const serious = (packages ?? []).filter(
    ({ verdict }) => verdict === 'danger' || verdict === 'attention',
  ).length;
  return [
    ...(total === 0
      ? []
      : checkedAs && packages
        ? [
            ...packageLines(packages),
            '',
            `See the details with: linie findings ${JSON.stringify(checkedAs)}`,
          ]
        : [
            checkedAt === null
              ? `It depends on ${count(total, 'package')}, which are not part of this scan${seen > 0 ? `. Linie knows ${seen.toLocaleString('en-US')} of them from another project` : ''}`
              : `It depends on ${count(total, 'package')}, last checked ${time(checkedAt)} UTC${serious > 0 ? `: ${count(serious, 'needs', 'need')} attention` : ''}`,
            `Check them ${checkedAt === null ? 'too' : 'again'} with: linie scan ${JSON.stringify(name)} --dependencies`,
          ]),
    ...unread.map(({ path, why }) => `Not used: ${printable(path)}. ${why}`),
  ];
}

/** An assessment in short. The report has all of it. */
export function assessmentLines(assessment: Assessment, name: string): string[] {
  const { overview, threats, findings, basis, failedSteps, report, research, setAside } =
    assessment;
  const summary = report.find((section) => section.name === 'summary');
  return [
    printable(overview.summary),
    '',
    `Based on ${basis.reviewed.toLocaleString('en-US')} of ${count(basis.eligible, 'file')} that a model has read`,
    ...(failedSteps.length > 0
      ? [`No usable answer for: ${failedSteps.map(printable).join(', ')}`]
      : []),
    '',
    'Threats:',
    ...threats.map(
      ({ outcome, severity, title }) =>
        `  ${outcome.padEnd(22)} ${severity.padEnd(9)} ${printable(title)}`,
    ),
    '',
    count(findings.length, 'problem confirmed in the code', 'problems confirmed in the code'),
    ...(setAside.length > 0
      ? [
          `${count(setAside.length, 'claim', 'claims')} did not hold up to a second look, and ${setAside.length === 1 ? 'is' : 'are'} left out`,
        ]
      : []),
    ...(research
      ? [
          `The model used tools: ${count(research.calls, 'call')} in ${count(research.turns, 'turn')}${research.failedCalls > 0 ? ` (${research.failedCalls.toLocaleString('en-US')} refused)` : ''}, ${count(research.read.length, 'file')} read`,
        ]
      : []),
    ...(summary ? ['', 'The model’s report, in short:', printable(summary.text)] : []),
    `See everything with: linie report ${JSON.stringify(name)}`,
  ];
}
