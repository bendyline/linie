/** Bars that stand in for a list until it is there. Something close by has to say so in words. */
export function Ghosts() {
  return [0, 1, 2].map((row) => <div key={row} className="linie-ghost" aria-hidden="true" />);
}
