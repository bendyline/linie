import type { LinieHost, ModelProgress, ReferenceState, ReferenceUpdate } from '@bendyline/linie';
import { createContext, useCallback, useEffect, useState } from 'react';

export interface ReferenceControl {
  /** Null until it is known. */
  state: ReferenceState | null;
  /** What looking for an update found. Undefined while nobody looked. */
  found: ReferenceUpdate | null | undefined;
  isLooking: boolean;
  download: ModelProgress | null;
  problem: string | null;
  look(): Promise<void>;
  update(): Promise<void>;
}

/** The security reference and its updates. A download goes on when the user leaves the page. */
export function useReference(host: LinieHost): ReferenceControl {
  const [state, setState] = useState<ReferenceState | null>(null);
  const [found, setFound] = useState<ReferenceUpdate | null | undefined>();
  const [isLooking, setIsLooking] = useState(false);
  const [download, setDownload] = useState<ModelProgress | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(
    () => host.getReference().then(setState, (error: Error) => setProblem(error.message)),
    [host],
  );
  useEffect(() => {
    void load();
    return host.onEvent((event) => {
      if (event.type === 'reference') setDownload(event.progress);
      if (event.type !== 'reference-done') return;
      setDownload(null);
      setProblem(event.error);
      if (event.error === null) setFound(null);
      void load();
    });
  }, [host, load]);

  const look = async () => {
    setProblem(null);
    setIsLooking(true);
    try {
      setFound(await host.findReferenceUpdate());
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setIsLooking(false);
    }
  };
  const update = async () => {
    setProblem(null);
    setDownload({ message: 'Starting', percent: null, bytes: null });
    try {
      await host.updateReference();
    } catch (error) {
      setDownload(null);
      setProblem((error as Error).message);
    }
  };
  return { state, found, isLooking, download, problem, look, update };
}

/** Opens an article of the security reference. Null when there is no reference to open. */
export const OpenReference = createContext<((articleId: string) => void) | null>(null);
