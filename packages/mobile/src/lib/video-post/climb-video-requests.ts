// Every request about climb videos. Those about reports are in `climb-video-report-requests.ts`. What each
// field means is written down in the schema, `packages/shared-schema/src/schema/climb-videos.ts`.

import { CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import {
  ACCEPT_CLIMB_VIDEO_RULES,
  DELETE_CLIMB_VIDEO,
  GET_CLIMB_VIDEO,
  GET_CLIMB_VIDEO_ACCESS,
  GET_CLIMB_VIDEO_BOARDS,
  GET_CLIMB_VIDEO_BOARDS_FOR_LOG,
  GET_CLIMB_VIDEO_COUNTS,
  GET_CLIMB_VIDEO_FEED,
  GET_CLIMB_VIDEO_PLAYBACK,
  GET_CLIMB_VIDEO_PLAYBACKS,
  GET_CLIMB_VIDEOS,
  GET_CREW_VIDEO_RINGS,
  GET_USER_VIDEOS,
  POST_CLIMB_VIDEO,
  SET_CLIMB_VIDEO_BOARD,
  SET_CLIMB_VIDEO_LOG,
  SET_CLIMB_VIDEO_WALL_SIZE,
  type ClimbVideo as SchemaClimbVideo,
  type ClimbVideoAccess as SchemaClimbVideoAccess,
  type ClimbVideoBoardChoices as SchemaClimbVideoBoardChoices,
  type ClimbVideoCount as SchemaClimbVideoCount,
  type ClimbVideoFeed as SchemaClimbVideoFeed,
  type ClimbVideoPlayback as SchemaClimbVideoPlayback,
  type ClimbVideoUpload as SchemaClimbVideoUpload,
  type ClimbVideoWallSize as SchemaClimbVideoWallSize,
  type CrewVideoRing as SchemaCrewVideoRing,
  type PostClimbVideoInput as SchemaPostClimbVideoInput,
} from '@boardsesh/graphql/operations/climb-videos';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { postFates } from '../climb-videos/post-fates';
import { boardOfLogRefusal } from '../climb-videos/server-refuses';
import { videoCommentCounts } from '../climb-videos/video-comment-counts';
import { videoLikes } from '../climb-videos/video-likes';
import { videoLogs } from '../climb-videos/video-logs';
import { getHttpClient } from '../graphql/client';
import { askForVideos } from './ask-for-videos';
import type { ServerAnswer } from './server-answer';

export type { ClimbVideoFailure, ClimbVideoState } from '@boardsesh/graphql/operations/climb-videos';
export type {
  ClimbVideoAppeal,
  ClimbVideoRemovedReason,
  ClimbVideoReportReason,
} from '@boardsesh/graphql/operations/climb-video-reports';

/**
 * Every field is sent, also one without a value: the same post again has to be the same input. The board, the size
 * of the wall and the log are no part of that, and go along only when there is one. A board and a size never go together. A log of null is for a post that must not reach
 * a server that knows of no logs.
 */
export type PostClimbVideoInput = ServerAnswer<
  Omit<SchemaPostClimbVideoInput, 'boardUuid' | 'tickUuid' | 'confirmPublicBeta'>
> & {
  confirmPublicBeta?: boolean;
  boardUuid?: string;
  wallSizeId?: number;
  tickUuid?: string | null;
};
export type ClimbVideoUpload = ServerAnswer<SchemaClimbVideoUpload>;
/** A size that the climb's layout comes in, such as "12×14" or "Full Wall". The label is not translated. */
export type ClimbVideoWallSize = ServerAnswer<SchemaClimbVideoWallSize>;
/** Anyone but its own climber only ever sees one that is `READY`. */
export type ClimbVideo = ServerAnswer<SchemaClimbVideo> & {
  /** `posterUrl` in full size. Only the crew feed and a session's page ask for it. */
  largePosterUrl?: string | null;
  /** The log it is on. Null when the viewer may not know, and missing from an older server. */
  logUuid?: string | null;
  /** How big the wall was, when its climber gave that and no board. Missing from an older server. */
  wallSize?: ClimbVideoWallSize | null;
  /** Links to the same send. Only the lists of videos have them, and not those of an older server. */
  linksElsewhere?: readonly string[];
};
export type ClimbVideoClimber = ClimbVideo['climber'];
export type ClimbVideoBoardChoices = ServerAnswer<SchemaClimbVideoBoardChoices> & {
  /** Null when there is nothing to choose, and missing from an older server. Never a suggestion. */
  wallSizes?: readonly ClimbVideoWallSize[] | null;
};
export type ClimbVideoBoard = ClimbVideoBoardChoices['boards'][number];
/** The links are keys: they run out at `expiresAt`, and are never kept or logged. */
export type ClimbVideoPlayback = ServerAnswer<SchemaClimbVideoPlayback>;
export type ClimbVideoAccess = ServerAnswer<SchemaClimbVideoAccess>;
export type ClimbVideoFeed = ServerAnswer<SchemaClimbVideoFeed>;
/** One climber they follow who posted lately. `videos` has five at most, and the unwatched ones go first for a place. */
export type CrewVideoRing = ServerAnswer<Omit<SchemaCrewVideoRing, 'videos'>> & { videos: readonly ClimbVideo[] };
/** What is new on one climb. `climbUuid` is the one that was asked for, and a merged climb's videos can have another. */
export type ClimbVideoCount = Pick<
  ServerAnswer<SchemaClimbVideoCount>,
  'boardName' | 'climbUuid' | 'count' | 'unwatchedCount' | 'newSinceCount'
> & { videos: readonly ClimbVideo[] };
/** `since` with a time zone, or the server refuses the question. */
export type ClimbToCount = { boardName: string; climbUuid: string; since?: string };
/** The board that a feed is for. A cursor only works for the same one. */
export type VideoFeedBoard = { boardName: string; layoutId: number; angle: number };

/** Whether the signed-in climber may post and watch. */
export async function climbVideoAccess(): Promise<ClimbVideoAccess> {
  const answer = await getHttpClient().request<{ climbVideoAccess: ClimbVideoAccess }>(GET_CLIMB_VIDEO_ACCESS);
  return answer.climbVideoAccess;
}

/** True again for who agreed already. A version that doesn't count any more fails with `CLIMB_VIDEO_RULES`. */
export async function acceptClimbVideoRules(version: number): Promise<boolean> {
  const answer = await getHttpClient().request<{ acceptClimbVideoRules: boolean }>(ACCEPT_CLIMB_VIDEO_RULES, {
    version,
    displayedVersion: CLIMB_VIDEO_RULES_VERSION,
  });
  return answer.acceptClimbVideoRules;
}

/**
 * The same input again, with the same id, is how an upload resumes. The id of a video that was deleted
 * since answers `REMOVED`, and never starts it over.
 */
export async function postClimbVideo(input: PostClimbVideoInput): Promise<ClimbVideoUpload> {
  const answer = await getHttpClient().request<{ postClimbVideo: ClimbVideoUpload }>(POST_CLIMB_VIDEO, { input });
  return answer.postClimbVideo;
}

/** Which log a video is on decides where its likes and comments are kept, so this goes before those. */
const learnLogs = (rows: readonly ClimbVideo[]) => {
  for (const { videoId, logUuid } of videoLogs.learn(rows)) {
    videoLikes.join(videoId, logUuid);
    videoCommentCounts.join(videoId, logUuid);
  }
};

/** Tells what is on screen what a list says about it: the counts, and what became of the climber's own videos. */
export function listening() {
  const likesAskedAt = videoLikes.now();
  const commentsAskedAt = videoCommentCounts.now();
  const account = captureAuthCredentialGeneration();
  return (rows: readonly ClimbVideo[]) => {
    if (!isAuthCredentialGenerationCurrent(account)) {
      // It was for whoever was signed in then. The next climber may not know any of it.
      return rows;
    }
    learnLogs(rows);
    videoLikes.hear(rows, likesAskedAt);
    videoCommentCounts.hear(rows, commentsAskedAt);
    postFates.hear(rows);
    return rows;
  };
}

/** The climber's own unfinished ones first, then newest first. 50 at most. */
export async function climbVideos(boardName: string, climbUuid: string): Promise<readonly ClimbVideo[]> {
  const hear = listening();
  const answer = await askForVideos<{ climbVideos: readonly ClimbVideo[] }>(GET_CLIMB_VIDEOS, {
    boardName,
    climbUuid,
  });
  return hear(answer.climbVideos);
}

/** In the same order. */
export async function userVideos(userId: string, limit: number, offset: number): Promise<readonly ClimbVideo[]> {
  const hear = listening();
  const answer = await askForVideos<{ userVideos: readonly ClimbVideo[] }>(GET_USER_VIDEOS, {
    userId,
    limit,
    offset,
  });
  return hear(answer.userVideos);
}

/** Null when there is nothing to show this climber, whatever the reason. Their own is there in every state. */
export async function climbVideo(id: string): Promise<ClimbVideo | null> {
  const hear = listening();
  const answer = await askForVideos<{ climbVideo: ClimbVideo | null }>(GET_CLIMB_VIDEO, { id });
  hear(answer.climbVideo ? [answer.climbVideo] : []);
  return answer.climbVideo;
}

/**
 * One page of videos on many climbs of one type of board, in the server's order for this climber. `after` is the
 * `endCursor` of the page before it, and null for the first. The server can refuse one with `BAD_USER_INPUT`.
 */
export async function climbVideoFeed(
  board: VideoFeedBoard,
  after: string | null,
  first?: number,
): Promise<ClimbVideoFeed> {
  const askedAt = videoLikes.now();
  const account = captureAuthCredentialGeneration();
  const { climbVideoFeed: feed } = await askForVideos<{ climbVideoFeed: ClimbVideoFeed }>(GET_CLIMB_VIDEO_FEED, {
    ...board,
    first,
    after,
  });
  if (isAuthCredentialGenerationCurrent(account)) {
    const rows = feed.items.map(({ video }) => video);
    learnLogs(rows);
    videoLikes.hear(rows, askedAt);
  }
  return feed;
}

/** The climbers they follow who posted in the last 14 days. 20 at most. Without a history all of it is unwatched. */
export async function crewVideoRings(): Promise<readonly CrewVideoRing[]> {
  const hear = listening();
  const answer = await askForVideos<{ crewVideoRings: readonly CrewVideoRing[] }>(GET_CREW_VIDEO_RINGS, {});
  hear(answer.crewVideoRings.flatMap(({ videos }) => videos));
  return answer.crewVideoRings;
}

/** How many videos by others there are on each of these climbs, with the 3 newest. In the same order, 20 climbs at most. */
export async function climbVideoCounts(climbs: readonly ClimbToCount[]): Promise<readonly ClimbVideoCount[]> {
  const hear = listening();
  const answer = await askForVideos<{ climbVideoCounts: readonly ClimbVideoCount[] }>(GET_CLIMB_VIDEO_COUNTS, {
    climbs,
  });
  hear(answer.climbVideoCounts.flatMap(({ videos }) => videos));
  return answer.climbVideoCounts;
}

/** Every reason why this one can't be watched gives the same error. */
export async function climbVideoPlayback(id: string): Promise<ClimbVideoPlayback> {
  const answer = await getHttpClient().request<{ climbVideoPlayback: ClimbVideoPlayback }>(GET_CLIMB_VIDEO_PLAYBACK, {
    id,
  });
  return answer.climbVideoPlayback;
}

/** Of 10 videos at most. One that can't be watched is missing from the answer, whatever the reason. */
export async function climbVideoPlaybacks(
  ids: readonly string[],
): Promise<readonly { id: string; playback: ClimbVideoPlayback }[]> {
  const answer = await getHttpClient().request<{
    climbVideoPlaybacks: readonly { id: string; playback: ClimbVideoPlayback }[];
  }>(GET_CLIMB_VIDEO_PLAYBACKS, { ids });
  return answer.climbVideoPlaybacks;
}

/** True for an id the server does not know, too: then nothing is left to delete. */
export async function deleteClimbVideo(id: string): Promise<boolean> {
  const answer = await getHttpClient().request<{ deleteClimbVideo: boolean }>(DELETE_CLIMB_VIDEO, { id });
  return answer.deleteClimbVideo;
}

/**
 * The boards this climber can name on a video of this climb, and the sizes of wall for one without a board. Those of `alsoBoardUuids` only if they may use them.
 * `tickUuid` is the log that the video is for, and `loggedOnUuid` is the board of that one if it has any.
 */
export async function climbVideoBoards(
  boardName: string,
  climbUuid: string,
  alsoBoardUuids: readonly string[],
  tickUuid: string | null = null,
): Promise<ClimbVideoBoardChoices> {
  const ask = async (document: string, variables: object) =>
    (await askForVideos<{ climbVideoBoards: ClimbVideoBoardChoices }>(document, variables)).climbVideoBoards;
  const ofClimb = { boardName, climbUuid, alsoBoardUuids };
  if (tickUuid !== null && !boardOfLogRefusal.isRefused()) {
    try {
      return await ask(GET_CLIMB_VIDEO_BOARDS_FOR_LOG, { ...ofClimb, tickUuid });
    } catch (error) {
      if (!boardOfLogRefusal.learn(error)) {
        throw error;
      }
    }
  }
  return ask(GET_CLIMB_VIDEO_BOARDS, ofClimb);
}

/** Null takes the board off, and the size. So does one the server no longer takes, so go by what is in the answer. */
export async function setClimbVideoBoard(id: string, boardUuid: string | null): Promise<ClimbVideo> {
  const answer = await askForVideos<{ setClimbVideoBoard: ClimbVideo }>(SET_CLIMB_VIDEO_BOARD, {
    id,
    boardUuid,
  });
  return answer.setClimbVideoBoard;
}

/** Takes the board off. A size that the climb doesn't fit on is refused with `CLIMB_VIDEO_SIZE`. */
export async function setClimbVideoWallSize(id: string, wallSizeId: number): Promise<ClimbVideo> {
  const answer = await askForVideos<{ setClimbVideoBoard: ClimbVideo }>(SET_CLIMB_VIDEO_WALL_SIZE, { id, wallSizeId });
  return answer.setClimbVideoBoard;
}

/** Puts a video on another log of theirs of the same climb. Who can read that log can watch it from then on. */
export async function setClimbVideoLog(id: string, tickUuid: string): Promise<ClimbVideo> {
  const hear = listening();
  const answer = await askForVideos<{ setClimbVideoLog: ClimbVideo }>(SET_CLIMB_VIDEO_LOG, { id, tickUuid });
  hear([answer.setClimbVideoLog]);
  return answer.setClimbVideoLog;
}
