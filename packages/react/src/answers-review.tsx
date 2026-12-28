import { type FilledInList, isAboutCodeNow, locationOf, printable } from '@bendyline/linie';
import { useState } from 'react';
import { SeverityMark } from './finding-detail.tsx';
import { SaidAbout } from './said-about.tsx';
import { amount } from './text.ts';

export interface AnswersReviewProps {
  read: FilledInList;
  /** `dismiss` holds the findings that the user agrees are not a problem. */
  onKeep(dismiss: string[]): void;
  onCancel(): void;
}

/**
 * What a work list came back with, before anything of it is kept. Dismissing is a choice for each
 * finding by itself. There is no button for all at once: whoever wrote the answers read the scanned
 * files, and those can say anything.
 */
export function AnswersReview({ read, onKeep, onCancel }: AnswersReviewProps) {
  const { answers, open, problems } = read;
  const [dismiss, setDismiss] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string, isOn: boolean) => {
    const next = new Set(dismiss);
    if (isOn) next.add(id);
    else next.delete(id);
    setDismiss(next);
  };
  return (
    <section className="linie-answers" aria-label="Answers in the work list">
      <h2>{amount(answers.length, 'answer')} in the work list</h2>
      <p>
        These are claims. Keeping them shows each one beside its finding and in the reports, and
        changes nothing else.
        {open > 0 && ` ${amount(open, 'task')} ${open === 1 ? 'has' : 'have'} no answer yet.`}
      </p>
      {problems.length > 0 && (
        <ul className="linie-quiet">
          {problems.map((problem) => (
            <li key={problem}>{printable(problem)}</li>
          ))}
        </ul>
      )}
      <ul className="linie-answer-list">
        {answers.map((answer) => {
          const { finding, outcome, standing } = answer;
          const id = finding.fingerprint;
          return (
            <li key={id}>
              <h3>
                <SeverityMark severity={finding.severity} /> {printable(finding.title)}
              </h3>
              <p>
                <code>{printable(locationOf(finding))}</code>
              </p>
              <SaidAbout answer={answer} />
              {outcome === 'not-a-problem' && standing === 'found' && isAboutCodeNow(answer) && (
                <label>
                  <input
                    type="checkbox"
                    checked={dismiss.has(id)}
                    onChange={(event) => toggle(id, event.target.checked)}
                  />{' '}
                  I agree. Dismiss this finding
                </label>
              )}
            </li>
          );
        })}
      </ul>
      <p className="linie-decide">
        {answers.length > 0 && (
          <button type="button" className="linie-primary" onClick={() => onKeep([...dismiss])}>
            {dismiss.size > 0
              ? `Keep answers and dismiss ${amount(dismiss.size, 'finding')}`
              : 'Keep answers'}
          </button>
        )}
        <button type="button" onClick={onCancel}>
          {answers.length > 0 ? 'Cancel' : 'Close'}
        </button>
      </p>
    </section>
  );
}
