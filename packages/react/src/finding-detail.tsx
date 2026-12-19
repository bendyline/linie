import {
  type Decision,
  type Finding,
  type Severity,
  isFromModel,
  printable,
} from '@bendyline/linie';
import { useContext, useId, useState } from 'react';
import { InvestigateFrom } from './investigate/investigate-from.ts';
import { PLACE_NAMES } from './text.ts';
import { OpenReference } from './use-reference.ts';

export function SeverityMark({ severity }: { severity: Severity }) {
  return <span className={`linie-severity linie-${severity}`}>{severity}</span>;
}

export interface FindingDetailProps {
  finding: Finding;
  onDecide(fingerprint: string, decision: Decision | null): void;
}

/** One finding with its evidence, and the buttons to dismiss it. */
export function FindingDetail({ finding, onDecide }: FindingDetailProps) {
  const [note, setNote] = useState('');
  const noteId = useId();
  const openReference = useContext(OpenReference);
  const investigate = useContext(InvestigateFrom);
  const by = finding.perhapsPreventedBy;
  const decide = (state: Decision['state']) => onDecide(finding.fingerprint, { state, note });

  return (
    <article className="linie-detail" aria-label="Selected finding">
      <h2>{printable(finding.title)}</h2>
      {isFromModel(finding) && (
        <p className="linie-quiet">
          Reported by an AI model, which confirmed it on a second look. Models make mistakes, so
          check it yourself.
        </p>
      )}
      <p>{printable(finding.detail)}</p>
      <p>
        <code>
          {printable(finding.path)}:{finding.line}
        </code>
      </p>
      {/* Hostile text. React escapes it, and `printable` shows what hides. */}
      <pre>{finding.evidence.split('\n').map(printable).join('\n')}</pre>
      {by && (
        <section aria-label="Perhaps prevented">
          <p>
            Perhaps prevented by{' '}
            <code>
              {printable(by.path)}:{by.line}
            </code>
            , the model thinks. Check that this line really stops it:
          </p>
          <pre>{printable(by.code)}</pre>
        </section>
      )}
      <dl>
        <dt>Severity</dt>
        <dd>{finding.severity}</dd>
        <dt>Confidence</dt>
        <dd>{finding.confidence}</dd>
        <dt>Rule</dt>
        <dd>
          {finding.rule}
          {finding.cwe && (
            <>
              {' ('}
              {openReference ? (
                <button
                  type="button"
                  className="linie-link"
                  title="Read about this kind of weakness"
                  onClick={() => openReference(finding.cwe?.toLowerCase() ?? '')}
                >
                  {finding.cwe}
                </button>
              ) : (
                finding.cwe
              )}
              {')'}
            </>
          )}
        </dd>
        <dt>Where</dt>
        <dd>{PLACE_NAMES[finding.place]}</dd>
      </dl>
      {investigate && (
        <p>
          <button
            type="button"
            onClick={() =>
              investigate(
                { finding: finding.fingerprint },
                'Is this finding real in this code? Show how it could be used, what it affects, and how to fix it.',
              )
            }
          >
            Investigate with AI…
          </button>
        </p>
      )}

      {finding.triage ? (
        <>
          <p>
            Dismissed as{' '}
            {finding.triage.state === 'accepted' ? 'an accepted risk' : 'not a problem'}
            {finding.triage.note && `: ${finding.triage.note}`}
          </p>
          <button type="button" onClick={() => onDecide(finding.fingerprint, null)}>
            Show again
          </button>
        </>
      ) : (
        <div className="linie-decide">
          <label htmlFor={noteId}>Note</label>
          <input
            id={noteId}
            value={note}
            maxLength={2000}
            placeholder="Why it can be dismissed"
            onChange={(event) => setNote(event.target.value)}
          />
          <button type="button" onClick={() => decide('false-positive')}>
            Not a problem
          </button>
          <button type="button" onClick={() => decide('accepted')}>
            Accept the risk
          </button>
        </div>
      )}
    </article>
  );
}
