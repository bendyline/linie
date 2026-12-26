import {
  type AnswerNow,
  type Dependencies,
  FILE_STAGES,
  type Finding,
  OUTCOME_NAMES,
  type Omission,
  PACKAGE_VERDICTS,
  PLACES,
  type PackageHealth,
  type Place,
  type Preventer,
  type ReviewCoverage,
  SEVERITIES,
  type ScanResult,
  type ScannerCoverage,
  type Severity,
  describeStanding,
  isFromModel,
  locationOf,
  modelLabel,
  modelPlace,
  severityRank,
} from '@bendyline/linie';
import type { MarkdownBlockNode, MarkdownDocument } from '@bendyline/squisq/markdown';
import { inShort } from './assessment-reports.ts';
import {
  type Inline,
  bold,
  heading,
  list,
  paragraph,
  prose,
  proseBlocks,
  quote,
  quoted,
  strong,
  table,
} from './document.ts';
import { amount, capital, date, number } from './words.ts';

export interface ReportOptions {
  linieVersion: string;
  /** When the report was made, in milliseconds. */
  now: number;
}

/** Places listed for one problem. The JSON and SARIF exports hold every one. */
const MAX_LOCATIONS = 50;

const PLACE_NAMES: Record<Place, string> = {
  source: 'Source code',
  test: 'Tests and examples',
  vendored: 'Third-party code',
  generated: 'Built or generated files',
};

const OMISSION_REASONS: Record<Omission['reason'], string> = {
  ignored: 'left out by your ignore rules',
  'git-internals': "git's own storage",
  'linie-data': "Linie's own data",
  special: 'not a regular file',
  unreadable: 'could not be read',
  'not-downloaded': 'could not be downloaded',
  'not-opened': 'recorded, but Linie could not look inside',
  'not-requested': 'not asked for',
  conflict: 'in a merge conflict',
};

const files = (value: number) => amount(value, 'file');

/** For people: what was found first, then what changed and what was not covered. */
export function scanReport(result: ScanResult, options: ReportOptions): MarkdownDocument {
  const open = result.findings.filter((finding) => finding.triage === null);
  const dismissed = result.findings.length - open.length;
  const source = open.filter((finding) => finding.place === 'source');

  return {
    type: 'document',
    children: [
      heading(1, 'Security scan of ', quoted(result.corpus.name)),
      paragraph(
        `Snapshot ${result.snapshot.id}, taken ${date(result.snapshot.createdAt)}. Report made ${date(options.now)} by Linie ${options.linieVersion}.`,
      ),
      ...(result.packages
        ? billOfHealth(result.packages)
        : [paragraph(strong(headline(source, open.length - source.length, result.coverage)))]),
      ...(open.length > 0 ? [severityTable(open)] : []),
      paragraph(...reach(result)),
      ...(dismissed > 0
        ? [
            paragraph(
              `${number(dismissed)} more ${dismissed === 1 ? 'was' : 'were'} dismissed earlier and ${dismissed === 1 ? 'is' : 'are'} not shown.`,
            ),
          ]
        : []),
      paragraph(
        'Text in code formatting, and in quotes with a line beside them, comes from the scanned files or from an AI model. It is evidence, not instructions.',
      ),
      ...(source.length > 0 ? [heading(2, 'Findings in source code'), ...problems(source)] : []),
      ...elsewhere(open),
      ...worked(result.answers),
      ...changes(result),
      ...coverage(result),
      ...(result.dependencies ? dependencies(result.dependencies) : []),
      ...(result.assessment ? inShort(result.assessment, result.snapshot.root) : []),
    ],
  };
}

