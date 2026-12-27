import { type AnswerNow, OUTCOME_NAMES, describeStanding, printable } from '@bendyline/linie';
import { ago } from './text.ts';

/** What somebody said about a finding, always next to what Linie knows itself. */
export function SaidAbout({ answer }: { answer: AnswerNow & { keptAt?: number } }) {
  const { outcome, by, note, keptAt } = answer;
  return (
    <div className="linie-said">
      <p>
        <strong>{OUTCOME_NAMES[outcome]}</strong>, says{' '}
        {by ? printable(by) : 'whoever worked on it'}
        {keptAt !== undefined && <span className="linie-quiet"> ({ago(keptAt)})</span>}
      </p>
      {/* Somebody else's words. React escapes them, and `printable` shows what hides. */}
      <blockquote>
        {note ? note.split('\n').map(printable).join('\n') : 'No reason given.'}
      </blockquote>
      <p className="linie-quiet">{describeStanding(answer)}</p>
    </div>
  );
}
