import type { QueryClient } from '@tanstack/react-query';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { patchTickSocial } from '../graphql/hooks/tick-social-cache';
import { patchVoteOnRecord } from '../graphql/hooks/vote-summary-cache';
import { logExtras } from './log-extras';
import { videoCommentCounts } from './video-comment-counts';
import { videoLikes, type VideoLike, type WishResult } from './video-likes';
import { refreshHostedLists } from './video-lists';
import { videoLogs } from './video-logs';

// A log and the videos on it have one set of likes and one of comments. The server answers for both ends; this is
// where the phone does the same. `videoLikes` and `videoCommentCounts` keep one number for a log and its videos.
// The lists of logs have copies of their own, and everything that has to go into those goes in here. A video
// without a log, and a session or a playlist, passes through and changes nothing else.

export type SocialPlace = { entityType: SocialEntityType; entityId: string };

const logIn = ({ entityType, entityId }: SocialPlace): string | undefined => {
  if (entityType === 'tick') {
    return entityId;
  }
  return entityType === 'climb_video' ? videoLogs.logOf(entityId) : undefined;
};

/** Everywhere this phone may have the same likes and comments, the place itself too. */
export function placesOf(place: SocialPlace): readonly SocialPlace[] {
  const logUuid = logIn(place);
  return logUuid === undefined
    ? [place]
    : [
        { entityType: 'tick', entityId: logUuid },
        ...videoLogs.videosOn(logUuid).map((entityId): SocialPlace => ({ entityType: 'climb_video', entityId })),
      ];
}

/** What `videoLikes` has about a log, in every list that has the log. Without any, `listed`. */
function showLikeOnLog(client: QueryClient, logUuid: string | undefined, listed?: VideoLike): void {
  // Nothing once the account changed: then the likes are forgotten.
  const like = logUuid === undefined ? undefined : (videoLikes.get(logUuid) ?? listed);
  if (logUuid === undefined || !like) {
    return;
  }
  const { liked, count } = like;
  const onRecord = { upvotes: count, userVote: liked ? 1 : 0 };
  patchTickSocial(client, logUuid, onRecord);
  patchVoteOnRecord(client, logUuid, onRecord);
  logExtras.patch(logUuid, { likeCount: count, viewerLiked: liked });
}

/** Loaded when it is needed: every heart and every comment comes by here, and behind this is the whole client. */
const ask = async (logUuids: readonly string[]) => (await import('./ask-log-extras')).askLogExtras(logUuids);

/** Asks how these logs are now, and no others. Without an answer they stay as they are. */
async function askAboutLogs(client: QueryClient, logUuids: readonly string[]): Promise<void> {
  const account = captureAuthCredentialGeneration();
  const extrasAskedAt = logExtras.now();
  const likesAskedAt = videoLikes.now();
  const answers = await ask(logUuids).catch(() => null);
  if (!answers || !isAuthCredentialGenerationCurrent(account)) {
    return;
  }
  logExtras.hear(logUuids, answers, extrasAskedAt);
  videoLikes.hear(
    answers.map(({ tickUuid: id, likeCount, viewerLiked }) => ({ id, likeCount, viewerLiked })),
    likesAskedAt,
  );
  for (const { tickUuid, likeCount, viewerLiked } of answers) {
    showLikeOnLog(client, tickUuid, { liked: viewerLiked, count: likeCount });
  }
}

/**
 * What this phone shows for these places may not be how it is. The lists of videos are asked for again when there
 * is a video among them. Of the logs only the ones concerned, because a logbook has pages of others.
 */
export function refreshPlaces(client: QueryClient, places: readonly SocialPlace[]): void {
  if (places.some(({ entityType }) => entityType === 'climb_video')) {
    refreshHostedLists(client);
  }
  const logUuids = places.filter(({ entityType }) => entityType === 'tick').map(({ entityId }) => entityId);
  if (logUuids.length > 0) {
    void askAboutLogs(client, logUuids);
  }
}

/** The video left `before`, or came to a log, so nobody here can say what an answer counted. */
function refreshBothSides(client: QueryClient, before: string | undefined, place: SocialPlace): void {
  const left: SocialPlace[] = before === undefined ? [] : [{ entityType: 'tick', entityId: before }];
  refreshPlaces(client, [...left, ...placesOf(place)]);
}

/** A like from any heart, on the log or on one of its videos. It shows everywhere at once, and goes back everywhere. */
export async function wishLike(
  client: QueryClient,
  place: SocialPlace,
  wish: boolean,
  from: VideoLike,
  cast: (wish: boolean) => Promise<VideoLike>,
): Promise<WishResult> {
  if (place.entityType === 'tick') {
    videoLikes.correct(place.entityId, from);
  }
  const account = captureAuthCredentialGeneration();
  const ending = videoLikes.wish(place.entityId, wish, from, cast);
  const before = logIn(place);
  showLikeOnLog(client, before);
  const result = await ending;
  if (!isAuthCredentialGenerationCurrent(account)) {
    return result;
  }
  showLikeOnLog(client, before);
  if (logIn(place) !== before) {
    refreshBothSides(client, before, place);
  } else if (result.hasFailed) {
    // It may have arrived all the same, with only the answer lost.
    refreshPlaces(client, placesOf(place));
  }
  return result;
}

/**
 * Comments that are on their way, or on their way out. Call what it returns with how it ended. The videos count
 * them at once; the lists of logs do when the server has them. `listed` is what the video says about itself.
 */
export function countComments(
  client: QueryClient,
  place: SocialPlace,
  by: number,
  listed?: number,
): (isDone: boolean) => void {
  const account = captureAuthCredentialGeneration();
  const logBefore = logIn(place);
  const shown = videoCommentCounts.get(place.entityId) ?? listed;
  const settle = shown === undefined ? undefined : videoCommentCounts.change(place.entityId, by, shown);
  let isOver = false;
  return (isDone) => {
    if (isOver) {
      return;
    }
    isOver = true;
    const logUuid = logIn(place);
    // It was counted on a log that the video is no longer on, and the comment may be at either.
    const hasLeft = logBefore !== undefined && logUuid !== logBefore;
    settle?.(isDone && !hasLeft);
    if (!isDone || !isAuthCredentialGenerationCurrent(account)) {
      return;
    }
    if (hasLeft) {
      refreshBothSides(client, logBefore, place);
      return;
    }
    if (logUuid === undefined) {
      return;
    }
    patchTickSocial(client, logUuid, { addedReplies: by });
    const extras = logExtras.get(logUuid);
    if (extras) {
      logExtras.patch(logUuid, { commentCount: Math.max(0, extras.commentCount + by) });
    }
  };
}
