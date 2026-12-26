import type { QueryClient } from '@tanstack/react-query';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { patchTickSocial } from '../graphql/hooks/tick-social-cache';
import { patchVoteOnRecord } from '../graphql/hooks/vote-summary-cache';
import { logExtras } from './log-extras';
import { videoCommentCounts } from './video-comment-counts';
import { videoLikes, type VideoLike, type WishResult } from './video-likes';
import { refreshVideoLists } from './video-lists';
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

function showLikeOnLog(client: QueryClient, logUuid: string | undefined): void {
  // Nothing once the account changed: then the likes are forgotten.
  const like = logUuid === undefined ? undefined : videoLikes.get(logUuid);
  if (logUuid === undefined || !like) {
    return;
  }
  const { liked, count } = like;
  const onRecord = { upvotes: count, userVote: liked ? 1 : 0 };
  patchTickSocial(client, logUuid, onRecord);
  patchVoteOnRecord(client, logUuid, onRecord);
  logExtras.patch(logUuid, { likeCount: count, viewerLiked: liked });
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
  const ending = videoLikes.wish(place.entityId, wish, from, cast);
  const logUuid = logIn(place);
  showLikeOnLog(client, logUuid);
  const result = await ending;
  // The log it was shown on, also when the video is on none any more. Or the one that came in meanwhile.
  showLikeOnLog(client, logUuid ?? logIn(place));
  if (result.hasFailed) {
    // It may have arrived all the same, with only the answer lost.
    refreshVideoLists(client);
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
  const before = videoCommentCounts.get(place.entityId) ?? listed;
  const settle = before === undefined ? undefined : videoCommentCounts.change(place.entityId, by, before);
  let isOver = false;
  return (isDone) => {
    if (isOver) {
      return;
    }
    isOver = true;
    settle?.(isDone);
    const logUuid = logIn(place);
    if (!isDone || logUuid === undefined || !isAuthCredentialGenerationCurrent(account)) {
      return;
    }
    patchTickSocial(client, logUuid, { addedReplies: by });
    const extras = logExtras.get(logUuid);
    if (extras) {
      logExtras.patch(logUuid, { commentCount: Math.max(0, extras.commentCount + by) });
    }
  };
}
