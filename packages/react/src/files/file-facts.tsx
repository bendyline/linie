import {
  type Assessment,
  type Decision,
  type FileDetails,
  type Finding,
  type KeptAnswer,
  bytes,
  modelLabel,
  modelPlace,
  printable,
} from '@bendyline/linie';
import { FindingDetail, SeverityMark } from '../finding-detail.tsx';
import { PLACE_NAMES, ago, amount, unreadText } from '../text.ts';
import { STATUS_NOTES } from './file-tree.tsx';

export interface FileFactsProps {
  path: string;
  details: FileDetails | null;
  findings: readonly Finding[];
  assessment: Assessment | null;
  answers: readonly KeptAnswer[];
  selected: Finding | null;
  onSelect(finding: Finding): void;
  onForget(fingerprint: string): void;
  onDecide(fingerprint: string, decision: Decision | null): void;
}

/** Everything Linie holds about one file: findings, what a model said, and plain facts. */
export function FileFacts({
  path,
  details,
  findings,
  assessment,
  answers,
  selected,
  onSelect,
  onForget,
  onDecide,
}: FileFactsProps) {
  const byLine = [...findings].sort((a, b) => a.line - b.line);
  const open = byLine.filter((finding) => finding !== selected && !finding.triage);
  const dismissed = byLine.filter((finding) => finding !== selected && finding.triage);
  return (
    <section className="linie-pane linie-facts" aria-label="About this file">
      {selected && (
        <FindingDetail
          key={selected.fingerprint}
          finding={selected}
          answer={answers.find(({ finding }) => finding.fingerprint === selected.fingerprint)}
          onForget={onForget}
          onDecide={onDecide}
        />
      )}
      {(open.length > 0 || !selected) && (
        <>
          <h3>{selected ? 'More in this file' : 'Findings'}</h3>
          {open.length > 0 ? (
            <FindingButtons findings={open} onSelect={onSelect} />
          ) : (
            <p className="linie-quiet">{nothingFound(details)}</p>
          )}
        </>
      )}
      {dismissed.length > 0 && (
        <details>
          <summary>{dismissed.length.toLocaleString()} dismissed</summary>
          <FindingButtons findings={dismissed} onSelect={onSelect} />
        </details>
      )}
      {details && <Review details={details} />}
      {assessment && <Mentions path={path} assessment={assessment} />}
      {details && <Facts details={details} />}
    </section>
  );
}

/** Never calls a file clean that was not checked. */
function nothingFound(details: FileDetails | null): string {
  if (!details) return 'None.';
  return details.status === 'analyzed'
    ? 'None of the checks found anything.'
    : `${STATUS_NOTES[details.status]}.`;
}

function FindingButtons({ findings, onSelect }: Pick<FileFactsProps, 'findings' | 'onSelect'>) {
  return (
    <ul className="linie-finding-list">
      {findings.map((finding) => (
        <li key={finding.fingerprint}>
          <button type="button" onClick={() => onSelect(finding)}>
            <SeverityMark severity={finding.severity} /> {printable(finding.title)}
            <small>
              {finding.where && `${printable(finding.where)}, `}
              {finding.where ? 'line' : 'Line'} {finding.line.toLocaleString()}
            </small>
          </button>
        </li>
      ))}
    </ul>
  );
}

const WHY_SET_ASIDE: Readonly<Record<string, string>> = {
  'quote not in file': 'it quoted code that is not in the file',
  speculative: 'it was a guess',
  'already handled': 'the code already prevents it',
  'no usable answer': 'the second look gave no usable answer',
};

function Review({ details: { review, status } }: { details: FileDetails }) {
  if (!review) {
    return status === 'analyzed' ? (
      <>
        <h3>AI review</h3>
        <p className="linie-quiet">No model has read this file.</p>
      </>
    ) : null;
  }
  return (
    <>
      <h3>AI review</h3>
      {review.status !== 'reviewed' ? (
        <p className="linie-quiet">
          {review.status === 'skipped' ? 'A model did not read it' : 'It failed'}:{' '}
          {printable(review.reason)}.
        </p>
      ) : (
        <>
          <p>{printable(review.purpose)}</p>
          <dl>
            <dt>Data from outside</dt>
            <dd>{printable(review.untrustedInput) || 'Not stated'}</dd>
            <dt>Model</dt>
            <dd>
              {printable(modelLabel(review.model))} {modelPlace(review.model)}
            </dd>
          </dl>
          {review.setAside.length > 0 && (
            <details>
              <summary>{amount(review.setAside.length, 'concern')} set aside</summary>
              <ul>
                {review.setAside.map(({ title, line, why }) => (
                  <li key={`${line} ${title}`}>
                    {printable(title)} (line {line.toLocaleString()}): {WHY_SET_ASIDE[why] ?? why}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="linie-quiet">A model wrote this. It can be wrong.</p>
        </>
      )}
    </>
  );
}

/** Where the assessment of the whole project talks about this file. */
function Mentions({ path, assessment }: { path: string; assessment: Assessment }) {
  const { overview, dataFlows, access, threats } = assessment;
  const here = ({ paths }: { paths: readonly string[] }) => paths.includes(path);
  const facts = [
    ...overview.components
      .filter(here)
      .map(({ name, purpose }) => ['Part of', `${name}: ${purpose}`] as const),
    ...overview.entryPoints
      .filter((entry) => entry.path === path)
      .map(({ description }) => ['Entry point', description] as const),
    ...dataFlows
      .filter(here)
      .map(({ data, from, to }) => ['Data', `${data}, from ${from} to ${to}`] as const),
    ...access.mechanisms
      .filter((mechanism) => mechanism.path === path)
      .map(({ description }) => ['Access', description] as const),
    ...threats
      .filter(here)
      .map(({ title, outcome }) => ['Threat', `${title} (${outcome})`] as const),
  ];
  if (facts.length === 0) return null;
  return (
    <>
      <h3>In the project</h3>
      <dl>
        {facts.map(([label, text]) => (
          <div key={`${label} ${text}`}>
            <dt>{label}</dt>
            <dd>{printable(text)}</dd>
          </div>
        ))}
      </dl>
      <p className="linie-quiet">From the assessment, which a model wrote. It can be wrong.</p>
    </>
  );
}

function Facts({ details }: { details: FileDetails }) {
  const { status, problem, kind, place, lines, capabilities, change, firstSeenAt, hash, unread } =
    details;
  const facts = [
    [
      'Checked',
      STATUS_NOTES[status] ??
        (unread ? 'Its text, by the built-in checks' : 'Yes, by the built-in checks'),
    ],
    ['Not read', unread && unreadText(unread)],
    ['Problem', problem && printable(problem)],
    ['Kind', kind],
    ['Where', PLACE_NAMES[place]],
    ['Size', details.bytes !== null && bytes(details.bytes)],
    ['Lines', lines?.toLocaleString()],
    ['Makes use of', capabilities.join(', ')],
    ['Latest change', change && `${change === 'added' ? 'Added' : 'Changed'} in the last snapshot`],
    ['First seen', firstSeenAt !== null && ago(firstSeenAt)],
  ] as const;
  return (
    <>
      <h3>Facts</h3>
      <dl>
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        <div>
          <dt>Fingerprint</dt>
          <dd>
            <code title="SHA-256 of the content">{hash}</code>
          </dd>
        </div>
      </dl>
    </>
  );
}
