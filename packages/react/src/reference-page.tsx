import { type LinieHost, bytes } from '@bendyline/linie';
import { CatalogPage } from './catalog-page.tsx';
import { ErrorMessage } from './error-message.tsx';
import { ProgressBar } from './progress-bar.tsx';
import type { ReferenceControl } from './use-reference.ts';

const NAME = 'Security reference';

export interface ReferencePageProps {
  host: LinieHost;
  control: ReferenceControl;
  articleId: string | null;
  onOpen(articleId: string): void;
}

/** What is known about kinds of attacks and how to prevent them. It came with the app, or is newer. */
export function ReferencePage({ host, control, articleId, onOpen }: ReferencePageProps) {
  const copy = control.state?.copy;
  if (!copy) {
    return (
      <section aria-label={NAME}>
        <h1>{NAME}</h1>
        <p>This copy of Linie came without it.</p>
        <Update control={control} />
      </section>
    );
  }
  return (
    <CatalogPage
      host={host}
      catalog="security"
      name={NAME}
      version={copy.version}
      searchLabel="Search the reference"
      articleId={articleId}
      onOpen={onOpen}
      overview={
        <>
          <p>
            {copy.documents.toLocaleString()} articles on weaknesses in software and how to prevent
            them, from MITRE, OWASP, OpenSSF and GitHub.
          </p>
          <p className="linie-quiet">
            Search for a weakness such as CWE-79, or choose a topic. Everything is on this computer.
          </p>
        </>
      }
    >
      <p className="linie-quiet">Version {copy.version}</p>
      <Update control={control} />
    </CatalogPage>
  );
}

function Update({ control }: { control: ReferenceControl }) {
  const { state, found, isLooking, download, problem } = control;
  if (!state?.canUpdate) return null;
  return (
    <div className="linie-update">
      {problem && <ErrorMessage text={problem} />}
      {download ? (
        <ProgressBar progress={download} label="Download of the security reference" />
      ) : found ? (
        <button type="button" onClick={control.update}>
          Get {found.version} ({bytes(found.bytes)})
        </button>
      ) : (
        <button type="button" disabled={isLooking} onClick={control.look}>
          {isLooking ? 'Asking GitHub…' : 'Look for an update'}
        </button>
      )}
      {found === null && !download && <output>This is the newest version.</output>}
    </div>
  );
}
