import {
  type Decision,
  type LinieHost,
  PLACES,
  type Place,
  SEVERITIES,
  type ScanResult,
  type Severity,
  printable,
  severityRank,
} from '@bendyline/linie';
import { useState } from 'react';
import { FileView } from './files/file-view.tsx';
import { SeverityMark } from './finding-detail.tsx';
import { Split } from './split.tsx';
import { PLACE_NAMES, amount } from './text.ts';

/** More rows than this make the list slow, and nobody reads them all. */
const PAGE_SIZE = 200;

export interface FindingsTabProps {
  host: LinieHost;
  result: ScanResult;
  /** The finding to start with. */
  first: string | null;
  onDecide(fingerprint: string, decision: Decision | null): void;
}

/** Every finding, next to the file it is in. */
export function FindingsTab({ host, result, first, onDecide }: FindingsTabProps) {
  const { findings } = result;
  const [place, setPlace] = useState<Place | 'all'>(() => {
    const start = findings.find((finding) => finding.fingerprint === first);
    return start && start.place !== 'source' ? 'all' : 'source';
  });
  const [minimum, setMinimum] = useState<Severity>('info');
  const [dismissed, setDismissed] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState(first);

  const shown = findings.filter(
    (finding) =>
      (finding.triage !== null) === dismissed &&
      (place === 'all' || finding.place === place) &&
      severityRank(finding.severity) >= severityRank(minimum),
  );
  // One that was picked in the file may be outside the filters. Show it anyway.
  const picked = findings.find((finding) => finding.fingerprint === selectedId);
  const selected = picked && (picked.triage !== null) === dismissed ? picked : shown[0];
  /** Change a filter, and start at the top of what it leaves. */
  const filter = (change: () => void) => {
    change();
    setSelectedId(null);
  };
  const elsewhere = findings.filter(
    (finding) => place !== 'all' && finding.place !== place && !finding.triage,
  ).length;

  return (
    <section className="linie-fill" aria-label="Findings">
      <div className="linie-filters">
        <label>
          Where{' '}
          <select
            value={place}
            onChange={(event) => filter(() => setPlace(event.target.value as Place))}
          >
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
          <select
            value={minimum}
            onChange={(event) => filter(() => setMinimum(event.target.value as Severity))}
          >
            {SEVERITIES.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={dismissed}
            onChange={(event) => filter(() => setDismissed(event.target.checked))}
          />{' '}
          Dismissed
        </label>
        {!dismissed && elsewhere > 0 && <span>{amount(elsewhere, 'more finding')} elsewhere</span>}
      </div>

      {!selected ? (
        <p>No findings here. Linie's checks look for known patterns, so this is not a guarantee.</p>
      ) : (
        <Split name="findings" initial={28}>
          <ul className="linie-pane linie-finding-list" aria-label="Findings">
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
                    {finding.perhapsPreventedBy && ', perhaps prevented'}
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
          <FileView
            host={host}
            result={result}
            path={selected.path}
            selected={selected}
            onSelect={(finding) => setSelectedId(finding.fingerprint)}
            onDecide={onDecide}
          />
        </Split>
      )}
    </section>
  );
}
