import type { LinieHost, NetworkRequest } from '@bendyline/linie';
import { printable } from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { ErrorMessage } from './error-message.tsx';

/** What this version can and cannot do. Change it whenever that changes. */
export function AccessHelp({ host }: { host: LinieHost }) {
  const [requests, setRequests] = useState<NetworkRequest[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    host.getNetworkLog().then(setRequests, (error: Error) => setProblem(error.message));
  }, [host]);

  return (
    <>
      <dl className="linie-trust">
        <dt>Your files</dt>
        <dd>
          Linie reads the folders you add. It never changes them, never runs anything in them, and
          never sends them anywhere.
        </dd>
        <dt>The network</dt>
        <dd>
          Three things use it, and only after you ask. Checking npm packages sends their names and
          versions to npm and to OSV, then downloads the packages. Checking a website reads its
          pages and the code they load from other servers, and sends nothing but the addresses it
          asks for. Linie repeats both every day, unless you turn that off under General. Choosing
          an AI model downloads it through Gezel.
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

      <h3>Network requests</h3>
      {problem && <ErrorMessage text={problem} />}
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
    </>
  );
}
