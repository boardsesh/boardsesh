// Every request about reports on Instagram and TikTok links. What each field means is written down in the
// schema, `packages/shared-schema/src/schema/beta-link-reports.ts`.

import {
  GET_BETA_LINK_REPORTS,
  GET_BETA_LINK_TAKEN_OFF_REASON,
  RESOLVE_BETA_LINK_REPORTS,
  type BetaLinkReport as SchemaBetaLinkReport,
  type BetaLinkReportReason,
  type BetaLinkReviewItem as SchemaBetaLinkReviewItem,
  type BetaLinkReviewPage as SchemaBetaLinkReviewPage,
  type ResolveBetaLinkReportsInput as SchemaResolveBetaLinkReportsInput,
} from '@boardsesh/graphql/operations/beta-link-reports';
import { getHttpClient } from '../graphql/client';
import type { ServerAnswer } from '../video-post/server-answer';

export type { BetaLinkDecision, BetaLinkReportReason } from '@boardsesh/graphql/operations/beta-link-reports';

export type BetaLinkReport = ServerAnswer<SchemaBetaLinkReport>;
/** `upTo` goes back with the decision, so nobody answers a report they have not seen. */
export type BetaLinkReviewItem = ServerAnswer<SchemaBetaLinkReviewItem>;
export type BetaLinkReviewPage = ServerAnswer<SchemaBetaLinkReviewPage>;
/** `reason` is null for a link that stays on. */
export type ResolveBetaLinkReportsInput = ServerAnswer<SchemaResolveBetaLinkReportsInput>;

/** For admins. The one that waits longest first. */
export async function betaLinkReports(limit: number, cursor: string | null): Promise<BetaLinkReviewPage> {
  const answer = await getHttpClient().request<{ betaLinkReports: BetaLinkReviewPage }>(GET_BETA_LINK_REPORTS, {
    limit,
    cursor,
  });
  return answer.betaLinkReports;
}

/** For admins. */
export async function resolveBetaLinkReports(input: ResolveBetaLinkReportsInput): Promise<boolean> {
  const answer = await getHttpClient().request<{ resolveBetaLinkReports: boolean }>(RESOLVE_BETA_LINK_REPORTS, {
    input,
  });
  return answer.resolveBetaLinkReports;
}

/** For whoever added a link that came off. Null once it is back, and for a notice that is not theirs. */
export async function betaLinkTakenOffReason(notificationUuid: string): Promise<BetaLinkReportReason | null> {
  const answer = await getHttpClient().request<{ betaLinkTakenOffReason: BetaLinkReportReason | null }>(
    GET_BETA_LINK_TAKEN_OFF_REASON,
    { notificationUuid },
  );
  return answer.betaLinkTakenOffReason;
}
