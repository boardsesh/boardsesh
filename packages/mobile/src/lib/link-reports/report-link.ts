import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { betaLinkIdentity, isTikTokUrl } from '@boardsesh/shared-schema';
import type { ReportTrouble } from '../climb-videos/report-video';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';
import type { BetaLinkReport, BetaLinkReportReason, BetaLinkReviewItem } from './beta-link-report-requests';

/** The gravest first, as on the server. */
export const LINK_REPORT_REASONS = [
  'DID_NOT_AGREE',
  'ABUSE',
  'CHILD_OR_PRIVATE',
  'SPAM',
  'NOT_THE_CLIMB',
  'OTHER',
] as const satisfies readonly BetaLinkReportReason[];

/**
 * Why a report did not arrive. `gone`: the link is off the climb, or it never was theirs to see. The server
 * doesn't say which.
 */
export function linkReportTrouble(error: unknown): ReportTrouble {
  if (hasGraphqlErrorCode(error, 'BETA_LINK_UNAVAILABLE')) {
    return 'gone';
  }
  return isGraphqlRateLimitedError(error) ? 'busy' : 'failed';
}

/** The wrong climb is about one climb. Anything else is about the video, on whatever climb it is. */
export const comesOffEverywhere = (reason: BetaLinkReportReason) => reason !== 'NOT_THE_CLIMB';

/** Of the reports that wait. */
export function gravestReason(reports: readonly Pick<BetaLinkReport, 'reason' | 'outcome'>[]): BetaLinkReportReason {
  const waiting = new Set(reports.flatMap(({ outcome, reason }) => (outcome === null ? reason : [])));
  return LINK_REPORT_REASONS.find((reason) => waiting.has(reason)) ?? 'OTHER';
}

/** Where the video is. Every link on a climb is to one of the two. */
export const siteOf = (link: string) => (isTikTokUrl(link) ? 'TikTok' : 'Instagram');

/**
 * One card per video and climb. The server's `id` is that of the oldest report that waits, so it is another
 * one after an answer.
 */
export const linkReviewKey = ({
  boardType,
  climbUuid,
  link,
}: Pick<BetaLinkReviewItem, 'boardType' | 'climbUuid' | 'link'>) =>
  [boardType, climbUuid, betaLinkIdentity(link)].join(':');
