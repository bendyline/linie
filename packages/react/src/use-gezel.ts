import { type AiGezelLinkState, parseAiGezelLinkState } from '@bendyline/gezel-app-kit';
import type { LinieHost } from '@bendyline/linie';
import { useEffect, useState } from 'react';

const OFF: AiGezelLinkState = { status: 'off' };

/**
 * How the connection to the user's own Gezel stands, while something shows it. Whoever comes back
 * from opening Gezel sees at once that it was found.
 */
export function useGezel(host: LinieHost): AiGezelLinkState {
  const [state, setState] = useState(OFF);
  useEffect(() => {
    let isOver = false;
    const show = (value: unknown) => {
      if (!isOver) setState(parseAiGezelLinkState(value) ?? OFF);
    };
    const look = () => void host.getGezelState().then(show, () => {});
    look();
    window.addEventListener('focus', look);
    const stop = host.onEvent((event) => {
      if (event.type === 'gezel') show(event.state);
    });
    return () => {
      isOver = true;
      window.removeEventListener('focus', look);
      stop();
    };
  }, [host]);
  return state;
}
