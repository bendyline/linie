import {
  AUDIENCES,
  type Allowance,
  type AllowanceScope,
  type Audience,
  type LinieHost,
  REMARK_GROUPS,
  REMARK_GROUP_LABELS,
  REMARK_KINDS,
  REMARK_KIND_LABELS,
  type Remark,
  type RemarkKind,
  type RemarkTopic,
  type ScanResult,
  type Wording,
  openRemarks,
  printable,
  remarkGroup,
  remarkTopics,
} from '@bendyline/linie';
import { useEffect, useState } from 'react';
import type { Marked } from './files/code-viewer.tsx';
import { FileContent, useFile } from './files/file-content.tsx';
import { Split } from './split.tsx';
import { amount } from './text.ts';

const AUDIENCE_NAMES: Record<Audience, string> = {
  users: 'Everyone who uses it',
  readers: 'Readers of its documents',
  developers: 'Developers who read the code',
  tests: 'Developers who read the tests',
};

/** More rows than this make the list slow, and nobody reads them all. */
const PAGE_SIZE = 200;
/** Other places of the same word that are listed beside a file. */
const MAX_PLACES = 100;

export interface WordingTabProps {
  host: LinieHost;
  /** Loaded again after every scan and decision, and the wording with it. */
  result: ScanResult;
  onOpenFile(path: string): void;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** Text that others should perhaps not read, and buttons to say that it is OK. */
export function WordingTab({ host, result, onOpenFile, attempt }: WordingTabProps) {
  const [wording, setWording] = useState<Wording | null>(null);
  const corpusId = result.corpus.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every result may come with new wording
  useEffect(() => {
    let current = true;
    void attempt(async () => {
      const loaded = await host.getWording(corpusId);
      if (current) setWording(loaded);
    });
    return () => {
      current = false;
    };
  }, [host, corpusId, result, attempt]);

  if (!wording) return <output className="linie-quiet">Loading the wording</output>;
  return (
    <WordingView
      host={host}
      result={result}
      wording={wording}
      onAllow={(remark, scope) => attempt(() => host.allowWording(corpusId, remark.id, scope))}
      onDisallow={(allowance) => attempt(() => host.disallowWording(corpusId, allowance.id))}
      onOpenFile={onOpenFile}
    />
  );
}

export interface WordingViewProps {
  host: LinieHost;
  result: ScanResult;
  wording: Wording;
  onAllow(remark: Remark, scope: AllowanceScope): void;
  onDisallow(allowance: Allowance): void;
  onOpenFile(path: string): void;
}

export function WordingView({
  host,
  result,
  wording,
  onAllow,
  onDisallow,
  onOpenFile,
}: WordingViewProps) {
  const [audience, setAudience] = useState<Audience | 'all'>('all');
  const [kind, setKind] = useState<RemarkKind | 'all'>('all');
  const [onlyAdded, setOnlyAdded] = useState(wording.added !== null);
  const [showsAllowed, setShowsAllowed] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const open = openRemarks(wording);
  const added = onlyAdded && wording.added ? new Set(wording.added) : null;
  const shown = open.filter(
    (remark) =>
      (audience === 'all' || remark.audience === audience) &&
      (kind === 'all' || remark.kind === kind) &&
      (!added || added.has(remark.id)),
  );
  const topics = inGroups(remarkTopics(shown));
  const inOrder = topics.flatMap(({ remarks }) => remarks);
  const selected = inOrder.find(({ id }) => id === selectedId) ?? inOrder[0];
  const topic = topics.find(({ remarks }) => remarks.some((remark) => remark === selected));
  const allow = (remark: Remark, scope: AllowanceScope) => {
    setSelectedId(nextAfter(inOrder, remark, scope)?.id ?? null);
    onAllow(remark, scope);
  };
  const kinds = REMARK_KINDS.filter((value) => open.some((remark) => remark.kind === value));

  return (
    <section className="linie-fill" aria-label="Wording">
      <div className="linie-filters">
        <label>
          Who sees it{' '}
          <select
            value={audience}
            onChange={(event) => setAudience(event.target.value as Audience)}
          >
            <option value="all">Anyone</option>
            {AUDIENCES.map((value) => (
              <option key={value} value={value}>
                {AUDIENCE_NAMES[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Kind{' '}
          <select value={kind} onChange={(event) => setKind(event.target.value as RemarkKind)}>
            <option value="all">All</option>
            {kinds.map((value) => (
              <option key={value} value={value}>
                {REMARK_KIND_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        {wording.added && (
          <label>
            <input
              type="checkbox"
              checked={onlyAdded}
              onChange={(event) => setOnlyAdded(event.target.checked)}
            />{' '}
            Only what is new
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={showsAllowed}
            onChange={(event) => setShowsAllowed(event.target.checked)}
          />{' '}
          What you said is OK
        </label>
      </div>
      <output className="linie-status">{standing(wording)}</output>

      {showsAllowed ? (
        <Allowances wording={wording} onDisallow={onDisallow} />
      ) : !selected || !topic ? (
        <p>
          Nothing to look at here. Linie knows many words and patterns, but no check finds
          everything that is private or embarrassing.
        </p>
      ) : (
        <Split name="wording" initial={28}>
          <ul className="linie-pane linie-finding-list" aria-label="Wording">
            {topics.slice(0, limit).map((item, index) => (
              <TopicRow
                key={`${item.kind} ${item.about}`}
                topic={item}
                // The first of each group gets its name above it.
                startsGroup={
                  index === 0 ||
                  remarkGroup((topics[index - 1] as RemarkTopic).kind) !== remarkGroup(item.kind)
                }
                isSelected={item === topic}
                onSelect={() => setSelectedId((item.remarks[0] as Remark).id)}
              />
            ))}
            {topics.length > limit && (
              <li>
                <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)}>
                  Show more ({(topics.length - limit).toLocaleString()} left)
                </button>
              </li>
            )}
          </ul>
          <RemarkView
            host={host}
            result={result}
            remark={selected}
            topic={topic}
            inSameFile={shown.filter((other) => isSameFile(other, selected))}
            onSelect={setSelectedId}
            onAllow={allow}
            onOpenFile={onOpenFile}
          />
        </Split>
      )}
    </section>
  );
}

function inGroups(topics: readonly RemarkTopic[]): RemarkTopic[] {
  return REMARK_GROUPS.flatMap((group) => topics.filter(({ kind }) => remarkGroup(kind) === group));
}

function isSameFile(a: Remark, b: Remark): boolean {
  return 'path' in a.where && 'path' in b.where && a.where.path === b.where.path;
}

/** What to look at once a remark is OK: the next one that still needs a decision then. */
export function nextAfter(
  remarks: readonly Remark[],
  current: Remark,
  scope: AllowanceScope,
): Remark | undefined {
  const isCovered = ({ term, quote }: Remark) =>
    term === current.term && (scope !== 'text' || quote === current.quote);
  const at = remarks.indexOf(current);
  return (
    remarks.slice(at + 1).find((remark) => !isCovered(remark)) ??
    remarks.slice(0, at).findLast((remark) => !isCovered(remark))
  );
}

interface TopicRowProps {
  topic: RemarkTopic;
  startsGroup: boolean;
  isSelected: boolean;
  onSelect(): void;
}

function TopicRow({ topic, startsGroup, isSelected, onSelect }: TopicRowProps) {
  const { kind, about, remarks } = topic;
  const files = new Set(remarks.map(({ where }) => ('path' in where ? where.path : where.commit)));
  return (
    <li>
      {startsGroup && <h3>{REMARK_GROUP_LABELS[remarkGroup(kind)]}</h3>}
      <button type="button" aria-current={isSelected ? 'true' : undefined} onClick={onSelect}>
        {printable(about)}
        <small>
          {REMARK_KIND_LABELS[kind]}, {amount(remarks.length, 'place')}
          {files.size > 1 && ` in ${files.size.toLocaleString()} files`}
        </small>
      </button>
    </li>
  );
}

interface RemarkViewProps {
  host: LinieHost;
  result: ScanResult;
  remark: Remark;
  topic: RemarkTopic;
  inSameFile: readonly Remark[];
  onSelect(id: string): void;
  onAllow(remark: Remark, scope: AllowanceScope): void;
  onOpenFile(path: string): void;
}

function RemarkView({ remark, ...props }: RemarkViewProps) {
  const { where } = remark;
  const detail = <RemarkDetail remark={remark} {...props} />;
  if ('path' in where) {
    return (
      <Split name="wording-file" initial={62}>
        <RemarkFile remark={remark} path={where.path} {...props} />
        {detail}
      </Split>
    );
  }
  return detail;
}

type RemarkMark = Marked & { id: string };

function RemarkFile({
  host,
  result,
  remark,
  path,
  inSameFile,
  onSelect,
  onOpenFile,
}: Omit<RemarkViewProps, 'topic' | 'onAllow'> & { path: string }) {
  const file = useFile(host, result.corpus.id, path, result);
  // Gray, as red and amber mean a security problem.
  const marks = inSameFile.map(
    ({ id, line, quote }): RemarkMark => ({
      id,
      line,
      evidence: quote,
      severity: 'low',
      triage: null,
    }),
  );
  return (
    <FileContent
      path={path}
      file={file}
      marks={marks}
      selected={marks.find(({ id }) => id === remark.id) ?? null}
      onSelect={(mark) => onSelect((mark as RemarkMark).id)}
    >
      <button type="button" onClick={() => onOpenFile(path)}>
        Show in Files
      </button>
    </FileContent>
  );
}

function RemarkDetail({
  remark,
  topic,
  onSelect,
  onAllow,
}: Pick<RemarkViewProps, 'remark' | 'topic' | 'onSelect' | 'onAllow'>) {
  const { kind, by, term, quote, why, audience } = remark;
  const others = topic.remarks.filter((other) => other !== remark);
  const isData = kind === 'people' || kind === 'number';
  return (
    <section className="linie-pane linie-facts" aria-label="About this text">
      <article className="linie-detail" aria-label="Selected text">
        <h2>{printable(topic.about)}</h2>
        {by === 'model' && (
          <p className="linie-quiet">
            Noticed by an AI model. Models make mistakes, so judge it yourself.
          </p>
        )}
        {why && why !== topic.about && <p>{printable(why)}</p>}
        <p>
          <code>{placeOfRemark(remark)}</code>
        </p>
        {/* Hostile text. React escapes it, and `printable` shows what hides. */}
        <pre>{printable(quote)}</pre>
        <dl>
          <dt>Kind</dt>
          <dd>{REMARK_KIND_LABELS[kind]}</dd>
          <dt>Who sees it</dt>
          <dd>{AUDIENCE_NAMES[audience]}</dd>
        </dl>
        <div className="linie-toolbar">
          <button type="button" onClick={() => onAllow(remark, 'text')}>
            It's OK
          </button>
          {term !== null && (
            <button type="button" onClick={() => onAllow(remark, 'project')}>
              OK in this project
            </button>
          )}
          {term !== null && !isData && (
            <button type="button" onClick={() => onAllow(remark, 'everywhere')}>
              OK everywhere
            </button>
          )}
        </div>
        <p className="linie-quiet">
          “It's OK” is about this text, wherever it is in the project.
          {term !== null && ' The others are about every text with this in it.'}
        </p>
      </article>
      {others.length > 0 && (
        <>
          <h3>{amount(others.length, 'more place')}</h3>
          <ul className="linie-finding-list">
            {others.slice(0, MAX_PLACES).map((other) => (
              <li key={other.id}>
                <button type="button" onClick={() => onSelect(other.id)}>
                  {printable(other.quote)}
                  <small>{placeOfRemark(other)}</small>
                </button>
              </li>
            ))}
          </ul>
          {others.length > MAX_PLACES && (
            <p className="linie-quiet">
              And {(others.length - MAX_PLACES).toLocaleString()} beyond these.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function placeOfRemark({ kind, where, line }: Remark): string {
  return 'path' in where
    ? `${printable(where.path)}${kind === 'picture' ? '' : `:${line}`}`
    : `Commit ${where.commit.slice(0, 7)}: ${printable(where.subject)}`;
}

const SCOPE_NAMES: Record<AllowanceScope, string> = {
  text: 'Only this text',
  project: 'In this project',
  everywhere: 'In every project',
};

function Allowances({
  wording: { allowances, remarks },
  onDisallow,
}: Pick<WordingViewProps, 'wording' | 'onDisallow'>) {
  if (allowances.length === 0) return <p>You have not said that anything is OK here.</p>;
  const counts = Map.groupBy(remarks, ({ allowed }) => allowed?.id);
  return (
    <ul className="linie-programs linie-allowed" aria-label="What you said is OK">
      {allowances.map((allowance) => {
        const { id, scope, term, text } = allowance;
        return (
          <li key={id}>
            <span>
              {printable(term ?? text ?? '')}
              <small>
                {SCOPE_NAMES[scope]}
                {term !== null && text !== null && `: ${printable(text)}`},{' '}
                {amount(counts.get(id)?.length ?? 0, 'place')} here
              </small>
            </span>
            <button type="button" onClick={() => onDisallow(allowance)}>
              Show again
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** What was looked at, and what was not. */
function standing(wording: Wording): string {
  const { isOn, coverage, review, pictureReview, publicContacts, more, commits } = wording;
  const { files, checked, thirdParty, generated, pictures, tooLarge, failed, pending } = coverage;
  const parts: [number, string][] = [
    [thirdParty, 'by others'],
    [generated, 'made by tools'],
    [tooLarge, 'too large'],
    [failed, 'that could not be checked'],
    [pending, 'not checked yet'],
  ];
  const leftOut = parts
    .filter(([count]) => count > 0)
    .map(([count, why]) => `${count.toLocaleString()} ${why}`);
  return [
    ...(isOn ? [] : ['This check is off in the settings']),
    `Read ${checked.toLocaleString()} of ${amount(files, 'file')}${leftOut.length > 0 ? `, without ${leftOut.join(', ')}` : ''}`,
    ...(pictures > 0
      ? [
          `Read what the files of ${amount(pictures, 'picture')} say${pictureReview ? '' : ', and not what they show'}`,
        ]
      : []),
    ...(review ? [readByModel(review)] : []),
    ...(pictureReview ? [seenByModel(pictureReview)] : []),
    ...(commits ? [`Checked the messages of ${amount(commits, 'commit')}`] : []),
    ...(publicContacts > 0
      ? [
          `${amount(publicContacts, 'contact')} left out that ${publicContacts === 1 ? 'is' : 'are'} public or made up`,
        ]
      : []),
    ...(more > 0 ? [`${amount(more, 'more place')} in files with very many`] : []),
  ].join('. ');
}

/** How many pictures a model looked at, and why not at the others. */
function seenByModel(review: NonNullable<Wording['pictureReview']>): string {
  const { pictures, lookedAt, small, tooLarge, unreadable, noModel, failed, pending } = review;
  const parts: [number, string][] = [
    [small, 'too small to show much'],
    [tooLarge, 'too large'],
    [unreadable, 'of a kind that Linie cannot read'],
    [noModel, 'left out, as the model cannot see or is not on this computer'],
    [failed, 'without a usable answer'],
    [pending, 'not looked at yet'],
  ];
  const others = parts
    .filter(([count]) => count > 0)
    .map(([count, why]) => `, ${count.toLocaleString()} ${why}`);
  return `A model looked at ${lookedAt.toLocaleString()} of ${amount(pictures, 'picture')}${others.join('')}`;
}

/** How much of it a model read too. */
function readByModel(review: NonNullable<Wording['review']>): string {
  const { files, read, inPart, heldBack, failed, setAside } = review;
  const parts: [number, string][] = [
    [inPart, 'only in part'],
    [heldBack, 'kept on this computer because they list people'],
    [failed, 'without a usable answer'],
  ];
  const notes = parts
    .filter(([count]) => count > 0)
    .map(([count, why]) => `${count.toLocaleString()} ${why}`);
  const aside = setAside > 0 ? `. ${amount(setAside, 'remark')} of it did not hold up` : '';
  return `A model read ${read.toLocaleString()} of ${amount(files, 'file')}${notes.length > 0 ? `, ${notes.join(', ')}` : ''}${aside}`;
}
