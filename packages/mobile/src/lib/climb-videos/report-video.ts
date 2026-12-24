import { reportNoteProblem } from '@boardsesh/directory-moderation';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';
import type { ClimbVideoReportReason } from '../video-post/climb-video-requests';
import { isVideoGone } from './is-video-gone';

/** In the order of the sheet, which is the server's: the first three can hide a video for everyone. */
export const REPORT_REASONS = [
  'DID_NOT_AGREE',
  'ABUSE',
  'CHILD_OR_PRIVATE',
  'NOT_THEIRS',
  'NOT_THE_CLIMB',
  'OTHER',
] as const satisfies readonly ClimbVideoReportReason[];

/** The very check the server does, which has no words of its own for it. */
export const noteProblem = (reason: ClimbVideoReportReason, note: string) =>
  reportNoteProblem(reason.toLowerCase(), note);

/** Why a report did not arrive. `gone`: nobody can report it any more, and nobody but its climber sees it. */
export type ReportTrouble = 'gone' | 'busy' | 'failed';

export function reportTrouble(error: unknown): ReportTrouble {
  if (isVideoGone(error)) {
    return 'gone';
  }
  return isGraphqlRateLimitedError(error) ? 'busy' : 'failed';
}
