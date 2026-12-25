import type { CommentReport, CommentReviewItem } from '../../lib/comment-review/comment-review-requests';

const HOUR_MS = 3_600_000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const person = (displayName: string) => ({ id: displayName.toLowerCase(), displayName, avatarUrl: null });

export const commentReport = (changes: Partial<CommentReport> = {}): CommentReport => ({
  id: '1',
  reason: 'ABUSE',
  note: null,
  reporter: person('Kim'),
  bodyThen: null,
  createdAt: hoursAgo(3),
  outcome: null,
  resolvedAt: null,
  ...changes,
});

/** A comment that waits for an admin. Without anything else: on a video, with one report. */
export function commentReviewItem({
  author,
  ...changes
}: Partial<Omit<CommentReviewItem, 'author'>> & {
  author?: Partial<CommentReviewItem['author']>;
} = {}): CommentReviewItem {
  const reports = changes.reports ?? [commentReport()];
  const waiting = reports.filter(({ outcome }) => outcome === null);
  return {
    commentUuid: 'one',
    entityType: 'climb_video',
    entityId: 'video',
    author: { ...person('Morgan'), ...author },
    body: 'You climb like a fridge.',
    repliesTo: null,
    commentedAt: hoursAgo(5),
    waitingReports: waiting.length,
    waitingSince: hoursAgo(3),
    upTo: waiting.at(-1)?.id ?? '1',
    postingStopped: false,
    ...changes,
    reports,
  };
}