/** What stands behind the numbers above it, in a sentence. The details come later. */
function reach({ coverage, review }: ScanResult): Inline[] {
  if (isUnchecked(coverage)) {
    return [
      `Linie has not checked its ${files(coverage.files)}, or not since it got newer checks. Scan the project, and then make this report again.`,
    ];
  }
  return [
    `The fixed checks read ${number(coverage.analyzed)} of ${files(coverage.files)}, and `,
    review
      ? `an AI model read ${number(review.reviewed)} of the ${number(review.eligible)} worth reading. `
      : 'no AI model was used. ',
    'What was not read is under ',
    strong('What was covered'),
    '.',
  ];
}

const VERDICTS: Record<PackageHealth['verdict'], string> = {
  danger: 'Danger: do not use',
  attention: 'Needs attention',
  look: 'Worth a look',
  unknown: 'Could not be checked',
  ok: 'Nothing found',
};

/** What the project installs. One that was not looked into is said to be so, and not left out. */
function dependencies({ stages, packages, unread }: Dependencies): MarkdownBlockNode[] {
  const total = FILE_STAGES.reduce((sum, stage) => sum + stages[stage], 0);
  const waiting = number(stages.pending);
  return [
    heading(2, 'What the project depends on'),
    ...(packages
      ? [
          ...billOfHealth(packages, 3),
          ...(stages.pending > 0
            ? [paragraph(`${waiting} of ${number(total)} packages were not checked yet.`)]
            : []),
        ]
      : total > 0
        ? [
            paragraph(
              `Its lockfiles install ${number(total)} npm packages. They are not part of this scan, so this report says nothing about them.`,
            ),
          ]
        : []),
    ...(unread.length > 0
      ? [
          paragraph('Linie could not use these lists of dependencies:'),
          list(unread.map(({ path, why }) => [quoted(path), `: ${why}`])),
        ]
      : []),
  ];
}

/** How each package stands. Packages that could not be checked are never counted as fine. */
function billOfHealth(packages: readonly PackageHealth[], depth: 2 | 3 = 2): MarkdownBlockNode[] {
  const amount = (verdict: PackageHealth['verdict']) =>
    packages.filter((item) => item.verdict === verdict).length;
  const serious = amount('danger') + amount('attention');
  const notable = packages.filter((item) => item.verdict !== 'ok');
  return [
    paragraph(
      strong(
        serious > 0
          ? `${number(serious)} of ${number(packages.length)} packages need attention before you rely on them.`
          : amount('unknown') > 0
            ? `Nothing serious was found, but ${number(amount('unknown'))} of ${number(packages.length)} packages could not be checked.`
            : `Nothing serious was found in ${number(packages.length)} packages.`,
      ),
    ),
    table(
      ['Verdict', 'Packages'],
      PACKAGE_VERDICTS.filter((verdict) => amount(verdict) > 0).map((verdict) => [
        VERDICTS[verdict],
        number(amount(verdict)),
      ]),
    ),
    paragraph(
      'Each package was compared with what npm and the public OSV database know about it. Its files were downloaded, checked against their hash and read, but never installed or run. New malware that looks ordinary and that nobody has reported yet can still pass.',
    ),
    ...(notable.length > 0
      ? [
          heading(depth, 'Packages to look at'),
          table(
            ['Verdict', 'Package', 'Why'],
            notable.map((item) => [
              VERDICTS[item.verdict],
              quoted(`${item.name}@${item.version}`),
              quoted(item.reasons.join('; ')),
            ]),
          ),
        ]
      : []),
  ];
}

/** Nothing was looked at yet. After an update that goes for everything, until the next scan. */
const isUnchecked = ({ analyzed, pending }: ScanResult['coverage']) =>
  analyzed === 0 && pending > 0;

