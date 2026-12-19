import {
  type Decision,
  type Finding,
  PLACES,
  type Place,
  SEVERITIES,
  type Severity,
  isFromModel,
  printable,
  severityRank,
} from '@bendyline/linie';
import { useId, useState } from 'react';
import { PLACE_NAMES, amount } from './text.ts';

/** More rows than this make the list slow, and nobody reads them all. */
const PAGE_SIZE = 200;

export interface FindingsTabProps {
  findings: readonly Finding[];
  onDecide(fingerprint: string, decision: Decision | null): void;
}

export function FindingsTab({ findings, onDecide }: FindingsTabProps) {
  const [place, setPlace] = useState<Place | 'all'>('source');
  const [minimum, setMinimum] = useState<Severity>('info');
  const [dismissed, setDismissed] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const shown = findings.filter(
    (finding) =>
      (finding.triage !== null) === dismissed &&
      (place === 'all' || finding.place === place) &&
      severityRank(finding.severity) >= severityRank(minimum),
  );
  const selected = shown.find((finding) => finding.fingerprint === selectedId) ?? shown[0];
  const elsewhere = findings.filter(
    (finding) => place !== 'all' && finding.place !== place && !finding.triage,
  ).length;

  return (
    <section aria-label="Findings">
      <div className="linie-filters">
        <label>
          Where{' '}
          <select value={place} onChange={(event) => setPlace(event.target.value as Place)}>
            {PLACES.map((value) => (
              <option key={value} value={value}>
                {PLACE_NAMES[value]}
              </option>
            ))}
            <option value="all">Everywhere</option>
          </select>
        </label>
        <label>
          At least{' '}
          <select value={minimum} onChange={(event) => setMinimum(event.target.value as Severity)}>
            {SEVERITIES.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={dismissed}
            onChange={(event) => setDismissed(event.target.checked)}
          />{' '}
          Dismissed
        </label>
        {!dismissed && elsewhere > 0 && <span>{amount(elsewhere, 'more finding')} elsewhere</span>}
      </div>

      {!selected ? (
        <p>No findings here. Linie's checks look for known patterns, so this is not a guarantee.</p>
      ) : (
        <div className="linie-findings">
          <ul aria-label="Findings">
            {shown.slice(0, limit).map((finding) => (
              <li key={finding.fingerprint}>
                <button
                  type="button"
                  aria-current={finding === selected ? 'true' : undefined}
                  onClick={() => setSelectedId(finding.fingerprint)}
                >
                  <SeverityMark severity={finding.severity} /> {printable(finding.title)}
                  <small>
                    {printable(finding.path)}:{finding.line}
                  </small>
                </button>
              </li>
            ))}
            {shown.length > limit && (
              <li>
                <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)}>
                  Show more ({(shown.length - limit).toLocaleString()} left)
                </button>
              </li>
            )}
          </ul>
          <FindingDetail key={selected.fingerprint} finding={selected} onDecide={onDecide} />
        </div>
      )}
    </section>
  );
}

export function SeverityMark({ severity }: { severity: Severity }) {
  return <span className={`linie-severity linie-${severity}`}>{severity}</span>;
}

function FindingDetail({
  finding,
  onDecide,
}: { finding: Finding; onDecide: FindingsTabProps['onDecide'] }) {
  const [note, setNote] = useState('');
  const noteId = useId();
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
      {/* The one place hostile text is shown. React escapes it, and `printable` shows what hides. */}
      <pre>{finding.evidence.split('\n').map(printable).join('\n')}</pre>
      <dl>
        <dt>Severity</dt>
        <dd>{finding.severity}</dd>
        <dt>Confidence</dt>
        <dd>{finding.confidence}</dd>
        <dt>Rule</dt>
        <dd>
          {finding.rule}
          {finding.cwe && ` (${finding.cwe})`}
        </dd>
        <dt>Where</dt>
        <dd>{PLACE_NAMES[finding.place]}</dd>
      </dl>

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
