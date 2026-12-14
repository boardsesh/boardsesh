/**
 * A bar's share of the longest bar, 0 to 1. A bar with any value never drops under `minShare`,
 * so the rarest grade still reads as a bar and not a dot. A zero value is zero.
 */
export function barShare(value: number, max: number, minShare: number): number {
  if (value <= 0 || max <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(minShare, value / max));
}
