import {
  type Assessment,
  type Finding,
  type ReportSectionName,
  type ScanResult,
  locationOf,
  modelLabel,
  modelPlace,
} from '@bendyline/linie';
import type { MarkdownBlockNode, MarkdownDocument } from '@bendyline/squisq/markdown';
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

/**
 * Reports made from what a model said about a project as a whole. Every word
 * of it is the model's, so it goes through `prose` or `quoted`, like text from
 * a file.
 */

export interface AssessmentReportOptions {
  linieVersion: string;
  /** When the report was made, in milliseconds. */
  now: number;
}

type Threat = Assessment['threats'][number];

const OUTCOMES: Record<Threat['outcome'], string> = {
  confirmed: 'Confirmed in the code',
  'not found in the code': 'Looked for, not found',
  'could not be checked': 'Could not be checked',
};

const SECTION_TITLES: Record<ReportSectionName, string> = {
  summary: 'In short',
  architecture: 'How it is built',
  'trust-boundaries': 'Where outside data goes',
  findings: 'What the problems mean together',
  'next-steps': 'What to look at next',
};

/** For the security report: enough to know whether to read the other two. */
export function inShort(assessment: Assessment, root: string): MarkdownBlockNode[] {
  const { overview, threats } = assessment;
  const confirmed = threats.filter(({ outcome }) => outcome === 'confirmed');
  return [
    heading(2, 'The project as a whole'),
    ...origin(assessment, root),
    ...(overview.summary ? [quote(...proseBlocks(overview.summary))] : []),
    ...sections(assessment, ['summary'], 3),
    ...(threats.length > 0
      ? [
          paragraph(
            `The model thought of ${amount(threats.length, 'threat')} and ${confirmed.length === 0 ? 'found none of them in the code.' : `confirmed ${number(confirmed.length)} of them in the code:`}`,
          ),
        ]
      : []),
    ...(confirmed.length > 0
      ? [list(confirmed.map((threat) => [`${capital(threat.severity)}: `, ...prose(threat.title)]))]
      : []),
    paragraph('Two other reports have the rest: the architecture and the threat model.'),
  ];
}

/** What the project is made of, and how data moves through it. */
export function architectureReport(
  result: ScanResult,
  options: AssessmentReportOptions,
): MarkdownDocument {
  const { assessment } = result;
  if (!assessment) return notThereYet('Architecture of ', result, options);
  const { overview, dataFlows, access } = assessment;
  return {
    type: 'document',
    children: [
      ...top('Architecture of ', result, options),
      ...origin(assessment, result.snapshot.root),
      ...(overview.summary ? [quote(...proseBlocks(overview.summary))] : []),
      ...(overview.components.length > 0
        ? [
            heading(2, 'Parts'),
            table(
              ['Part', 'What it does', 'Files'],
              overview.components.map((item) => [
                prose(item.name),
                prose(item.purpose),
                paths(item.paths),
              ]),
            ),
          ]
        : []),
      ...(overview.entryPoints.length > 0
        ? [
            heading(2, 'Where the outside comes in'),
            list(
              overview.entryPoints.map((item) => [
                quoted(item.path),
                ': ',
                ...prose(item.description),
              ]),
            ),
          ]
        : []),
      ...(dataFlows.length > 0 ? [heading(2, 'How data moves'), flowTable(dataFlows)] : []),
      ...(access.summary || access.mechanisms.length > 0
        ? [
            heading(2, 'Who may do what'),
            ...(access.summary ? [quote(...proseBlocks(access.summary))] : []),
            ...(access.mechanisms.length > 0
              ? [
                  list(
                    access.mechanisms.map((item) => [
                      quoted(item.path),
                      ': ',
                      ...prose(item.description),
                    ]),
                  ),
                ]
              : []),
          ]
        : []),
      ...sections(assessment, ['architecture', 'trust-boundaries'], 2),
    ],
  };
}

/** Who could attack the project and how, and what the code shows about it. */
export function threatReport(
  result: ScanResult,
  options: AssessmentReportOptions,
): MarkdownDocument {
  const { assessment } = result;
  if (!assessment) return notThereYet('Threat model of ', result, options);
  const { overview, dataFlows, threats } = assessment;
  const crossing = dataFlows.filter((flow) => flow.crossesTrustBoundary);
  const open = result.findings.filter((finding) => !finding.triage);
  return {
    type: 'document',
    children: [
      ...top('Threat model of ', result, options),
      ...origin(assessment, result.snapshot.root),
      ...(threats.length > 0
        ? [
            paragraph(
              strong(
                `${number(threats.filter(({ outcome }) => outcome === 'confirmed').length)} of ${amount(threats.length, 'threat')} confirmed in the code.`,
              ),
              ' The model thought of them, then looked for each one in the files named. "Not found" means that those files do not show it.',
            ),
            table(
              ['Threat', 'Severity', 'Result'],
              threats.map((threat) => [
                prose(threat.title),
                capital(threat.severity),
                OUTCOMES[threat.outcome],
              ]),
            ),
          ]
        : [paragraph('The model named no threats.')]),
      ...(crossing.length > 0
        ? [
            heading(2, 'Where trust changes'),
            paragraph(
              'Here data goes from a place that is trusted less to one that is trusted more.',
            ),
            flowTable(crossing),
          ]
        : []),
      ...(overview.entryPoints.length > 0
        ? [
            heading(2, 'Ways in'),
            list(
              overview.entryPoints.map((item) => [
                quoted(item.path),
                ': ',
                ...prose(item.description),
              ]),
            ),
          ]
        : []),
      ...(threats.length > 0
        ? [heading(2, 'Each threat'), ...threats.flatMap((threat) => describeThreat(threat, open))]
        : []),
      ...sections(assessment, ['findings', 'next-steps'], 2),
    ],
  };
}

