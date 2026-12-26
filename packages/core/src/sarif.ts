import { type Finding, type Severity, isFromModel } from './finding.ts';
import type { ScanResult } from './scan.ts';

const LEVELS: Record<Severity, 'note' | 'warning' | 'error'> = {
  info: 'note',
  low: 'note',
  medium: 'warning',
  high: 'error',
  critical: 'error',
};

/** The scale GitHub and others use to sort results. */
const SECURITY_SEVERITY: Record<Severity, string> = {
  info: '0.0',
  low: '3.0',
  medium: '5.5',
  high: '8.0',
  critical: '9.5',
};

/** Findings as a SARIF 2.1.0 log, the format most security tools can read. */
export function toSarif(result: ScanResult, linieVersion: string): object {
  const rules = [...new Map(result.findings.map((finding) => [finding.rule, finding])).values()];
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Linie',
            version: linieVersion,
            informationUri: 'https://github.com/bendyline/linie',
            rules: rules.map((rule) => ({
              id: rule.rule,
              ...describeRule(rule),
              defaultConfiguration: { level: LEVELS[rule.severity] },
              properties: {
                'security-severity': SECURITY_SEVERITY[rule.severity],
                tags: ['security', ...(rule.cwe ? [`external/cwe/${rule.cwe.toLowerCase()}`] : [])],
              },
            })),
          },
        },
        results: result.findings.map(toResult),
        // SARIF readers show nothing for files without results, so say what was covered.
        properties: { coverage: result.coverage, scanners: result.scanners },
      },
    ],
  };
}

/** A fixed rule always says the same. A model says something else about each finding of a kind. */
function describeRule(finding: Finding): object {
  const { rule, title, detail } = finding;
  const kind = rule.slice(rule.indexOf('/') + 1).replaceAll('-', ' ');
  const [short, full] = isFromModel(finding)
    ? [
        `Reported by an AI model: ${kind}`,
        'An AI model reported this and confirmed it on a second look. No person has. Check the code before you act on it.',
      ]
    : [title, detail];
  return { shortDescription: { text: short }, fullDescription: { text: full } };
}

function toResult(finding: Finding): object {
  const { perhapsPreventedBy } = finding;
  return {
    ruleId: finding.rule,
    level: LEVELS[finding.severity],
    message: { text: `${finding.title}. ${finding.detail}` },
    locations: [toFindingLocation(finding)],
    ...(perhapsPreventedBy && {
      relatedLocations: [
        {
          ...toLocation(perhapsPreventedBy.path, perhapsPreventedBy.line, perhapsPreventedBy.code),
          message: { text: 'Perhaps prevented by this line, according to an AI model' },
        },
      ],
    }),
    partialFingerprints: { 'linie/v1': finding.fingerprint },
    properties: { confidence: finding.confidence, place: finding.place },
    ...(finding.triage && {
      suppressions: [{ kind: 'external', status: 'accepted', justification: finding.triage.note }],
    }),
  };
}

function toFindingLocation({ path, line, evidence, where }: Finding): object {
  if (where === undefined) return toLocation(path, line, evidence);
  // The line is one of Linie's text, and the file has none. GitHub refuses a result without one.
  return {
    ...toLocation(path, 1, evidence),
    logicalLocations: [{ fullyQualifiedName: `${where}, line ${line} of the text` }],
  };
}

function toLocation(path: string, line: number, text: string): object {
  return {
    physicalLocation: {
      artifactLocation: { uri: path.split('/').map(encodeURIComponent).join('/') },
      region: { startLine: line, snippet: { text } },
    },
  };
}
