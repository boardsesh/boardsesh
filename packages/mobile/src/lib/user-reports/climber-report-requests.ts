// Every request about reports on climbers. What each field means is written down in the schema,
// `packages/shared-schema/src/schema/climber-reports.ts`.

import {
  GET_CLIMBER_REPORTS,
  REPORT_CLIMBER,
  RESOLVE_CLIMBER_REPORTS,
  type ClimberReport as SchemaClimberReport,
  type ClimberReportDecision,
  type ClimberReportReason,
  type ClimberReviewItem as SchemaClimberReviewItem,
  type ClimberReviewPage as SchemaClimberReviewPage,
} from '@boardsesh/graphql/operations/climber-reports';
import { getHttpClient } from '../graphql/client';
import type { ServerAnswer } from '../video-post/server-answer';

export type { ClimberReportDecision, ClimberReportReason } from '@boardsesh/graphql/operations/climber-reports';

export type ClimberReport = ServerAnswer<SchemaClimberReport>;
/** `upTo` goes back with the decision, so nobody answers a report they have not seen. */
export type ClimberReviewItem = ServerAnswer<SchemaClimberReviewItem>;
export type ClimberReviewPage = ServerAnswer<SchemaClimberReviewPage>;

/** True again while an earlier one of theirs about this climber waits. */
export async function reportClimber(
  userId: string,
  reason: ClimberReportReason,
  note: string | null,
): Promise<boolean> {
  const answer = await getHttpClient().request<{ reportClimber: boolean }>(REPORT_CLIMBER, { userId, reason, note });
  return answer.reportClimber;
}

/** For admins. The one who waits longest first. */
export async function climberReports(limit: number, cursor: string | null): Promise<ClimberReviewPage> {
  const answer = await getHttpClient().request<{ climberReports: ClimberReviewPage }>(GET_CLIMBER_REPORTS, {
    limit,
    cursor,
  });
  return answer.climberReports;
}

/** For admins. `note` is what they did about it, for admins only. "Dealt with" needs one. */
export async function resolveClimberReports(
  climberId: string,
  decision: ClimberReportDecision,
  upTo: string,
  note: string | null,
): Promise<boolean> {
  const answer = await getHttpClient().request<{ resolveClimberReports: boolean }>(RESOLVE_CLIMBER_REPORTS, {
    climberId,
    decision,
    upTo,
    note,
  });
  return answer.resolveClimberReports;
}