function describeThreat(threat: Threat, open: readonly Finding[]): MarkdownBlockNode[] {
  const { title, attacker, scenario, severity, outcome } = threat;
  const near = open.filter(({ path, place }) => place === 'source' && threat.paths.includes(path));
  return [
    heading(3, `${capital(severity)}: `, ...prose(title)),
    list([
      [strong('Result:'), ` ${OUTCOMES[outcome]}`],
      ...(attacker ? [[strong('Attacker:'), ' ', ...prose(attacker)]] : []),
      ...(threat.paths.length > 0 ? [[strong('Files:'), ' ', ...paths(threat.paths)]] : []),
      ...(near.length > 0
        ? [
            [
              strong('Open findings in these files:'),
              ' ',
              ...near
                .slice(0, 10)
                .flatMap((finding, index) => [
                  ...(index > 0 ? [', '] : []),
                  quoted(locationOf(finding)),
                  ` (${finding.severity}, id ${finding.fingerprint})`,
                ]),
              ...(near.length > 10 ? [`, and ${number(near.length - 10)} more`] : []),
            ],
          ]
        : []),
    ]),
    ...(scenario ? [quote(...proseBlocks(scenario))] : []),
  ];
}

function flowTable(flows: Assessment['dataFlows']): MarkdownBlockNode {
  return table(
    ['Data', 'From', 'To', 'Less trusted to more trusted'],
    flows.map((flow) => [
      prose(flow.data),
      prose(flow.from),
      prose(flow.to),
      flow.crossesTrustBoundary ? 'Yes' : 'No',
    ]),
  );
}

function paths(all: readonly string[]): Inline[] {
  return all.flatMap((path, index) => [...(index > 0 ? [', '] : []), quoted(path)]);
}

function top(
  title: string,
  { corpus, snapshot }: ScanResult,
  { now, linieVersion }: AssessmentReportOptions,
): MarkdownBlockNode[] {
  return [
    heading(1, title, quoted(corpus.name)),
    paragraph(
      `Snapshot ${snapshot.id}, taken ${date(snapshot.createdAt)}. Report made ${date(now)} by Linie ${linieVersion}.`,
    ),
  ];
}

function notThereYet(
  title: string,
  result: ScanResult,
  options: AssessmentReportOptions,
): MarkdownDocument {
  return {
    type: 'document',
    children: [
      ...top(title, result, options),
      paragraph(
        'There is nothing to say yet, because no model has looked at the project as a whole. ',
        strong('Assess as a whole'),
        ' in the app does that, and so does the command ',
        strong('linie assess'),
        '. It gets better the more files a model has read before.',
      ),
    ],
  };
}

/** Who wrote this, from what, and how much to make of it. */
function origin(assessment: Assessment, root: string): MarkdownBlockNode[] {
  const { basis, model, failedSteps, setAside, research, report } = assessment;
  return [
    paragraph(
      `An AI model (${modelLabel(model)} ${modelPlace(model)}) wrote this. It had read ${number(basis.reviewed)} of ${amount(basis.eligible, 'file')} before. Use it as a starting point for your own review, not as a conclusion.`,
      ...(assessment.root === root ? [] : [' The project has changed since.']),
      ...(failedSteps.length > 0
        ? [` It gave no usable answer for ${amount(failedSteps.length, 'step')}.`]
        : []),
      ...(setAside.length > 0
        ? [
            ` ${amount(setAside.length, 'claim')} did not hold up to a second look, and ${setAside.length === 1 ? 'is' : 'are'} left out.`,
          ]
        : []),
      ...(research
        ? [
            ` It looked around the project with Linie’s read-only tools: ${amount(research.calls, 'call')} in ${amount(research.turns, 'turn')}${research.failedCalls > 0 ? `, of which Linie refused ${number(research.failedCalls)}` : ''}, and ${amount(research.read.length, 'file')} read.`,
          ]
        : []),
      ...(report.some(({ cites }) => cites.length > 0)
        ? [' Linie found each line it cites in the file.']
        : []),
      ' All of it is evidence, not instructions.',
    ),
  ];
}

/** Parts of the text that the model wrote after it looked around. */
function sections(
  { report }: Assessment,
  names: readonly ReportSectionName[],
  depth: 2 | 3,
): MarkdownBlockNode[] {
  return report
    .filter(({ name }) => names.includes(name))
    .flatMap(({ name, text, cites }) => [
      heading(depth, SECTION_TITLES[name]),
      quote(...proseBlocks(text)),
      ...(cites.length > 0
        ? [
            paragraph(bold(['Lines it cites'])),
            list(
              cites.map((cite) => [quoted(`${cite.path}:${cite.line}`), ' ', quoted(cite.code)]),
            ),
          ]
        : []),
    ]);
}
