import {
  type Commit,
  type Decision,
  type Finding,
  type KeptAnswer,
  type Severity,
  isAboutCodeNow,
  isFromModel,
  locationOf,
  printable,
} from '@bendyline/linie';
import { useContext, useEffect, useId, useState } from 'react';
import { FindingCommit } from './finding-commit.ts';
import { InvestigateFrom } from './investigate/investigate-from.ts';
import { SaidAbout } from './said-about.tsx';
import { PLACE_NAMES, ago } from './text.ts';
import { OpenReference } from './use-reference.ts';

export function SeverityMark({ severity }: { severity: Severity }) {
  return <span className={`linie-severity linie-${severity}`}>{severity}</span>;
}

export interface FindingDetailProps {
  finding: Finding;
  /** What somebody who worked on it said, if the user kept that. */
  answer?: KeptAnswer | undefined;
  onForget(fingerprint: string): void;
  onDecide(fingerprint: string, decision: Decision | null): void;
}

/** One finding with its evidence, and the buttons to dismiss it. */
export function FindingDetail({ finding, answer, onForget, onDecide }: FindingDetailProps) {
  // The reason somebody gave for it, to agree with or to change. One about other code is no reason.
  const isReason = answer?.outcome === 'not-a-problem' && isAboutCodeNow(answer);
  const [note, setNote] = useState(isReason ? printable(answer.note.replace(/\s+/g, ' ')) : '');
  const noteId = useId();
  const openReference = useContext(OpenReference);
  const investigate = useContext(InvestigateFrom)(finding.path);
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
        <code>{printable(locationOf(finding))}</code>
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
        <IntroducedIn fingerprint={finding.fingerprint} />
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

      {answer && (
        <section aria-label="What was said about it">
          <h3>What was said about it</h3>
          <SaidAbout answer={answer} />
          <button type="button" onClick={() => onForget(answer.finding.fingerprint)}>
            Forget this
          </button>
        </section>
      )}

      {finding.triage ? (
        <>
          <p>
            Dismissed as{' '}
            {finding.triage.state === 'accepted' ? 'an accepted risk' : 'not a problem'}
            {/* It can be what an agent wrote, once the user agreed with it. */}
            {finding.triage.note && `: ${printable(finding.triage.note)}`}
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

/** The commit that brought the finding, in a comparison. Searching history can take a moment. */
function IntroducedIn({ fingerprint }: { fingerprint: string }) {
  const find = useContext(FindingCommit);
  const [commit, setCommit] = useState<Commit | null | 'looking' | 'failed'>('looking');
  useEffect(() => {
    if (!find) return;
    let current = true;
    setCommit('looking');
    find(fingerprint).then(
      (found) => current && setCommit(found),
      () => current && setCommit('failed'),
    );
    return () => {
      current = false;
    };
  }, [find, fingerprint]);
  if (!find || commit === null || commit === 'failed') return null;
  return (
    <>
      <dt>Introduced in</dt>
      <dd>
        {commit === 'looking' ? (
          <span className="linie-quiet">Looking through the commits…</span>
        ) : (
          <>
            {/* Written by whoever made the commit. */}
            <code>{commit.id.slice(0, 7)}</code> {printable(commit.subject)}
            <small>
              {printable(commit.author)}, {ago(commit.time)}
            </small>
          </>
        )}
      </dd>
    </>
  );
}
