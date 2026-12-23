import type { Corpus, LinieHost } from '@bendyline/linie';
import { type ReactNode, useState } from 'react';
import { Dialog } from './dialog.tsx';
import { ErrorMessage } from './error-message.tsx';

export interface AddDialogProps {
  host: LinieHost;
  onAdded(corpus: Corpus): void;
  onClose(): void;
}

/** Asks what to check next. Each text says what leaves this computer. */
export function AddDialog({ host, onAdded, onClose }: AddDialogProps) {
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);

  /** Stays open when the user changes their mind, or when it does not work. */
  const add = async (choose: () => Promise<Corpus | null>) => {
    setError(null);
    try {
      const corpus = await choose();
      if (corpus) onAdded(corpus);
    } catch (problem) {
      setError((problem as Error).message);
    }
  };

  return (
    <Dialog
      title="What should Linie check?"
      className="linie-add"
      closeLabel="Cancel"
      onClose={onClose}
    >
      <ul>
        <Choice
          name="A folder"
          text="Looks for security problems and keeps watching for changes. Your files never leave this computer. Linie can also check the npm packages that the project depends on, when you ask it to."
        >
          <button type="button" className="linie-primary" onClick={() => add(host.addFolder)}>
            Choose folder…
          </button>
        </Choice>
        <Choice
          name="A lockfile on its own"
          text="Downloads and reads every npm package in it, without installing any. Their names go to npm and to OSV, a public database of vulnerabilities."
        >
          <button type="button" onClick={() => add(host.addNpmProject)}>
            Choose lockfile…
          </button>
        </Choice>
        <Choice
          name="A release file"
          text="Looks inside archives such as zip, tgz and asar, without running anything. It cannot open Windows or Mac installers yet."
        >
          <button type="button" onClick={() => add(host.addRelease)}>
            Choose file…
          </button>
        </Choice>
        <Choice
          name="A website"
          text="Reads what the site sends to every visitor, and the code its pages load from other servers. Slowly, and without signing in."
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void add(() => host.addWebsite(address.trim()));
            }}
          >
            <input
              aria-label="Address"
              placeholder="example.com"
              value={address}
              required
              maxLength={500}
              onChange={(event) => setAddress(event.target.value)}
            />
            <button type="submit">Read site…</button>
          </form>
        </Choice>
      </ul>
      {error && <ErrorMessage text={error} />}
    </Dialog>
  );
}

interface ChoiceProps {
  name: string;
  text: string;
  children: ReactNode;
}

/** One thing to choose, what it means, and the button for it. */
function Choice({ name, text, children }: ChoiceProps) {
  return (
    <li>
      <div>
        <strong>{name}</strong>
        <small>{text}</small>
      </div>
      {children}
    </li>
  );
}
