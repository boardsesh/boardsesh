// Every request about climb videos. Those about reports are in `climb-video-report-requests.ts`. What each
// field means is written down in the schema, `packages/shared-schema/src/schema/climb-videos.ts`.

import {
  ACCEPT_CLIMB_VIDEO_RULES,
  DELETE_CLIMB_VIDEO,
  GET_CLIMB_VIDEO,
  GET_CLIMB_VIDEO_ACCESS,
  GET_CLIMB_VIDEO_BOARDS,
  GET_CLIMB_VIDEO_FEED,
  GET_CLIMB_VIDEO_PLAYBACK,
  GET_CLIMB_VIDEO_PLAYBACKS,
  GET_CLIMB_VIDEOS,
  GET_USER_VIDEOS,
  POST_CLIMB_VIDEO,
  SET_CLIMB_VIDEO_BOARD,
  type ClimbVideo as SchemaClimbVideo,
  type ClimbVideoAccess as SchemaClimbVideoAccess,
  type ClimbVideoBoardChoices as SchemaClimbVideoBoardChoices,
  type ClimbVideoFeed as SchemaClimbVideoFeed,
  type ClimbVideoPlayback as SchemaClimbVideoPlayback,
  type ClimbVideoUpload as SchemaClimbVideoUpload,
  type PostClimbVideoInput as SchemaPostClimbVideoInput,
} from '@boardsesh/graphql/operations/climb-videos';
import {
  GET_CLIMB_VIDEO_FEED_WITH_LOGS,
  GET_CLIMB_VIDEO_WITH_LOG,
  GET_CLIMB_VIDEOS_WITH_LOGS,
  GET_USER_VIDEOS_WITH_LOGS,
} from '@boardsesh/graphql/operations/log-extras';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { postFates } from '../climb-videos/post-fates';
import { logUuidRefusal } from '../climb-videos/server-refuses';
import { videoCommentCounts } from '../climb-videos/video-comment-counts';
import { videoLikes } from '../climb-videos/video-likes';
import { videoLogs } from '../climb-videos/video-logs';
import { getHttpClient } from '../graphql/client';
import type { ServerAnswer } from './server-answer';

export type { ClimbVideoFailure, ClimbVideoState } from '@boardsesh/graphql/operations/climb-videos';
export type {
  ClimbVideoAppeal,
  ClimbVideoRemovedReason,
  ClimbVideoReportReason,
} from '@boardsesh/graphql/operations/climb-video-reports';

/**
 * Every field is sent, also one without a value: the same post again has to be the same input. The board is
 * no part of that, and goes along only when there is one. Nothing here names the log yet: the server finds it.
 */
export type PostClimbVideoInput = ServerAnswer<Omit<SchemaPostClimbVideoInput, 'boardUuid' | 'tickUuid'>> & {
  boardUuid?: string;
};
export type ClimbVideoUpload = ServerAnswer<SchemaClimbVideoUpload>;
/** Anyone but its own climber only ever sees one that is `READY`. */
export type ClimbVideo = ServerAnswer<SchemaClimbVideo> & {
  /** The log it is on. Null when the viewer may not know, and missing in the answer to a post or a change. */
  logUuid?: string | null;
};
export type ClimbVideoClimber = ClimbVideo['climber'];
export type ClimbVideoBoardChoices = ServerAnswer<SchemaClimbVideoBoardChoices>;
export type ClimbVideoBoard = ClimbVideoBoardChoices['boards'][number];
/** The links are keys: they run out at `expiresAt`, and are never kept or logged. */
export type ClimbVideoPlayback = ServerAnswer<SchemaClimbVideoPlayback>;
export type ClimbVideoAccess = ServerAnswer<SchemaClimbVideoAccess>;
export type ClimbVideoFeed = ServerAnswer<SchemaClimbVideoFeed>;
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

/** An older server doesn't know which log a video is on, and then the same answer comes without that. */
async function askWithLogs<Answer>(document: string, withLogs: string, variables: object): Promise<Answer> {
  if (logUuidRefusal.isRefused()) {
    return getHttpClient().request<Answer>(document, variables);
  }
  try {
    const answer = await getHttpClient().request<Answer>(withLogs, variables);
    logUuidRefusal.forget();
    return answer;
  } catch (error) {
    if (!logUuidRefusal.learn(error)) {
      throw error;
    }
    return getHttpClient().request<Answer>(document, variables);
  }
}

/** The climber's own unfinished ones first, then newest first. 50 at most. */
export async function climbVideos(boardName: string, climbUuid: string): Promise<readonly ClimbVideo[]> {
  const hear = listening();
  const answer = await askWithLogs<{ climbVideos: readonly ClimbVideo[] }>(
    GET_CLIMB_VIDEOS,
    GET_CLIMB_VIDEOS_WITH_LOGS,
    { boardName, climbUuid },
  );
  return hear(answer.climbVideos);
}

/** In the same order. */
export async function userVideos(userId: string, limit: number, offset: number): Promise<readonly ClimbVideo[]> {
  const hear = listening();
  const answer = await askWithLogs<{ userVideos: readonly ClimbVideo[] }>(GET_USER_VIDEOS, GET_USER_VIDEOS_WITH_LOGS, {
    userId,
    limit,
    offset,
  });
  return hear(answer.userVideos);
}

/** Null when there is nothing to show this climber, whatever the reason. Their own is there in every state. */
export async function climbVideo(id: string): Promise<ClimbVideo | null> {
  const hear = listening();
  const answer = await askWithLogs<{ climbVideo: ClimbVideo | null }>(GET_CLIMB_VIDEO, GET_CLIMB_VIDEO_WITH_LOG, {
    id,
  });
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
  const { climbVideoFeed: feed } = await askWithLogs<{ climbVideoFeed: ClimbVideoFeed }>(
    GET_CLIMB_VIDEO_FEED,
    GET_CLIMB_VIDEO_FEED_WITH_LOGS,
    { ...board, first, after },
  );
  if (isAuthCredentialGenerationCurrent(account)) {
    const rows = feed.items.map(({ video }) => video);
    learnLogs(rows);
    videoLikes.hear(rows, askedAt);
  }
  return feed;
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

/** The boards this climber can name on a video of this climb. Those of `alsoBoardUuids` only if they may use them. */
export async function climbVideoBoards(
  boardName: string,
  climbUuid: string,
  alsoBoardUuids: readonly string[],
): Promise<ClimbVideoBoardChoices> {
  const answer = await getHttpClient().request<{ climbVideoBoards: ClimbVideoBoardChoices }>(GET_CLIMB_VIDEO_BOARDS, {
    boardName,
    climbUuid,
    alsoBoardUuids,
  });
  return answer.climbVideoBoards;
}

/** Null takes the board off. So does one the server no longer takes, so go by the board in the answer. */
export async function setClimbVideoBoard(id: string, boardUuid: string | null): Promise<ClimbVideo> {
  const answer = await getHttpClient().request<{ setClimbVideoBoard: ClimbVideo }>(SET_CLIMB_VIDEO_BOARD, {
    id,
    boardUuid,
  });
  return answer.setClimbVideoBoard;
}
