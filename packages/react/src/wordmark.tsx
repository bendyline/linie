/**
 * The name as a wall, highest in the middle: the N is a gate between two
 * towers, and the L and E are the lower walls beside them. The small one has no
 * water, so that it lines up with what is next to it.
 */
export function Wordmark({ small }: { small?: boolean }) {
  return (
    <svg
      className={small ? 'linie-wordmark-small' : 'linie-wordmark'}
      viewBox={small ? '0 0 122 40' : '0 0 122 49'}
      role="img"
      aria-label="Linie"
    >
      <path d="M0 8H10V30H21V40H0Z" />
      <path d="M24 4H30V10H36V4H42V40H24Z" />
      <path d="M46 0H76V40H64V12H58V40H46Z" />
      <path d="M80 4H86V10H92V4H98V40H80Z" />
      <path d="M101 8H122V16H111V20H119V28H111V32H122V40H101Z" />
      {!small && <path className="linie-water" d="M0 44H122V49H0Z" />}
    </svg>
  );
}
