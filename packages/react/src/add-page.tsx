import type { Corpus, LinieHost } from '@bendyline/linie';
import { useState } from 'react';

export interface AddPageProps {
  host: LinieHost;
  /** Show what was chosen, or stay here when the user cancels. */
  add(choose: () => Promise<Corpus | null>): Promise<void>;
}

/** Everything Linie can check. Each text says what leaves this computer. */
export function AddPage({ host, add }: AddPageProps) {
  const [address, setAddress] = useState('');
  return (
    <section className="linie-start">
      <h1>What should Linie check?</h1>

      <h2>A folder</h2>
      <p>
        Linie looks for security problems and keeps watching the folder for changes. It never
        changes your files, and they never leave this computer.
      </p>
      <button type="button" className="linie-primary" onClick={() => add(host.addFolder)}>
        Add folder
      </button>

      <h2>The npm packages of a project</h2>
      <p>
        Choose a lockfile. Linie downloads and reads every package in it without installing any. For
        this it sends their names to npm and to OSV, a public database of vulnerabilities.
      </p>
      <button type="button" onClick={() => add(host.addNpmProject)}>
        Choose lockfile
      </button>

      <h2>A release file</h2>
      <p>
        Linie looks inside archives, such as zip, tgz and asar files, without running or unpacking
        them on disk. It cannot open Windows or Mac installers yet.
      </p>
      <button type="button" onClick={() => add(host.addRelease)}>
        Choose file
      </button>

      <h2>A website</h2>
      <p>
        Linie reads what the site sends to every visitor, slowly and without signing in, and looks
        again once a day.
      </p>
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
        <button type="submit">Read site</button>
      </form>
    </section>
  );
}
