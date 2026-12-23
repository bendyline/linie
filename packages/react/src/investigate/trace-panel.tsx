import {
  type Investigation,
  type InvestigationTurn,
  type LinieHost,
  modelLabel,
  printable,
} from '@bendyline/linie';
import { useState } from 'react';

const LISTINGS: Record<NonNullable<InvestigationTurn['window']>['toolListing'], string> = {
  full: 'in full',
  compact: 'shortened',
  core: 'only the most used ones',
};

const FINISHES: Record<NonNullable<InvestigationTurn['finish']>, string> = {
  stop: 'it was done',
  end_turn: 'it was done',
  length: 'it reached the length limit',
  cancelled: 'it was stopped',
  tool_limit: 'it used as many tools as an answer may',
};

export interface TracePanelProps {
  host: LinieHost;
  investigation: Investigation | null;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** How each answer came about: every tool call, and how Gezel fitted it in the model's window. */
export function TracePanel({ host, investigation, attempt }: TracePanelProps) {
  const [saved, setSaved] = useState<string | null>(null);
  if (!investigation || investigation.turns.length === 0) {
    return <p className="linie-quiet">Each answer's tool calls show here, as they happen.</p>;
  }
  const { id } = investigation;
  const save = () => attempt(async () => setSaved(await host.saveInvestigationTrace(id)));
  return (
    <div className="linie-trace">
      <p>
        <button type="button" onClick={save}>
          Save trace…
        </button>
      </p>
      {saved && <output className="linie-saved">Saved to {saved}</output>}
      {investigation.turns.map((turn, index) => (
        <section key={turn.id} aria-label={`Answer ${index + 1}`}>
          <h3>
            Answer {index + 1}{' '}
            <small className="linie-quiet">by {printable(modelLabel(turn.model))}</small>
          </h3>
          <p className="linie-quiet">{facts(turn).join('. ')}.</p>
          {turn.steps.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th scope="col">Tool</th>
                  <th scope="col">What it did</th>
                  <th scope="col">Result</th>
                  <th scope="col">Time</th>
                </tr>
              </thead>
              <tbody>
                {turn.steps.map((step) => (
                  <tr key={step.callId} data-state={step.state}>
                    <td>
                      <code>{printable(step.tool)}</code>
                    </td>
                    <td>
                      <details>
                        <summary>{printable(step.summary)}</summary>
                        <pre>{printable(step.input)}</pre>
                      </details>
                    </td>
                    <td>
                      {step.state === 'running'
                        ? 'running'
                        : step.state === 'failed'
                          ? 'failed'
                          : `${(step.resultChars ?? 0).toLocaleString()} characters${step.cut ? ', cut to fit' : ''}`}
                    </td>
                    <td>
                      {step.durationMs === null ? '' : `${(step.durationMs / 1000).toFixed(1)} s`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
    </div>
  );
}

function facts(turn: InvestigationTurn): string[] {
  const { window, tokens } = turn;
  return [
    turn.status === 'answering'
      ? 'Answering'
      : turn.finish
        ? `It stopped because ${FINISHES[turn.finish]}`
        : turn.status === 'error'
          ? 'It failed'
          : 'It stopped',
    ...(window
      ? [
          `A window of ${window.contextWindow.toLocaleString()} tokens${window.usedTokens === null ? '' : `, ${window.usedTokens.toLocaleString()} used`}`,
          `Tools described ${LISTINGS[window.toolListing]}`,
          `History: ${window.history.kept} kept, ${window.history.trimmed} trimmed, ${window.history.condensed} condensed`,
        ]
      : []),
    ...(tokens
      ? [
          `${(tokens.prompt ?? 0).toLocaleString()} tokens read, ${(tokens.answer ?? 0).toLocaleString()} written`,
        ]
      : []),
  ];
}
