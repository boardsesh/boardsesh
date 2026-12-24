// Every request about climb videos, as the server understands them. Not connected yet: the operations
// come with #9070. Until then each one answers like a server with the feature switched off. Replace
// the bodies below and nothing else has to change.

/**
 * `PostClimbVideoInput`. The same input again, with the same id, is how an upload resumes. The id of a
 * video that was deleted since answers `REMOVED`, and never starts it over.
 */
export type PostClimbVideoInput = {
  id: string;
  boardName: string;
  climbUuid: string;
  angle: number;
  isMirror: boolean;
  bytes: number;
  trimStartMs: number | null;
  trimEndMs: number | null;
  muted: boolean;
  coverAtMs: number | null;
};

export type ClimbVideoState = 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED' | 'REMOVED';
export type ClimbVideoFailure =
  | 'TOO_LONG'
  | 'TOO_LARGE'
  | 'UNREADABLE'
  | 'NO_VIDEO'
  | 'TIMEOUT'
  | 'EXPIRED'
  | 'INTERNAL';

/** `ClimbVideoUpload`. */
export type ClimbVideoUpload = {
  id: string;
  state: ClimbVideoState;
  partSize: number;
  urls: readonly string[];
  uploadedParts: readonly number[];
};

/** `ClimbVideoClimber`. */
export type ClimbVideoClimber = { id: string; displayName: string | null; avatarUrl: string | null };

/** `ClimbVideo`. Anyone but its own climber only ever sees one that is `READY`. */
export type ClimbVideo = {
  id: string;
  boardName: string;
  climbUuid: string;
  climbName: string | null;
  /** What climbers call it at this angle, such as 6c/V5. */
  difficulty: string | null;
  angle: number;
  isMirror: boolean;
  state: ClimbVideoState;
  failure: ClimbVideoFailure | null;
  isMine: boolean;
  climber: ClimbVideoClimber;
  postedAt: string;
  /** The next four are null for one that isn't ready, or that was encoded before there were MP4s. */
  durationMs: number | null;
  width: number | null;
  height: number | null;
  hasAudio: boolean | null;
  /** Small and signed. Only for one that is `READY`. */
  posterUrl: string | null;
};

/** `ClimbVideoPlayback`. The links are keys: they run out at `expiresAt`, and are never kept or logged. */
export type ClimbVideoPlayback = { hlsUrl: string; mp4Url: string; posterUrl: string; expiresAt: string };

/** `ClimbVideoAccess`. */
export type ClimbVideoAccess = { canPost: boolean; canWatch: boolean };

/** What a refused request looks like from the GraphQL client. */
const unavailable = (operation: string) => {
  const message = `${operation}: climb videos are not available`;
  return Object.assign(new Error(message), {
    response: { status: 200, errors: [{ message, extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }] },
  });
};

/** `query climbVideoAccess`. Whether the signed-in climber may post and watch. */
export const climbVideoAccess = async (): Promise<ClimbVideoAccess> => ({ canPost: false, canWatch: false });

/** `mutation postClimbVideo(input)` */
export const postClimbVideo = async (_input: PostClimbVideoInput): Promise<ClimbVideoUpload> => {
  throw unavailable('postClimbVideo');
};

/** `query climbVideos(boardName, climbUuid)`. The climber's own unfinished ones first, then newest first. 50 at most. */
export const climbVideos = async (_boardName: string, _climbUuid: string): Promise<readonly ClimbVideo[]> => [];

/** `query userVideos(userId, limit, offset)`. In the same order. */
export const userVideos = async (
  _userId: string,
  _limit: number,
  _offset: number,
): Promise<readonly ClimbVideo[]> => [];

/** `query climbVideoPlayback(id)`. Every reason why this one can't be watched gives the same error. */
export const climbVideoPlayback = async (_id: string): Promise<ClimbVideoPlayback> => {
  throw unavailable('climbVideoPlayback');
};

/** `mutation deleteClimbVideo(id)`. True for an id the server does not know, too: then nothing is left to delete. */
export const deleteClimbVideo = async (_id: string): Promise<boolean> => {
  throw unavailable('deleteClimbVideo');
};
