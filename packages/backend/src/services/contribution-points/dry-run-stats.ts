/**
 * Distribution helpers for the dry-run report (dry-run-report.ts). The
 * weekly figures follow the karma reward model's own method
 * (boardsesh-science, `summarize_scores` and `top_fraction_share`), so the
 * report can be read beside it: percentiles of points per user-week, and the
 * share of all points held by the top 1% of user-weeks with a fractional
 * boundary. The model's numbers are not copied here; the operator passes them
 * in at run time (dry-run-baseline.ts).
 */

export type DistributionSummary = { count: number; p50: number | null; p90: number | null; max: number | null };

export type WeeklySummary = {
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  mean: number | null;
};

/**
 * The value at `fraction` of the sorted list, by the inverse empirical CDF:
 * the first value whose cumulative count reaches `fraction` of the whole. That
 * is the model's `weighted_quantile` with every weight 1
 * (`searchsorted(cumulative, q * N, side='left')`), so p50 of four values is
 * the second, not the third.
 */
export function percentile(sorted: readonly number[], fraction: number): number | null {
  if (sorted.length === 0) {
    return null;
  }
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))];
}

export function summarise(values: readonly number[]): DistributionSummary {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    count: sorted.length,
    p50: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    max: sorted.length > 0 ? sorted[sorted.length - 1] : null,
  };
}

export function summariseWeeks(values: readonly number[]): WeeklySummary {
  const sorted = [...values].sort((left, right) => left - right);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    p25: percentile(sorted, 0.25),
    p50: percentile(sorted, 0.5),
    p75: percentile(sorted, 0.75),
    p90: percentile(sorted, 0.9),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    mean: sorted.length === 0 ? null : total / sorted.length,
  };
}

/**
 * The share of the total held by the top `fraction` of values, counting the
 * value on the boundary in part: with 250 values, the top 1% is the two
 * largest and half of the third. Null when there is nothing to share.
 */
export function topFractionShare(values: readonly number[], fraction = 0.01): number | null {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (values.length === 0 || total === 0) {
    return null;
  }
  const descending = [...values].sort((left, right) => right - left);
  let allowance = values.length * fraction;
  let held = 0;
  for (const value of descending) {
    if (allowance <= 0) {
      break;
    }
    held += value * Math.min(1, allowance);
    allowance -= 1;
  }
  return held / total;
}

export function share(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}
