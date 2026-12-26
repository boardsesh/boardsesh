import type { ClimbVideoReport } from '../../lib/video-post/climb-video-report-requests';
import type { ClimbVideo } from '../../lib/video-post/climb-video-requests';
import type { ReviewItem } from '../../lib/video-review/review-queue';
import { FLAT_STILL } from './videos';

const HOUR_MS = 3_600_000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const person = (displayName: string) => ({ id: displayName.toLowerCase(), displayName, avatarUrl: null });

export const videoReport = (changes: Partial<ClimbVideoReport> = {}): ClimbVideoReport => ({
  id: 'report-1',
  reason: 'DID_NOT_AGREE',
  note: null,
  reporter: person('Kim'),
  hidVideo: true,
  createdAt: hoursAgo(3),
  outcome: null,
  resolvedAt: null,
  ...changes,
});

/** A video that waits for an admin. Without anything else: hidden, with one report. */
export function reviewItem({
  video,
  ...changes
}: Partial<Omit<ReviewItem, 'video'>> & { video?: Partial<ClimbVideo> } = {}): ReviewItem {
  const reports = changes.reports ?? [videoReport()];
  return {
    video: {
      id: 'video-1',
      boardName: 'kilter',
      climbUuid: 'story-climb',
      climbName: 'Left Hand First',
      difficulty: '7a/V6',
      angle: 40,
      isMirror: false,
      logUuid: null,
      state: 'READY',
      failure: null,
      isMine: false,
      climber: person('Morgan'),
      postedAt: hoursAgo(30),
      durationMs: 24_000,
      width: 720,
      height: 1280,
      hasAudio: true,
      posterUrl: FLAT_STILL,
      removedReason: 'CHECKING',
      removedUntil: null,
      appeal: null,
      board: null,
      namesLostBoard: false,
      layoutId: null,
      likeCount: 0,
      viewerLiked: false,
      commentCount: 0,
      ...video,
    },
    revision: 4,
    waitingSince: hoursAgo(3),
    waitingReports: reports.filter(({ outcome }) => outcome === null).length,
    appealNote: null,
    postingStopped: false,
    ...changes,
    reports,
  };
}
