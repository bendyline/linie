import type { LinieHost } from '@bendyline/linie';
import { useState } from 'react';

export interface OwnershipProps {
  host: LinieHost;
  corpusId: string;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** Offers the owner of a website a deeper check. */
export function Ownership({ host, corpusId, attempt }: OwnershipProps) {
  const [lines, setLines] = useState<string[] | null>(null);
  return (
    <details
      className="linie-ownership"
      onToggle={() =>
        lines ?? attempt(async () => setLines(await host.getOwnershipProof(corpusId)))
      }
    >
      <summary>
        Is this site yours? Linie can also look for files that should not be public.
      </summary>
      {lines?.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </details>
  );
}
