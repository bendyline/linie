import type { ChatTurn } from '@bendyline/gezel-app-kit/react';
import { ISSUE_OUTCOMES, REMEDIATION_SECTION_TITLES, printable } from '@bendyline/linie';
import { SeverityMark } from '../finding-detail.tsx';
import { recordOf } from './investigation-store.ts';

export interface TurnFooterProps {
  turn: ChatTurn;
  /** Fingerprints of the project's findings, to know which can be shown. */
  findings: ReadonlySet<string>;
  onShowFinding(fingerprint: string): void;
}

/** What an answer did besides talk: problems it logged, what came of them, and what it wrote. */
export function TurnFooter({ turn, findings, onShowFinding }: TurnFooterProps) {
  const record = recordOf(turn);
  if (!record || record.status === 'answering') return null;
  const { issues, sections, finish } = record;
  return (
    <>
      {issues.length > 0 && (
        <ul className="linie-issues" aria-label="Problems the model logged">
          {issues.map((issue) => (
            <li key={`${issue.path} ${issue.line} ${issue.title}`} data-outcome={issue.outcome}>
              <SeverityMark severity={issue.severity} /> {printable(issue.title)}
              <small>
                {printable(issue.path)}:{issue.line}. {ISSUE_OUTCOMES[issue.outcome]}.
                {issue.fingerprint && findings.has(issue.fingerprint) && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="linie-link"
                      onClick={() => onShowFinding(issue.fingerprint as string)}
                    >
                      Show the finding
                    </button>
                  </>
                )}
              </small>
            </li>
          ))}
        </ul>
      )}
      {sections.length > 0 && (
        <p className="linie-quiet">
          Wrote {sections.map((name) => `“${REMEDIATION_SECTION_TITLES[name]}”`).join(', ')} in the
          report.
        </p>
      )}
      {finish === 'tool_limit' && (
        <p className="linie-quiet">
          The model used as many tools as one answer may. Ask it to go on where it stopped.
        </p>
      )}
    </>
  );
}
