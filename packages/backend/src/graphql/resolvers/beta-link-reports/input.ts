import { BETA_LINK_REPORT_REASONS } from '@boardsesh/db/schema';
import { BETA_VIDEO_URL_VALIDATION_MESSAGE, isBetaVideoUrl } from '@boardsesh/shared-schema';
import { z } from 'zod';
import { BoardNameSchema, ClimbUuidSchema } from '../../../validation/schemas';
import { ReportNoteSchema, SAY_WHAT_IS_WRONG, saysWhatIsWrong } from '../climb-videos/input';
import { ReportIdSchema } from '../climber-reports/input';

// Postgres refuses a NUL, and the failed query goes to the error log with everything in
// it, also who reported what.
const hasNoNul = (text: string) => !text.includes('\0');

/** In bytes: a short TikTok address is its own identity, and longer ones don't fit in the index. */
const MAX_LINK_BYTES = 2048;

/** Which video on which climb. Every spelling of its address means the same one. */
const LinkOnClimbSchema = z.object({
  boardType: BoardNameSchema,
  climbUuid: ClimbUuidSchema.refine(hasNoNul, 'Not the id of a climb'),
  link: z
    .string()
    .refine((link) => Buffer.byteLength(link) <= MAX_LINK_BYTES, 'This address is too long')
    .refine((link) => isBetaVideoUrl(link) && hasNoNul(link), BETA_VIDEO_URL_VALIDATION_MESSAGE),
});

const ReasonSchema = z.enum(BETA_LINK_REPORT_REASONS);

export const ReportBetaLinkSchema = LinkOnClimbSchema.extend({ reason: ReasonSchema, note: ReportNoteSchema }).refine(
  saysWhatIsWrong,
  SAY_WHAT_IS_WRONG,
);

export const ResolveBetaLinkReportsSchema = LinkOnClimbSchema.extend({
  decision: z.enum(['TAKE_OFF', 'LEAVE_ON']),
  upTo: ReportIdSchema,
  reason: ReasonSchema.nullish(),
});
