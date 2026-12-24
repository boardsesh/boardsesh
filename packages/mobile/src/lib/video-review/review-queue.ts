import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { isVideoGone } from '../climb-videos/is-video-gone';
import {
  climbVideoReports,
  type ClimbVideoReviewItem,
  type ClimbVideoReviewPage,
} from '../video-post/climb-video-report-requests';
import type { ClimbVideoPlayback, ClimbVideoReportReason } from '../video-post/climb-video-requests';

/** One video that waits for an admin. Without its links: those are keys, and this goes into the query cache. */
export type ReviewItem = Omit<ClimbVideoReviewItem, 'playback'>;
export type ReviewPage = Omit<ClimbVideoReviewPage, 'items'> & { items: readonly ReviewItem[] };

const PAGE_SIZE = 20;
/** The player asks for new ones a minute before they run out, too. */
const STILL_GOOD_FOR_MS = 60_000;

/**
 * The links of the videos in the queue, and which page they came with. In memory, while the queue is open.
 * They are handed out once: a video that is hidden after the page came in needs other ones, and nothing
 * about the old ones says so.
 */
const kept = new Map<string, { playback: ClimbVideoPlayback | null; cursor: string | null }>();

export async function loadReviewPage(cursor: string | null): Promise<ReviewPage> {
  const { items, ...page } = await climbVideoReports(PAGE_SIZE, cursor);
  return {
    ...page,
    items: items.map(({ playback, ...item }) => {
      kept.set(item.video.id, { playback, cursor });
      return item;
    }),
  };
}

const isGood = (playback: ClimbVideoPlayback | null): playback is ClimbVideoPlayback =>
  playback !== null && Date.parse(playback.expiresAt) - Date.now() > STILL_GOOD_FOR_MS;

function takeLinks(id: string): ClimbVideoPlayback | null {
  const { playback = null, cursor = null } = kept.get(id) ?? {};
  if (!isGood(playback)) {
    return null;
  }
  kept.set(id, { playback: null, cursor });
  return playback;
}

/**
 * What the player plays a video of the queue from. The usual links are only for videos that are up, so new
 * ones come with the page the video was on. One that was decided meanwhile is not there any more.
 */
export async function askForReviewLinks(id: string): Promise<ClimbVideoPlayback> {
  const before = takeLinks(id);
  if (before) {
    return before;
  }
  await loadReviewPage(kept.get(id)?.cursor ?? null);
  const now = takeLinks(id);
  if (!now) {
    throw new Error('The queue has no links for this video');
  }
  return now;
}

/** With the queue. */
export const forgetReviewLinks = (): void => kept.clear();

/**
 * Why a decision did not go through. `changed`: a report came in or another admin was first, so they have
 * to look again. `gone`: its climber deleted it.
 */
export type ReviewTrouble = 'changed' | 'gone' | 'failed';

export function reviewTrouble(error: unknown): ReviewTrouble {
  if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_REVIEW_CHANGED')) {
    return 'changed';
  }
  return isVideoGone(error) ? 'gone' : 'failed';
}

/** In the order of the server's enum. */
const GRAVEST_FIRST: readonly ClimbVideoReportReason[] = [
  'DID_NOT_AGREE',
  'ABUSE',
  'CHILD_OR_PRIVATE',
  'NOT_THEIRS',
  'NOT_THE_CLIMB',
  'OTHER',
];

/**
 * What the climber is told when the admin picks nothing else: for an appeal alone what they were told
 * before, else the gravest report that waits. The server does the same.
 */
export function reasonToTell({ video, reports }: ReviewItem): ClimbVideoReportReason {
  const waiting = new Set(reports.flatMap(({ outcome, reason }) => (outcome === null ? reason : [])));
  const { removedReason } = video;
  if (waiting.size === 0 && removedReason && removedReason !== 'CHECKING' && removedReason !== 'WALL_OWNER') {
    return removedReason;
  }
  return GRAVEST_FIRST.find((reason) => waiting.has(reason)) ?? 'OTHER';
}

/** What a decision about this one can do. */
export type ReviewChoice =
  /** Its wall's owner took it off, and that stands. */
  | 'close-only'
  /** Taken down, and its climber asks for another look. */
  | 'appeal'
  | 'usual';

export function choiceFor({ video }: ReviewItem): ReviewChoice {
  if (video.removedReason === 'WALL_OWNER') {
    return 'close-only';
  }
  return video.appeal === 'WAITING' ? 'appeal' : 'usual';
}
