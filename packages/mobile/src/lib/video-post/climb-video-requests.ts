import { unavailable } from './request-unavailable';

// Every request about climb videos, as the server understands them. Those about reports are in
// `climb-video-report-requests.ts`. Not connected yet: the operations come with #9070, #9071, #9076 and
// #9078. Until then each one answers like a server with the feature switched off. Replace the bodies
// below and nothing else has to change.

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

/** `ClimbVideoReportReason`. What a report can say, gravest first. */
export type ClimbVideoReportReason =
  | 'DID_NOT_AGREE'
  | 'ABUSE'
  | 'CHILD_OR_PRIVATE'
  | 'NOT_THEIRS'
  | 'NOT_THE_CLIMB'
  | 'OTHER';

/** `ClimbVideoRemovedReason`. `CHECKING` is hidden while a report is checked: the server never says which one. */
export type ClimbVideoRemovedReason = 'CHECKING' | ClimbVideoReportReason | 'WALL_OWNER';

/** `ClimbVideoAppeal`. Whether its climber can ask for another look, and what became of it. */
export type ClimbVideoAppeal = 'AVAILABLE' | 'WAITING' | 'DECLINED';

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
  /** Null while it is up, and for everybody but its own climber and the admins' queue. It stays `READY`. */
  removedReason: ClimbVideoRemovedReason | null;
  /** When its files go. Null while `CHECKING`, and while an appeal waits. */
  removedUntil: string | null;
  /** Null unless it was taken down, and for one that the owner of the Spraywall took off. */
  appeal: ClimbVideoAppeal | null;
};

/** `ClimbVideoPlayback`. The links are keys: they run out at `expiresAt`, and are never kept or logged. */
export type ClimbVideoPlayback = { hlsUrl: string; mp4Url: string; posterUrl: string; expiresAt: string };

/** `ClimbVideoAccess`. */
export type ClimbVideoAccess = {
  canPost: boolean;
  canWatch: boolean;
  /** They agreed to the version of the rules that counts now. It can be false while `canPost` is true. */
  rulesAccepted: boolean;
  /** The version that counts now. Agreeing to any other one fails. */
  rulesVersion: number;
  /** An admin stopped this climber from posting. `canPost` is false too. */
  postingStopped: boolean;
};

/** `query climbVideoAccess`. Whether the signed-in climber may post and watch. */
export const climbVideoAccess = async (): Promise<ClimbVideoAccess> => ({
  canPost: false,
  canWatch: false,
  rulesAccepted: false,
  rulesVersion: 1,
  postingStopped: false,
});

/** `mutation acceptClimbVideoRules(version)`. True again for who agreed already. An old version fails with `CLIMB_VIDEO_RULES`. */
export const acceptClimbVideoRules = async (_version: number): Promise<boolean> => {
  throw unavailable('acceptClimbVideoRules');
};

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