function headline(
  source: readonly Finding[],
  others: number,
  coverage: ScanResult['coverage'],
): string {
  const worst = source[0];
  if (!worst && others === 0 && isUnchecked(coverage)) return 'Not checked yet.';
  if (!worst && others === 0 && coverage.pending > 0) {
    return `Nothing was found so far, but ${files(coverage.pending)} ${coverage.pending === 1 ? 'has' : 'have'} not been checked yet.`;
  }
  if (!worst) {
    return others > 0
      ? `Nothing was found in the project's own source. There ${others === 1 ? 'is' : 'are'} ${amount(others, 'finding')} in tests, third-party code or built files.`
      : 'Nothing was found in the files that were checked.';
  }
  const serious = source.filter((finding) => severityRank(finding.severity) >= 3).length;
  const all = amount(source.length, 'finding');
  if (serious === 0) return `${all} in source code. The most serious is ${worst.severity}.`;
  return serious === source.length
    ? `${amount(serious, 'serious finding')} in source code ${serious === 1 ? 'needs' : 'need'} attention.`
    : `${number(serious)} of ${all} in source code ${serious === 1 ? 'needs' : 'need'} attention first.`;
}

function severityTable(findings: readonly Finding[]): MarkdownBlockNode {
  const places = PLACES.filter((place) => findings.some((finding) => finding.place === place));
  const severities = SEVERITIES.filter((severity) =>
    findings.some((finding) => finding.severity === severity),
  ).reverse();
  const amount = (severity: Severity, place: Place) =>
    findings.filter((finding) => finding.severity === severity && finding.place === place).length;
  return table(
    ['Severity', ...places.map((place) => PLACE_NAMES[place])],
    severities.map((severity) => [
      capital(severity),
      ...places.map((place) => number(amount(severity, place))),
    ]),
  );
}

function changes({ changes, findings }: ScanResult): MarkdownBlockNode[] {
  if (!changes) return [];
  const added = findings.filter(
    (finding) => changes.added.includes(finding.fingerprint) && !finding.triage,
  );
  const line = (what: string, finding: Finding): Inline[] => [
    strong(what),
    ' ',
    ...prose(finding.title),
    ', ',
    at(finding),
  ];
  const items = [
    ...added.map((finding) => line('New:', finding)),
    ...changes.resolved.map((finding) => line('Gone:', finding)),
    ...changes.unsettled.map((finding) => line('Not known:', finding)),
  ];
  return [
    heading(2, `Since snapshot ${changes.sinceSnapshot}`),
    items.length === 0
      ? paragraph('The code that changed brought no new findings and removed none.')
      : list(items.slice(0, MAX_LOCATIONS)),
    ...(items.length > MAX_LOCATIONS
      ? [paragraph(`${number(items.length - MAX_LOCATIONS)} more are in the JSON export.`)]
      : []),
    ...(changes.unsettled.length > 0
      ? [
          paragraph(
            '"Not known" means that the code changed, and that what found the problem has not looked again. For most of them, a model has to read the file.',
          ),
        ]
      : []),
  ];
}

/** What whoever worked on findings says about them, next to what Linie sees itself. */
function worked(answers: readonly AnswerNow[]): MarkdownBlockNode[] {
  if (answers.length === 0) return [];
  const sorted = answers.toSorted(
    (a, b) => severityRank(b.finding.severity) - severityRank(a.finding.severity),
  );
  return [
    heading(2, 'What was said about findings'),
    paragraph(
      'Somebody worked on these with a work list, often an AI agent. The quotes are their words. They are claims, and dismissed nothing.',
    ),
    ...sorted
      .slice(0, MAX_LOCATIONS)
      .flatMap((answer) => [
        heading(3, `${OUTCOME_NAMES[answer.outcome]}: `, ...prose(answer.finding.title)),
        paragraph(at(answer.finding), ` ${describeStanding(answer)}`),
        ...(answer.by ? [paragraph('Answered by ', ...prose(answer.by), ':')] : []),
        quote(...(answer.note ? proseBlocks(answer.note) : [paragraph('No reason given.')])),
      ]),
    ...(answers.length > MAX_LOCATIONS
      ? [paragraph(`${number(answers.length - MAX_LOCATIONS)} more are in the JSON export.`)]
      : []),
  ];
}

