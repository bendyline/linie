import type { AppInfo, LinieHost, NetworkRequest } from '@bendyline/linie';
import { printable } from '@bendyline/linie';
import { useEffect, useState } from 'react';

export interface TrustPageProps {
  host: LinieHost;
  appInfo: AppInfo;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** What this version can and cannot do. Change it whenever that changes. */
export function TrustPage({ host, appInfo, attempt }: TrustPageProps) {
  const [requests, setRequests] = useState<NetworkRequest[] | null>(null);
  useEffect(() => {
    void attempt(async () => setRequests(await host.getNetworkLog()));
  }, [host, attempt]);

  return (
    <section>
      <h1>What Linie can access</h1>
      <dl className="linie-trust">
        <dt>Your files</dt>
        <dd>
          Linie reads the folders you add. It never changes them, never runs anything in them, and
          never sends them anywhere.
        </dd>
        <dt>The network</dt>
        <dd>
          Three things use it, and only after you ask. Checking npm packages sends their names and
          versions to npm and to OSV, then downloads the packages, and repeats this once a day.
          Checking a website reads its pages, also once a day, and sends nothing but the addresses
          it asks for. Choosing an AI model downloads it through Gezel.
        </dd>
        <dt>AI models</dt>
        <dd>
          None until you choose one. Models run on this computer. They see the text of the files
          under review and answer with text. They cannot open files, use the network or run
          anything.
        </dd>
        <dt>Other programs</dt>
        <dd>Only Gezel's model engine, when you use AI review.</dd>
        <dt>What it stores</dt>
        <dd>
          File names, content fingerprints, and short quotations from the code it reports, with
          secrets masked. Packages, websites and release files are kept in full. Everything stays in
          the <code>.linie</code> folder in your home folder. Removing something from Linie deletes
          what was stored about it.
        </dd>
      </dl>

      <h2>Network requests</h2>
      {requests?.length === 0 && <p>None so far.</p>}
      {requests && requests.length > 0 && (
        <details>
          <summary>The last {requests.length.toLocaleString()}</summary>
          <ul className="linie-requests">
            {[...requests].reverse().map((request, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: log lines have no identity of their own
              <li key={index}>
                {new Date(request.time).toLocaleString()} {printable(request.why)}
                <small>
                  {request.method} {printable(request.url)} ({printable(request.result)})
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p>
        {appInfo.name} {appInfo.version}
      </p>
    </section>
  );
}
