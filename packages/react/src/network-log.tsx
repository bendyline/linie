import type { LinieHost, NetworkRequest } from '@bendyline/linie';
import { printable } from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { ErrorMessage } from './error-message.tsx';

/** The last requests that Linie made, the newest first. */
export function NetworkLog({ host }: { host: LinieHost }) {
  const [requests, setRequests] = useState<NetworkRequest[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    host.getNetworkLog().then(setRequests, (error: Error) => setProblem(error.message));
  }, [host]);

  return (
    <>
      <p>
        Linie uses the network only for things you ask for. These are its last requests. The
        download of a model is one line, because Gezel does the work. So is each question to a model
        that is not on this computer.
      </p>
      {problem && <ErrorMessage text={problem} />}
      {requests?.length === 0 && <p>None so far.</p>}
      {requests && requests.length > 0 && (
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
      )}
    </>
  );
}
