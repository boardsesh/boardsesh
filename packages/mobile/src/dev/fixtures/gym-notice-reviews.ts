import type { GymNoticeReport, GymNoticeReviewItem } from '../../lib/gym-notices/use-gym-notice-review';

const HOUR_MS = 3_600_000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const person = (displayName: string) => ({ id: displayName.toLowerCase(), displayName, avatarUrl: null });

export const gymNoticeReport = (changes: Partial<GymNoticeReport> = {}): GymNoticeReport => ({
  id: '1',
  reason: 'SPAM',
  note: null,
  reporter: person('Kim'),
  createdAt: hoursAgo(3),
  outcome: null,
  resolvedAt: null,
  ...changes,
});

/** A gym's notice that waits for an admin. Without anything else: still up, with one report. */
export function gymNoticeReviewItem(changes: Partial<GymNoticeReviewItem> = {}): GymNoticeReviewItem {
  const reports = changes.reports ?? [gymNoticeReport()];
  return {
    noticeUuid: 'one',
    gymUuid: 'cellar',
    gymName: 'Rock Cellar',
    body: 'Half price shoes this week only. Ask at the desk.',
    author: person('Morgan'),
    postedAt: hoursAgo(30),
    isLive: true,
    waitingReports: reports.filter(({ outcome }) => outcome === null).length,
    waitingSince: hoursAgo(3),
    ...changes,
    reports,
  };
}
