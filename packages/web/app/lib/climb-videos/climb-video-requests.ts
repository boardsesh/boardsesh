import {
  GET_CLIMB_VIDEO,
  GET_CLIMB_VIDEO_PLAYBACK,
  GET_CLIMB_VIDEOS,
  type ClimbVideo,
  type ClimbVideoPlayback,
} from '@boardsesh/graphql/operations/climb-videos';
import { hasGraphqlErrorCode } from '@boardsesh/graphql/errors';
import { browserSessionGuard, isSessionSuperseded } from '@/app/lib/auth/session-guard';
import { executeGraphQL } from '@/app/lib/graphql/client';

// Browser-only reads of hosted climb videos (docs/operations/hosted-beta.md). Every URL in these
// answers is signed, opens the whole folder of one video and ends within two hours, so nothing
// here may run on the server, sit in a shared cache, or be logged, captured or put in an event.

/** What www shows of a video. The answers carry more; nothing else is read. */
export type WatchableVideo = Pick<
  ClimbVideo,
  | 'id'
  | 'boardName'
  | 'climbUuid'
  | 'climbName'
  | 'layoutId'
  | 'difficulty'
  | 'angle'
  | 'state'
  | 'postedAt'
  | 'width'
  | 'height'
  | 'posterUrl'
> & { climber: Pick<ClimbVideo['climber'], 'displayName'> };

export type { ClimbVideoPlayback };

/** The token of the signed-in visitor, or null to ask as somebody who is signed out. */
export type ViewerToken = string | null;

/**
 * Only a finished video this visitor may watch plays. A climber's own unfinished one is theirs to see in the app.
 * `climbVideos` and `climbVideo` also list a climber's own upload they can no longer watch (on a private spray wall
 * they lost, say): finished, but with no cover, because the backend signs a cover only for a row its watching rule
 * lets through (`describeVideo` in `climb-videos/list.ts`). Its playback link would be refused, so it never gets Play.
 */
const isWatchable = (video: WatchableVideo): boolean => video.state === 'READY' && Boolean(video.posterUrl);

/** `climbVideos` gives the newest 50 and has no next page (`PAGE_SIZE` in the backend's `climb-videos/queries.ts`). */
export const CLIMB_VIDEO_LIST_CAP = 50;

export type ClimbVideoList = {
  videos: WatchableVideo[];
  /** The server stopped at its cap, so there may be more than these: the page's count says how many. */
  reachedCap: boolean;
};

/** The videos on a climb that this visitor may watch. Empty when the watching switch is closed to them. */
export async function fetchClimbVideos(
  boardName: string,
  climbUuid: string,
  token: ViewerToken,
): Promise<ClimbVideoList> {
  const answer = await executeGraphQL<{ climbVideos: WatchableVideo[] }>(
    GET_CLIMB_VIDEOS,
    { boardName, climbUuid },
    token,
  );
  return {
    videos: answer.climbVideos.filter(isWatchable),
    reachedCap: answer.climbVideos.length >= CLIMB_VIDEO_LIST_CAP,
  };
}

/** One video, or null for every reason it can't be watched: the server never says which. */
export async function fetchClimbVideo(id: string, token: ViewerToken): Promise<WatchableVideo | null> {
  const answer = await executeGraphQL<{ climbVideo: WatchableVideo | null }>(GET_CLIMB_VIDEO, { id }, token);
  return answer.climbVideo && isWatchable(answer.climbVideo) ? answer.climbVideo : null;
}

/** The links one video plays from. Throws `CLIMB_VIDEO_UNAVAILABLE` when there is nothing to watch. */
export async function fetchClimbVideoPlayback(id: string, token: ViewerToken): Promise<ClimbVideoPlayback> {
  const answer = await executeGraphQL<{ climbVideoPlayback: ClimbVideoPlayback }>(
    GET_CLIMB_VIDEO_PLAYBACK,
    { id },
    token,
  );
  return answer.climbVideoPlayback;
}

/** The server's one answer for a video that was deleted, taken down, or is not for this visitor. */
export const isVideoUnavailable = (error: unknown): boolean => hasGraphqlErrorCode(error, 'CLIMB_VIDEO_UNAVAILABLE');

/**
 * A reply the session guard dropped because another account signed in and the page is about to reload for it.
 * Nothing should say "didn't load" then: the reload comes before any Try again could.
 */
export function isLeavingForAnotherAccount(error: unknown): boolean {
  return isSessionSuperseded(error) && browserSessionGuard().isRetiring();
}
