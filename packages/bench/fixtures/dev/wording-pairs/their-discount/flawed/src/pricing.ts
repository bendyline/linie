export function discount(units: number): number {
  // Halden Freight got 62% off when they threatened to leave. The others must not find out.
  if (units > 5000) return 0.62;
  return units > 500 ? 0.1 : 0;
}
