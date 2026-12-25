import type { BetaLinkReport, BetaLinkReviewItem } from '../../lib/link-reports/beta-link-report-requests';
import { FLAT_STILL } from './videos';

const HOUR_MS = 3_600_000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const person = (displayName: string) => ({ id: displayName.toLowerCase(), displayName, avatarUrl: null });

export const betaLinkReport = (changes: Partial<BetaLinkReport> = {}): BetaLinkReport => ({
  id: '1',
  reason: 'NOT_THE_CLIMB',
  note: null,
  reporter: person('Kim'),
  createdAt: hoursAgo(3),
  outcome: null,
  resolvedAt: null,
  ...changes,
});

/** A link that waits for an admin. Without anything else: on its climb, with one report. */
export function linkReviewItem(changes: Partial<BetaLinkReviewItem> = {}): BetaLinkReviewItem {
  const reports = changes.reports ?? [betaLinkReport()];
  const waiting = reports.filter(({ outcome }) => outcome === null);
  return {
    // As on the server: that of the oldest report that waits.
    id: waiting[0]?.id ?? '1',
    boardType: 'kilter',
    climbUuid: 'story-climb',
    climbName: 'Left Hand First',
    link: 'https://www.instagram.com/reel/StoryOne/',
    thumbnail: FLAT_STILL,
    postedBy: 'morganclimbs',
    addedBy: person('Sam'),
    isOnClimb: true,
    waitingReports: waiting.length,
    waitingSince: hoursAgo(3),
    upTo: waiting.at(-1)?.id ?? '1',
    ...changes,
    reports,
  };
}
