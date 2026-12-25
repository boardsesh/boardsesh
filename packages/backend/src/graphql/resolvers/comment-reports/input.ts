import { COMMENT_REPORT_REASONS } from '@boardsesh/db/schema';
import { z } from 'zod';
import { CommentUuidSchema, ReportNoteSchema, SAY_WHAT_IS_WRONG, saysWhatIsWrong } from '../climb-videos/input';
import { ReportIdSchema } from '../climber-reports/input';

export const ReportCommentSchema = z
  .object({ commentUuid: CommentUuidSchema, reason: z.enum(COMMENT_REPORT_REASONS), note: ReportNoteSchema })
  .refine(saysWhatIsWrong, SAY_WHAT_IS_WRONG);

export const ResolveCommentReportsSchema = z.object({
  commentUuid: CommentUuidSchema,
  decision: z.enum(['REMOVE', 'KEEP']),
  upTo: ReportIdSchema,
});
