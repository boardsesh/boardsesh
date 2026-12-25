import { readCommentRefusal, type CommentRefusal } from '@boardsesh/graphql/errors';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';

/** Why a comment did not go up. For `failed` nobody knows, and trying again can help. */
export type CommentTrouble = CommentRefusal | 'offline' | 'busy' | 'failed';

export const commentTrouble = (error: unknown): CommentTrouble =>
  readCommentRefusal(error) ?? (isGraphqlRateLimitedError(error) ? 'busy' : 'failed');
