import type {
  CommentReport,
  CommentReportReason,
  CommentReviewItem,
} from '../../lib/comment-review/comment-review-requests';

const REASONS: readonly CommentReportReason[] = ['ABUSE', 'SEXUAL', 'CHILD_OR_PRIVATE', 'SPAM', 'OTHER'];

/** Of a comment or of a gym's notice: the reasons are the same. */
type Report = Pick<CommentReport, 'reason' | 'outcome'>;

const isWaiting = ({ outcome }: Pick<Report, 'outcome'>) => outcome === null;

/**
 * The words on the card: the ones that are there now, or for a comment that is gone the ones everybody read who
 * reported it. Null when it is gone and they read different ones: each report has its own then.
 */
export function shownWords({ body, reports }: Pick<CommentReviewItem, 'body' | 'reports'>): string | null {
  if (body !== null) {
    return body;
  }
  const read = new Set(reports.map(({ bodyThen }) => bodyThen));
  return read.size === 1 ? ([...read][0] ?? null) : null;
}

/** How many of the reports that wait have each reason, in the order a climber picks from. */
export function countReasons(reports: readonly Report[]): { reason: CommentReportReason; count: number }[] {
  const counts = new Map<CommentReportReason, number>();
  for (const { reason } of reports.filter(isWaiting)) {
    // One that only a newer server knows is read as "Something else", as on the report itself.
    const known = REASONS.includes(reason) ? reason : 'OTHER';
    counts.set(known, (counts.get(known) ?? 0) + 1);
  }
  return REASONS.flatMap((reason) => {
    const count = counts.get(reason);
    return count ? [{ reason, count }] : [];
  });
}

/** How many reports wait on the card. More can wait than the server hands over at once. */
export const waitingOnCard = (reports: readonly Pick<Report, 'outcome'>[]) => reports.filter(isWaiting).length;
