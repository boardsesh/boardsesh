import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import {
  betaLinkReports,
  resolveBetaLinkReports,
  type BetaLinkDecision,
  type BetaLinkReportReason,
  type BetaLinkReviewItem,
} from '../link-reports/beta-link-report-requests';
import { refreshBetaLinks } from '../link-reports/link-lists';
import { comesOffEverywhere, linkReviewKey } from '../link-reports/report-link';
import { useQueueAnswers, useReviewQueue, type ReviewQueue } from '../moderation/use-review-queue';

const QUEUE: ReviewQueue<BetaLinkReviewItem> = {
  name: 'betaLinkReports',
  load: betaLinkReports,
  keyOf: linkReviewKey,
  changedCode: 'BETA_LINK_REPORTS_CHANGED',
  source: 'beta-link-report',
};

export const useLinkReviewQueue = (isAllowed: boolean) => useReviewQueue(QUEUE, isAllowed);

/** Off the climb or not. Resolves what there is to say about it, or null. `reason` is null for one that stays on. */
export function useLinkDecision() {
  const client = useQueryClient();
  const { answer } = useQueueAnswers(QUEUE);
  return useCallback(
    (seen: BetaLinkReviewItem, decision: BetaLinkDecision, reason: BetaLinkReportReason | null) => {
      const { boardType, climbUuid, link, upTo } = seen;
      const isSameVideo = (other: BetaLinkReviewItem) => betaLinkIdentity(other.link) === betaLinkIdentity(link);
      return answer(
        seen,
        async () => {
          await resolveBetaLinkReports({ boardType, climbUuid, link, decision, upTo, reason });
          if (decision === 'TAKE_OFF') {
            refreshBetaLinks(client);
          }
        },
        // The server then answers every report of the video, also those from other climbs.
        reason !== null && comesOffEverywhere(reason) ? isSameVideo : undefined,
      );
    },
    [answer, client],
  );
}
