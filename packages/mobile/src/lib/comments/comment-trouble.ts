import { readCommentRefusal, type CommentRefusal } from '@boardsesh/graphql/errors';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';

/**
 * Why a comment did not go up. For `failed` nobody knows, and trying again can help. For `audience` it did go up,
 * but not for the people they chose since.
 */
export type CommentTrouble = CommentRefusal | 'offline' | 'busy' | 'failed' | 'audience';

export const commentTrouble = (error: unknown): CommentTrouble =>
  readCommentRefusal(error) ?? (isGraphqlRateLimitedError(error) ? 'busy' : 'failed');
