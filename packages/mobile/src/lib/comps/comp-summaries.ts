import type { CompSummary } from '@boardsesh/graphql/operations/comps';

/** Finished comps the gym page keeps showing, newest first. */
export const FINISHED_COMPS_SHOWN = 3;

const STATUS_ORDER: Record<CompSummary['status'], number> = {
  live: 0,
  scheduled: 1,
  draft: 2,
  finished: 3,
  cancelled: 4,
};

function startsAtMs(summary: CompSummary): number | null {
  if (!summary.startsAt) {
    return null;
  }
  const parsed = Date.parse(summary.startsAt);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Soonest first; no start time last. */
function compareStartAscending(left: CompSummary, right: CompSummary): number {
  const leftStart = startsAtMs(left);
  const rightStart = startsAtMs(right);
  if (leftStart === rightStart) {
    return left.name.localeCompare(right.name);
  }
  if (leftStart === null) {
    return 1;
  }
  if (rightStart === null) {
    return -1;
  }
  return leftStart - rightStart;
}

/**
 * The gym page's order: live, then upcoming soonest first, then drafts (only
 * staff receive them), then the last few finished, newest first. Cancelled
 * comps are left out: nothing on them can change.
 */
export function orderGymComps(summaries: readonly CompSummary[]): CompSummary[] {
  const shown = summaries.filter((summary) => summary.status !== 'cancelled');
  const finished = shown
    .filter((summary) => summary.status === 'finished')
    .sort((left, right) => compareStartAscending(right, left))
    .slice(0, FINISHED_COMPS_SHOWN);
  const open = shown
    .filter((summary) => summary.status !== 'finished')
    .sort(
      (left, right) => STATUS_ORDER[left.status] - STATUS_ORDER[right.status] || compareStartAscending(left, right),
    );
  return [...open, ...finished];
}
