import {
  type Corpus,
  type CorpusSummary,
  type GitState,
  type LinieHost,
  type PullRequestList,
  printable,
} from '@bendyline/linie';
import { useCallback, useEffect, useState } from 'react';
import { ErrorMessage } from './error-message.tsx';
import { standing } from './sidebar.tsx';
import { ago, amount, partLabel } from './text.ts';

export interface GitTabProps {
  host: LinieHost;
  corpus: Corpus;
  git: GitState;
  /** The comparisons that the project has already. */
  parts: readonly CorpusSummary[];
  /** The user has let Linie use `gh`. */
  isConnected: boolean;
  attempt(work: () => Promise<unknown>): Promise<void>;
  onOpen(corpusId: string): void;
  /** A new part was made. It may not be in the list of everything yet. */
  onAdded(corpusId: string): Promise<void>;
  /** Linie may read the repository in another way now. */
  onChanged(): void;
  /** A program was allowed, so the settings say something new. */
  onSettingsChanged(): Promise<void>;
}

type Pulls =
  | { state: 'waiting' }
  | { state: 'failed'; why: string }
  | { state: 'listed'; list: PullRequestList };

/**
 * The project's repository: compare a branch with another, check work that is not committed yet,
 * and check a pull request. Nothing of it goes to a model, which only sees the files.
 */