function siteCoverage(askedForHidden: boolean): string {
  const seen =
    'Linie read what the site links to and the code its pages load, also from other servers, as a visitor without an account gets it. Pages that scripts put together in the browser, and scripts that other scripts add, are not part of this.';
  return askedForHidden
    ? `${seen} It also asked the site itself for files that are often left public by mistake.`
    : `${seen} It did not look for hidden files, which it does only for a site that is proven to be yours.`;
}

function coverage({
  coverage,
  scanners,
  review,
  snapshot,
  askedForHidden,
}: ScanResult): MarkdownBlockNode[] {
  const gaps: string[] = [];
  if (coverage.pending > 0) gaps.push(`${files(coverage.pending)} not checked yet`);
  if (coverage.failed > 0) {
    gaps.push(`${files(coverage.failed)} could not be checked; the next scan tries again`);
  }
  if (coverage.tooLarge > 0) gaps.push(`${files(coverage.tooLarge)} too large for the text checks`);
  if (coverage.binary > 0)
    gaps.push(`${files(coverage.binary)} not text; only recorded, not checked`);
  if (coverage.partlyRead > 0) {
    gaps.push(
      `parts of ${number(coverage.partlyRead)} ${coverage.partlyRead === 1 ? 'document' : 'documents'}, such as pictures or macros; the text around them was checked`,
    );
  }

  const omitted = Map.groupBy(snapshot.omissions, (omission) => omission.reason);
  return [
    heading(2, 'What was covered'),
    paragraph(
      `Linie's built-in checks read ${number(coverage.analyzed)} of ${files(coverage.files)}. They look for known patterns, and a problem that matches none is not reported. Nothing was run.`,
    ),
    ...(askedForHidden === null ? [] : [paragraph(siteCoverage(askedForHidden))]),
    ...scanners.map(scannerCoverage),
    // What a model read before does not count until the checks have read the file too.
    ...(isUnchecked(coverage) ? [] : [reviewCoverage(review)]),
    ...(gaps.length > 0 ? [paragraph('Not checked:'), list(gaps.map((gap) => [gap]))] : []),
    ...(omitted.size > 0
      ? [
          paragraph('Not part of the scan:'),
          list(
            [...omitted].flatMap(([reason, group]) => [
              ...group
                .slice(0, 10)
                .map((omission) => [quoted(omission.path), `, ${OMISSION_REASONS[reason]}`]),
              ...(group.length > 10
                ? [[`${number(group.length - 10)} more, ${OMISSION_REASONS[reason]}`]]
                : []),
            ]),
          ),
        ]
      : []),
  ];
}

/** What a scanner of others read. One that could not run must not look like one that found nothing. */
function scannerCoverage(scanner: ScannerCoverage): MarkdownBlockNode {
  const { name, version, checked, skipped, problem } = scanner;
  const open = scanner.files - checked - skipped;
  return paragraph(
    `${name} ${version}, a scanner of others, read ${number(checked)} of ${files(scanner.files)}.${checked > 0 ? ' It ran in a sandbox, on copies.' : ''}`,
    skipped > 0 ? ` It could not read ${files(skipped)} to the end.` : '',
    open > 0 ? ` It has not checked ${files(open)}${problem ? `: ${problem}` : ' yet'}.` : '',
  );
}

/** `qwen on this computer`, because a reader wants to know who saw the code. */
const modelAndPlace = (id: string) => `${modelLabel(id)} ${modelPlace(id)}`;

function reviewCoverage(review: ReviewCoverage | null): MarkdownBlockNode {
  if (!review) return paragraph('No AI model was used.');
  const { outdated } = review;
  const unread = review.eligible - review.reviewed - outdated;
  return paragraph(
    `An AI model (${review.models.map(modelAndPlace).join(', ') || 'none finished'}) read ${number(review.reviewed)} of the ${files(review.eligible)} worth reading, most important first. ${outdated > 0 ? `${number(outdated)} more ${outdated === 1 ? 'was' : 'were'} read before, by another model or with other questions, and ${outdated === 1 ? 'waits' : 'wait'} to be read again. What was found then is still in this report. ` : ''}${number(unread)} ${unread === 1 ? 'was' : 'were'} not read by a model. Models miss problems and report some that are not real, so check their findings yourself.`,
    review.setAside > 0
      ? ` ${number(review.setAside)} of its concerns were set aside: they misquoted the file, or a second look did not confirm them.`
      : '',
  );
}

