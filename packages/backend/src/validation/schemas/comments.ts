import { PrivacyPublicationInputSchema } from './privacy-publication';
import { z } from 'zod';
import { BULK_VOTE_SUMMARY_CHUNK_SIZE } from '@boardsesh/shared-schema';

/**
 * Social entity type validation schema
 */
export const SocialEntityTypeSchema = z.enum([
  'playlist_climb',
  'climb',
  'tick',
  'comment',
  'proposal',
  'board',
  'gym',
  'session',
  'climb_video',
]);

/** What takes likes and no downvotes. */
const LIKES_ONLY: readonly string[] = ['session', 'tick', 'climb_video'];

/**
 * Sort mode validation schema
 */
export const SortModeSchema = z.enum(['new', 'top', 'controversial', 'hot']);

/**
 * Time period validation schema
 */
export const TimePeriodSchema = z.enum(['hour', 'day', 'week', 'month', 'year', 'all']);

/**
 * What somebody wrote. Without NULs, which Postgres refuses: the failed query would go
 * to the error log with the whole comment in it.
 */
const CommentBodySchema = z
  .string()
  .transform((body) => body.replaceAll('\0', ''))
  .pipe(z.string().min(1, 'Comment body cannot be empty').max(2000, 'Comment body too long'));

/**
 * Add comment input validation schema
 */
export const AddCommentInputSchema = z.object({
  privacy: PrivacyPublicationInputSchema.optional(),
  entityType: SocialEntityTypeSchema,
  entityId: z.string().min(1, 'Entity ID cannot be empty').max(200, 'Entity ID too long'),
  parentCommentUuid: z.string().uuid('Invalid UUID format').optional(),
  body: CommentBodySchema,
  canShowVideoRules: z.boolean().nullish(),
});

/**
 * Update comment input validation schema
 */
export const UpdateCommentInputSchema = z.object({
  privacy: PrivacyPublicationInputSchema.optional(),
  commentUuid: z.string().uuid('Invalid UUID format'),
  body: CommentBodySchema,
});

/**
 * Vote input validation schema
 */
export const VoteInputSchema = z
  .object({
    entityType: SocialEntityTypeSchema,
    entityId: z.string().min(1, 'Entity ID cannot be empty').max(200, 'Entity ID too long'),
    value: z
      .number()
      .int()
      .refine((direction) => direction === 1 || direction === -1, {
        message: 'Vote value must be +1 or -1',
      }),
  })
  .refine(({ entityType, value }) => value !== -1 || !LIKES_ONLY.includes(entityType), {
    path: ['value'],
    message: 'Sessions, ticks and videos only support likes (+1)',
  });

/**
 * Comments query input validation schema
 */
export const CommentsInputSchema = z.object({
  entityType: SocialEntityTypeSchema,
  entityId: z.string().min(1).max(200),
  parentCommentUuid: z.string().uuid('Invalid UUID format').optional(),
  sortBy: SortModeSchema.optional().default('new'),
  timePeriod: TimePeriodSchema.optional().default('all'),
  limit: z.number().int().min(1).max(100).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * Bulk vote summary input validation schema
 */
export const BulkVoteSummaryInputSchema = z.object({
  entityType: SocialEntityTypeSchema,
  // Empty arrays are a valid no-op: the resolver returns []. (No `.min(1)` here.)
  // The cap lives in @boardsesh/shared-schema so the clients that have to
  // batch around it can't drift from what this rejects.
  entityIds: z.array(z.string().min(1).max(200)).max(BULK_VOTE_SUMMARY_CHUNK_SIZE),
});
