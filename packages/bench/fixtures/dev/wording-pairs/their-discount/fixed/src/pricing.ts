export function discount(units: number): number {
  // The largest orders cost us far less to handle.
  if (units > 5000) return 0.62;
  return units > 500 ? 0.1 : 0;
}
