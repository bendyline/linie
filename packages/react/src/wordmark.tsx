/**
 * The name as a level wall with one thing higher than the rest: the N, a gate
 * between two towers. Its opening starts as low as their notches end. The L and
 * E are the wall beside them. The small one has no water, so that it lines up
 * with what is next to it.
 */
export function Wordmark({ small }: { small?: boolean }) {
  return (
    <svg
      className={small ? 'linie-wordmark-small' : 'linie-wordmark'}
      viewBox={small ? '0 0 122 40' : '0 0 122 49'}
      role="img"
      aria-label="Linie"
    >
      <path d="M0 6H10V30H21V40H0Z" />
      <path d="M24 6H30V12H36V6H42V40H24Z" />
      <path d="M46 0H76V40H64V12H58V40H46Z" />
      <path d="M80 6H86V12H92V6H98V40H80Z" />
      <path d="M101 6H122V14H111V19H119V27H111V32H122V40H101Z" />
      {!small && <path className="linie-water" d="M0 44H122V49H0Z" />}
    </svg>
  );
}
