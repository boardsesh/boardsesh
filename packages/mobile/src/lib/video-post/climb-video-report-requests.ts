import type { ClimbVideo, ClimbVideoClimber, ClimbVideoPlayback, ClimbVideoReportReason } from './climb-video-requests';
import { unavailable } from './request-unavailable';

// Every request about reports on climb videos, as the server understands them. Not connected yet: the
// operations come with #9076. Until then each one answers like a server with the feature switched off.
// Replace the bodies below and nothing else has to change.

/** `ClimbVideoDecision`. */
export type ClimbVideoDecision = 'TAKE_DOWN' | 'LEAVE_UP';

/** `ClimbVideoReportOutcome`. `GONE`: its climber deleted it, or the wall's owner took it off, before we answered. */
export type ClimbVideoReportOutcome = 'TAKEN_DOWN' | 'LEFT_UP' | 'GONE';

/** `ClimbVideoReport`. For admins only. */
export type ClimbVideoReport = {
  id: string;
  reason: ClimbVideoReportReason;
  note: string | null;
  /** Null when that account was deleted. */
  reporter: ClimbVideoClimber | null;
  /** This one hid the video from everyone at once. */
  hidVideo: boolean;
  createdAt: string;
  /** Null while it waits. */
  outcome: ClimbVideoDecision | null;
  resolvedAt: string | null;
};

/** `ClimbVideoReviewItem`. For admins only. */
export type ClimbVideoReviewItem = {
  /** Its cover works also while it is hidden. `removedReason` null means that it is up now. */
  video: ClimbVideo;
  /** Works also while it is hidden. Null when the server can't sign links. */
  playback: ClimbVideoPlayback | null;
  /** Goes back with the decision, so nobody decides about something they have not seen. */
  revision: number;
  waitingSince: string;
  /** Those that wait first, then newest first. 50 at most. */
  reports: readonly ClimbVideoReport[];
  /** 0 for an appeal alone. */
  waitingReports: number;
  /** `video.appeal` is `WAITING` for an appeal, also without a note. */
  appealNote: string | null;
  /** The climber of this video can't post. */
  postingStopped: boolean;
};

/** `ClimbVideoReviewPage`. */
export type ClimbVideoReviewPage = {
  items: readonly ClimbVideoReviewItem[];
  nextCursor: string | null;
  totalCount: number;
};

/** `ClimbVideoPostingStop`. For admins only. */
export type ClimbVideoPostingStop = { climber: ClimbVideoClimber; stoppedAt: string };

/** `mutation reportClimbVideo(id, reason, note)`. True again for one they reported before. */
export const reportClimbVideo = async (
  _id: string,
  _reason: ClimbVideoReportReason,
  _note: string | null,
): Promise<boolean> => {
  throw unavailable('reportClimbVideo');
};

/** `mutation appealClimbVideo(id, note)`. True also while one waits already. */
export const appealClimbVideo = async (_id: string, _note: string | null): Promise<boolean> => {
  throw unavailable('appealClimbVideo');
};

/** `mutation removeClimbVideoFromWall(id)`. For the owner of the Spraywall. True also when it is off already. */
export const removeClimbVideoFromWall = async (_id: string): Promise<boolean> => {
  throw unavailable('removeClimbVideoFromWall');
};

/** `query climbVideoReports(limit, cursor)`. For admins. The one that waits longest first. */
export const climbVideoReports = async (_limit: number, _cursor: string | null): Promise<ClimbVideoReviewPage> => ({
  items: [],
  nextCursor: null,
  totalCount: 0,
});

/** `query climbVideoPostingStops(limit, offset)`. For admins. Latest first. */
export const climbVideoPostingStops = async (
  _limit: number,
  _offset: number,
): Promise<readonly ClimbVideoPostingStop[]> => [];

/**
 * `mutation resolveClimbVideoReports(id, decision, revision, reason)`. For admins. Answers every report on
 * the video, and its appeal. `reason` is what the climber is told; left out it is the gravest report.
 */
export const resolveClimbVideoReports = async (
  _id: string,
  _decision: ClimbVideoDecision,
  _revision: number,
  _reason: ClimbVideoReportReason | null,
): Promise<boolean> => {
  throw unavailable('resolveClimbVideoReports');
};

/** `mutation setClimbVideoPosting(userId, allowed)`. For admins. */
export const setClimbVideoPosting = async (_userId: string, _allowed: boolean): Promise<boolean> => {
  throw unavailable('setClimbVideoPosting');
};
