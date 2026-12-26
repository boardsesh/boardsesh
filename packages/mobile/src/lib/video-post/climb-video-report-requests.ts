// Every request about reports on climb videos. What each field means is written down in the schema,
// `packages/shared-schema/src/schema/climb-video-reports.ts`.

import {
  APPEAL_CLIMB_VIDEO,
  GET_CLIMB_VIDEO_POSTING_STOPS,
  GET_CLIMB_VIDEO_REPORTS,
  REMOVE_CLIMB_VIDEO_FROM_WALL,
  REPORT_CLIMB_VIDEO,
  RESOLVE_CLIMB_VIDEO_REPORTS,
  SET_CLIMB_VIDEO_POSTING,
  type ClimbVideoDecision,
  type ClimbVideoPostingStop as SchemaClimbVideoPostingStop,
  type ClimbVideoReport as SchemaClimbVideoReport,
  type ClimbVideoReportReason,
  type ClimbVideoReviewItem as SchemaClimbVideoReviewItem,
  type ClimbVideoReviewPage as SchemaClimbVideoReviewPage,
} from '@boardsesh/graphql/operations/climb-video-reports';
import { getHttpClient } from '../graphql/client';
import type { ServerAnswer } from './server-answer';
import { askForVideos } from './ask-for-videos';

export type { ClimbVideoDecision, ClimbVideoReportOutcome } from '@boardsesh/graphql/operations/climb-video-reports';

export type ClimbVideoReport = ServerAnswer<SchemaClimbVideoReport>;
/** `revision` goes back with the decision, so nobody decides about something they have not seen. */
export type ClimbVideoReviewItem = ServerAnswer<SchemaClimbVideoReviewItem>;
export type ClimbVideoReviewPage = ServerAnswer<SchemaClimbVideoReviewPage>;
export type ClimbVideoPostingStop = ServerAnswer<SchemaClimbVideoPostingStop>;

/** True again for one they reported before. */
export async function reportClimbVideo(
  id: string,
  reason: ClimbVideoReportReason,
  note: string | null,
): Promise<boolean> {
  const answer = await getHttpClient().request<{ reportClimbVideo: boolean }>(REPORT_CLIMB_VIDEO, { id, reason, note });
  return answer.reportClimbVideo;
}

/** True also while one waits already. */
export async function appealClimbVideo(id: string, note: string | null): Promise<boolean> {
  const answer = await getHttpClient().request<{ appealClimbVideo: boolean }>(APPEAL_CLIMB_VIDEO, { id, note });
  return answer.appealClimbVideo;
}

/** For the owner of the Spraywall. True also when it is off already. */
export async function removeClimbVideoFromWall(id: string): Promise<boolean> {
  const answer = await getHttpClient().request<{ removeClimbVideoFromWall: boolean }>(REMOVE_CLIMB_VIDEO_FROM_WALL, {
    id,
  });
  return answer.removeClimbVideoFromWall;
}

/** For admins. The one that waits longest first. */
export async function climbVideoReports(limit: number, cursor: string | null): Promise<ClimbVideoReviewPage> {
  const answer = await askForVideos<{ climbVideoReports: ClimbVideoReviewPage }>(GET_CLIMB_VIDEO_REPORTS, {
    limit,
    cursor,
  });
  return answer.climbVideoReports;
}

/** For admins. Latest first. */
export async function climbVideoPostingStops(limit: number, offset: number): Promise<readonly ClimbVideoPostingStop[]> {
  const answer = await getHttpClient().request<{ climbVideoPostingStops: readonly ClimbVideoPostingStop[] }>(
    GET_CLIMB_VIDEO_POSTING_STOPS,
    { limit, offset },
  );
  return answer.climbVideoPostingStops;
}

/**
 * For admins. Answers every report on the video, and its appeal. `reason` is what the climber is told;
 * left out it is the gravest report.
 */
export async function resolveClimbVideoReports(
  id: string,
  decision: ClimbVideoDecision,
  revision: number,
  reason: ClimbVideoReportReason | null,
): Promise<boolean> {
  const answer = await getHttpClient().request<{ resolveClimbVideoReports: boolean }>(RESOLVE_CLIMB_VIDEO_REPORTS, {
    id,
    decision,
    revision,
    reason,
  });
  return answer.resolveClimbVideoReports;
}

/** For admins. */
export async function setClimbVideoPosting(userId: string, allowed: boolean): Promise<boolean> {
  const answer = await getHttpClient().request<{ setClimbVideoPosting: boolean }>(SET_CLIMB_VIDEO_POSTING, {
    userId,
    allowed,
  });
  return answer.setClimbVideoPosting;
}