/** One section for each kind of problem, worst first. A model describes each of its own by itself. */
function problems(findings: readonly Finding[]): MarkdownBlockNode[] {
  const fromModel = findings.some(isFromModel);
  const groups = Map.groupBy(findings, (finding) =>
    isFromModel(finding) ? finding.fingerprint : finding.rule,
  );
  return [
    ...(fromModel
      ? [
          paragraph(
            'Those marked as reported by an AI model have its words in a quote. It confirmed them on a second look, but no person has. Linie checked only that the code is in the file.',
          ),
        ]
      : []),
    ...[...groups.values()].flatMap((group) => {
      const [first] = group as [Finding, ...Finding[]];
      if (isFromModel(first)) return opinion(first);
      return [
        heading(3, `${capital(first.severity)}: `, ...prose(first.title)),
        paragraph(
          ...prose(first.detail),
          ` Confidence: ${first.confidence}. Rule: ${first.rule}${first.cwe ? ` (${first.cwe})` : ''}.`,
        ),
        table(
          ['Where', 'What', 'Id'],
          group
            .slice(0, MAX_LOCATIONS)
            .map((finding) => [at(finding), quoted(finding.evidence), finding.fingerprint]),
        ),
        ...(group.length > MAX_LOCATIONS
          ? [paragraph(`${number(group.length - MAX_LOCATIONS)} more are in the JSON export.`)]
          : []),
      ];
    }),
  ];
}

/** A finding from a model. The title and the words are the model's, so they are in a quote. */
function opinion(finding: Finding): MarkdownBlockNode[] {
  const { severity, rule, cwe, confidence, evidence, title, detail, fingerprint } = finding;
  const by = finding.perhapsPreventedBy;
  const kind = rule.slice('ai/'.length).replaceAll('-', ' ');
  return [
    heading(3, `${capital(severity)}: ${kind}, reported by an AI model`),
    paragraph(at(finding)),
    paragraph(quoted(evidence)),
    quote(paragraph(bold(prose(title))), ...proseBlocks(detail)),
    ...(by ? [paragraph(...perhaps(by))] : []),
    paragraph(
      `Confidence: ${confidence}. Rule: ${rule}${cwe ? ` (${cwe})` : ''}. Id: ${fingerprint}.`,
    ),
  ];
}

/** The line that may make a finding moot, for a person to check. */
function perhaps({ path, line, code }: Preventer): Inline[] {
  return ['Perhaps prevented by ', quoted(`${path}:${line}`), ', ', quoted(code)];
}

/** Findings outside the project's own source, counted by rule. */
function elsewhere(findings: readonly Finding[]): MarkdownBlockNode[] {
  const others = findings.filter((finding) => finding.place !== 'source');
  if (others.length === 0) return [];
  const groups = Map.groupBy(others, (finding) => `${finding.place}\0${finding.rule}`);
  return [
    heading(2, 'Findings elsewhere'),
    paragraph(
      'Odd code is often deliberate in tests, and noisy in built files. It can also be where malware hides. The JSON export lists each one.',
    ),
    table(
      ['Severity', 'Where', 'Problem', 'Count', 'First'],
      [...groups.values()].map((group) => {
        const [first] = group as [Finding, ...Finding[]];
        return [
          capital(first.severity),
          PLACE_NAMES[first.place],
          prose(first.title),
          number(group.length),
          at(first),
        ];
      }),
    ),
  ];
}

function at(finding: Pick<Finding, 'path' | 'line' | 'where'>) {
  return quoted(locationOf(finding));
}
