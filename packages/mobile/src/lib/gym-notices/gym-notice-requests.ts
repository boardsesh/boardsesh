// The requests about a gym's notice. What the server does with each is in docs/product/gym-notices.md.

import {
  GET_GYM_NOTICE,
  REMOVE_GYM_NOTICE,
  REPORT_GYM_NOTICE,
  type GymNotice,
} from '@boardsesh/graphql/operations/gym-notices';
import type { CommentReportReason } from '../comments/comment-requests';
import { getHttpClient } from '../graphql/client';

export type { GymNotice };
/** A notice is reported for the reasons a comment is. */
export type GymNoticeReportReason = CommentReportReason;

/** The notice that is up, for Home. Nothing else is in the request, so a server without notices only fails this. */
export async function gymNotice(gymUuid: string): Promise<GymNotice | null> {
  const answer = await getHttpClient().request<{ gymNotice: GymNotice | null }>(GET_GYM_NOTICE, { gymUuid });
  return answer.gymNotice;
}

/** Takes down what is up. False when nothing was. */
export async function removeGymNotice(gymUuid: string): Promise<boolean> {
  const answer = await getHttpClient().request<{ removeGymNotice: boolean }>(REMOVE_GYM_NOTICE, { gymUuid });
  return answer.removeGymNotice;
}

/** True again for one they reported before. */
export async function reportGymNotice(
  noticeUuid: string,
  reason: GymNoticeReportReason,
  note: string | null,
): Promise<boolean> {
  const answer = await getHttpClient().request<{ reportGymNotice: boolean }>(REPORT_GYM_NOTICE, {
    noticeUuid,
    reason,
    note,
  });
  return answer.reportGymNotice;
}
