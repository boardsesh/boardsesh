import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import type { ReportTrouble } from '../climb-videos/report-video';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';
import type { ClimberReportReason } from './climber-report-requests';

/** In the order of the sheet, which is the server's. */
export const CLIMBER_REPORT_REASONS = [
  'NAME_OR_PICTURE',
  'BULLYING',
  'PRETENDING',
  'OTHER',
] as const satisfies readonly ClimberReportReason[];

/**
 * Why a report did not arrive. `gone`: the server has no such climber for them. It says the same about one
 * who blocks them, on purpose, so nothing here may tell the two apart.
 */
export function climberReportTrouble(error: unknown): ReportTrouble {
  if (hasGraphqlErrorCode(error, 'NOT_FOUND')) {
    return 'gone';
  }
  return isGraphqlRateLimitedError(error) ? 'busy' : 'failed';
}
