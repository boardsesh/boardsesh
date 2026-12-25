import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';

/**
 * Why a block did not work. `gone`: the server has no such climber for them. It says the same about one
 * who blocks them, on purpose, so nothing here may tell the two apart.
 */
export type BlockTrouble = 'limit' | 'gone' | 'busy' | 'failed';

export function blockTrouble(error: unknown): BlockTrouble {
  if (hasGraphqlErrorCode(error, 'BLOCK_LIMIT_REACHED')) {
    return 'limit';
  }
  if (hasGraphqlErrorCode(error, 'NOT_FOUND')) {
    return 'gone';
  }
  return isGraphqlRateLimitedError(error) ? 'busy' : 'failed';
}
