import type { Assessment } from '@bendyline/linie';
import type { MarkdownBlockNode } from '@bendyline/squisq/markdown';
import { heading, list, paragraph, quoted, table } from './document.ts';

const OUTCOMES: Record<Assessment['threats'][number]['outcome'], string> = {
  confirmed: 'Confirmed in the code',
  'not found in the code': 'Looked for, not found',
  'could not be checked': 'Could not be checked',
};

/**
 * What a model made of the project as a whole. Every word in it is the
 * model's, so it is quoted like text from a file.
 */
export function assessmentSection(assessment: Assessment, root: string): MarkdownBlockNode[] {
  const { overview, dataFlows, access, threats, basis, model, failedSteps } = assessment;
  return [
    heading(2, 'The project as a whole'),
    paragraph(
      `An AI model on this computer (${model}) wrote this section. It had read ${basis.reviewed.toLocaleString('en-US')} of ${basis.eligible.toLocaleString('en-US')} files before. Use it as a starting point for your own review, not as a conclusion.`,
      ...(assessment.root === root ? [] : [' The project has changed since.']),
      ...(failedSteps.length > 0
        ? [` It gave no usable answer for ${failedSteps.length.toLocaleString('en-US')} steps.`]
        : []),
    ),
    ...(overview.summary ? [paragraph(quoted(overview.summary))] : []),
    ...(overview.components.length > 0
      ? [
          heading(3, 'Parts'),
          table(
            ['Part', 'Purpose', 'Files'],
            overview.components.map((item) => [
              quoted(item.name),
              quoted(item.purpose),
              quoted(item.paths.join(', ')),
            ]),
          ),
        ]
      : []),
    ...(overview.entryPoints.length > 0
      ? [
          heading(3, 'Where the outside comes in'),
          list(
            overview.entryPoints.map((item) => [quoted(item.path), ': ', quoted(item.description)]),
          ),
        ]
      : []),
    ...(dataFlows.length > 0
      ? [
          heading(3, 'How data moves'),
          table(
            ['Data', 'From', 'To', 'Less trusted to more trusted'],
            dataFlows.map((flow) => [
              quoted(flow.data),
              quoted(flow.from),
              quoted(flow.to),
              flow.crossesTrustBoundary ? 'Yes' : 'No',
            ]),
          ),
        ]
      : []),
    ...(access.summary ? [heading(3, 'Who may do what'), paragraph(quoted(access.summary))] : []),
    ...(threats.length > 0
      ? [
          heading(3, 'Threats'),
          paragraph(
            'The model thought of these, then looked for each one in the files named. "Not found" means that those files do not show it.',
          ),
          table(
            ['Threat', 'Severity', 'Result', 'How'],
            threats.map((threat) => [
              quoted(threat.title),
              threat.severity,
              OUTCOMES[threat.outcome],
              quoted(threat.scenario),
            ]),
          ),
        ]
      : []),
  ];
}
