import { type Dependencies, FILE_STAGES, printable } from '@bendyline/linie';
import { PackagesTab } from './packages-tab.tsx';
import { ago, amount } from './text.ts';

export interface DependenciesTabProps {
  dependencies: Dependencies;
  isBusy: boolean;
  onCheck(): void;
  /** Show everything Linie knows about the packages: findings, files and changes. */
  onOpen(corpusId: string): void;
}

/** What a project depends on: an offer to check it first, and how each package stands after that. */
export function DependenciesTab({ dependencies, isBusy, onCheck, onOpen }: DependenciesTabProps) {
  const { corpusId, checkedAt, packages, stages, unread } = dependencies;
  const total = FILE_STAGES.reduce((sum, stage) => sum + stages[stage], 0);
  const known = stages.reviewed + stages.unread + stages.analyzed;
  return (
    <section className="linie-dependencies" aria-label="Dependencies">
      {total > 0 && !packages && (
        <>
          <p>
            The lockfiles of this project install {amount(total, 'npm package')}. When you ask for
            it, Linie downloads and reads each one, without installing or running any, and keeps up
            when they change. Their names go to npm and to OSV, a public database of
            vulnerabilities.
            {known > 0 &&
              ` It already knows ${known.toLocaleString()} of them from another project.`}
          </p>
          <button type="button" className="linie-primary" disabled={isBusy} onClick={onCheck}>
            Check dependencies
          </button>
        </>
      )}
      {packages && (
        <>
          <p>
            {amount(total, 'package')}
            {checkedAt !== null && `, last checked ${ago(checkedAt)}`}.
            {stages.pending > 0 && ` ${amount(stages.pending, 'package')} not checked yet.`}{' '}
            {corpusId !== null && (
              <button type="button" onClick={() => onOpen(corpusId)}>
                Show findings and files
              </button>
            )}
          </p>
          <PackagesTab packages={packages} />
        </>
      )}
      {unread.length > 0 && (
        <>
          <p>Linie could not use these lists, so it says nothing about what is in them:</p>
          <ul className="linie-unread">
            {unread.map(({ path, why }) => (
              <li key={path}>
                <strong>{printable(path)}</strong> <small>{why}.</small>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
