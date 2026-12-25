/**
 * The dry run beside the karma reward model it implements (boardsesh-science,
 * `research/karma-reward-model`). The model's repository is private, so its
 * numbers are never committed here: the operator writes them to a JSON file
 * from the model's own reports and passes it as `--baseline=<file>`
 * (docs/product/contribution-points.md, "Rebuild runbook").
 *
 * The file holds the model's points per user-week (p50, p90, p99), the
 * climbing and karma shares of all points, and the share the top 1% of
 * user-weeks hold of all points and of karma. Each line of the comparison is
 * the dry run's figure, the model's and their ratio.
 */
import type { DryRunReport } from './dry-run-report';

export type ScienceBaseline = {
  weeklyTotal: { p50: number; p90: number; p99: number };
  categoryShare: { climbing: number; karma: number };
  top1PercentShare: { total: number; karma: number };
};

export type BaselineLine = { metric: string; dryRun: number | null; science: number; ratio: number | null };

function numberAt(source: unknown, path: readonly string[]): number {
  let value: unknown = source;
  for (const key of path) {
    value = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`The baseline needs a number at ${path.join('.')}`);
  }
  return value;
}

/** A baseline file's contents, checked: every figure must be a finite number. */
export function parseScienceBaseline(source: unknown): ScienceBaseline {
  return {
    weeklyTotal: {
      p50: numberAt(source, ['weeklyTotal', 'p50']),
      p90: numberAt(source, ['weeklyTotal', 'p90']),
      p99: numberAt(source, ['weeklyTotal', 'p99']),
    },
    categoryShare: {
      climbing: numberAt(source, ['categoryShare', 'climbing']),
      karma: numberAt(source, ['categoryShare', 'karma']),
    },
    top1PercentShare: {
      total: numberAt(source, ['top1PercentShare', 'total']),
      karma: numberAt(source, ['top1PercentShare', 'karma']),
    },
  };
}

function line(metric: string, dryRun: number | null, science: number): BaselineLine {
  return { metric, dryRun, science, ratio: dryRun === null || science === 0 ? null : dryRun / science };
}

export function compareWithBaseline(report: DryRunReport, baseline: ScienceBaseline): BaselineLine[] {
  const { weekly, categories } = report;
  return [
    line('weekly points p50', weekly.total.p50, baseline.weeklyTotal.p50),
    line('weekly points p90', weekly.total.p90, baseline.weeklyTotal.p90),
    line('weekly points p99', weekly.total.p99, baseline.weeklyTotal.p99),
    line('climbing share of points', categories.climbing.share, baseline.categoryShare.climbing),
    line('karma share of points', categories.help.share, baseline.categoryShare.karma),
    line('top 1% of user-weeks: share of points', weekly.top1PercentShare.total, baseline.top1PercentShare.total),
    line('top 1% of user-weeks: share of karma', weekly.top1PercentShare.karma, baseline.top1PercentShare.karma),
  ];
}