export function GitTab({
  host,
  corpus,
  git,
  parts,
  isConnected,
  attempt,
  onOpen,
  onAdded,
  onChanged,
  onSettingsChanged,
}: GitTabProps) {
  const add = (make: () => Promise<string>) =>
    attempt(async () => {
      await onAdded(await make());
    });

  if (git.readBy === null) {
    return (
      <section className="linie-git" aria-label="Git">
        <p>{printable(git.problem ?? 'Linie cannot read this repository.')}</p>
        {git.runs.length === 0 ? (
          <>
            <p>
              Git itself can read it for Linie, with a fixed list of commands that only read,
              without your settings, hooks or the network. Linie asks before it runs git the first
              time.
            </p>
            <button
              type="button"
              className="linie-primary"
              onClick={() =>
                attempt(async () => {
                  if (await host.allowGit()) {
                    await onSettingsChanged();
                    onChanged();
                  }
                })
              }
            >
              Let git read it…
            </button>
          </>
        ) : (
          <>
            <p>
              Git does not run here, because settings of this repository would start a program when
              it does:
            </p>
            <ul className="linie-git-runs">
              {git.runs.map((setting) => (
                <li key={setting}>{printable(setting)}</li>
              ))}
            </ul>
          </>
        )}
      </section>
    );
  }

  const branch = git.branch;
  const canCompare = git.head !== null && git.base !== null && branch !== git.base;
  return (
    <section className="linie-git" aria-label="Git">
      <h2>This branch</h2>
      <p>
        {branch === null ? 'No branch is checked out' : `${printable(branch)} is checked out`}
        {git.head && `, at commit ${short(git.head)}`}.
        {git.readBy === 'git' && ' Git reads this repository for Linie.'}
      </p>
      {canCompare && (
        <button
          type="button"
          className="linie-primary"
          onClick={() => add(() => host.compareBranch(corpus.id, null, null))}
        >
          Compare with {printable(git.base ?? '')}
        </button>
      )}

      {git.head !== null && (
        <>
          <h2>Not committed yet</h2>
          <p>
            Linie compares the files that git tracks with the last commit, and checks the
            difference. Files that git does not track are in the scan of the project.
          </p>
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for parts of a form */}
          <div className="linie-actions linie-git-work" role="group" aria-label="Not committed">
            <button
              type="button"
              onClick={() => add(() => host.checkUncommitted(corpus.id, false))}
            >
              Check all changes
            </button>
            <button type="button" onClick={() => add(() => host.checkUncommitted(corpus.id, true))}>
              Check staged changes
            </button>
          </div>
        </>
      )}

      {git.branches.length > 1 && (
        <OtherBranches
          git={git}
          onCompare={(base, head) => add(() => host.compareBranch(corpus.id, base, head))}
        />
      )}

      {parts.length > 0 && (
        <>
          <h2>Comparisons</h2>
          <p>Linie checks them again when the files of the project change.</p>
          <ul className="linie-git-parts">
            {parts.map((part) => (
              <li key={part.corpus.id}>
                <button type="button" onClick={() => onOpen(part.corpus.id)}>
                  <strong>{printable(partLabel(part.corpus))}</strong>
                  <small>{standing(part)}</small>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>Pull requests</h2>
      {git.github === null ? (
        <p>The remotes of this repository name no repository on GitHub.</p>
      ) : isConnected ? (
        <PullRequests
          host={host}
          corpus={corpus}
          onCheck={(number) => add(() => host.checkPullRequest(corpus.id, number))}
        />
      ) : (
        <>
          <p>
            This repository is {printable(gitHubName(git.github))}. Through gh, the command line
            program of GitHub, Linie can list its open pull requests and check the files one
            changes. Linie asks gh only to read, and records each request in the network log.
          </p>
          <button
            type="button"
            onClick={() =>
              attempt(async () => {
                if ((await host.connectGitHub()) !== null) await onSettingsChanged();
              })
            }
          >
            Connect GitHub…
          </button>
        </>
      )}
    </section>
  );
}

function OtherBranches({
  git,
  onCompare,
}: {
  git: GitState;
  onCompare(base: string, head: string): void;
}) {
  const names = git.branches.map(({ name }) => name);
  const [head, setHead] = useState(git.branch ?? names[0] ?? '');
  const [base, setBase] = useState(git.base ?? names.find((name) => name !== head) ?? '');
  return (
    <>
      <h2>Other branches</h2>
      <div className="linie-git-pick">
        <label>
          Compare{' '}
          <select value={head} onChange={(event) => setHead(event.target.value)}>
            {names.map((name) => (
              <option key={name} value={name}>
                {printable(name)}
              </option>
            ))}
          </select>
        </label>
        <label>
          with{' '}
          <select value={base} onChange={(event) => setBase(event.target.value)}>
            {names.map((name) => (
              <option key={name} value={name}>
                {printable(name)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!head || !base || head === base}
          onClick={() => onCompare(base, head)}
        >
          Compare
        </button>
      </div>
    </>
  );
}

function PullRequests({
  host,
  corpus,
  onCheck,
}: {
  host: LinieHost;
  corpus: Corpus;
  onCheck(number: number): void;
}) {
  const [pulls, setPulls] = useState<Pulls>({ state: 'waiting' });
  const list = useCallback(() => {
    setPulls({ state: 'waiting' });
    return host.listPullRequests(corpus.id).then(
      (list) => setPulls({ state: 'listed', list }),
      (error: Error) => setPulls({ state: 'failed', why: error.message }),
    );
  }, [host, corpus.id]);
  useEffect(() => {
    void list();
  }, [list]);

  if (pulls.state === 'waiting') return <p className="linie-quiet">Asking GitHub…</p>;
  if (pulls.state === 'failed') {
    return (
      <>
        <ErrorMessage text={pulls.why} />
        <button type="button" onClick={() => list()}>
          Try again
        </button>
      </>
    );
  }
  const { repository, account, pullRequests } = pulls.list;
  return (
    <>
      <p>
        {pullRequests.length === 0
          ? `${printable(gitHubName(repository))} has no open pull requests`
          : `${amount(pullRequests.length, 'open pull request')} of ${printable(gitHubName(repository))}`}
        , as {printable(account)} sees them.{' '}
        <button type="button" className="linie-link" onClick={() => list()}>
          Look again
        </button>
      </p>
      {pullRequests.length > 0 && (
        <ul className="linie-pull-requests">
          {pullRequests.map((pull) => (
            <li key={pull.number}>
              <div>
                <strong>
                  {pull.number}: {printable(pull.title)}
                </strong>
                <small>
                  {printable(pull.head)} into {printable(pull.base)}, by {printable(pull.author)},{' '}
                  {pull.draft ? 'a draft, ' : ''}changed {ago(pull.updatedAt)}
                </small>
              </div>
              <button
                type="button"
                aria-label={`Check pull request ${pull.number}`}
                onClick={() => onCheck(pull.number)}
              >
                Check
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function short(commit: string): string {
  return commit.slice(0, 7);
}

function gitHubName({ host, owner, repo }: { host: string; owner: string; repo: string }): string {
  return host === 'github.com' ? `${owner}/${repo}` : `${host}/${owner}/${repo}`;
}
