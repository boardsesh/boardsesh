import { resolutionNoteProblem } from '@boardsesh/directory-moderation';
import { CLIMBER_REPORT_REASONS } from '@boardsesh/db/schema';
import { z } from 'zod';
import { ReportNoteSchema, SAY_WHAT_IS_WRONG, saysWhatIsWrong } from '../climb-videos/input';

const AccountIdSchema = z.string().trim().min(1).max(255);

export const ReportClimberSchema = z
  .object({ userId: AccountIdSchema, reason: z.enum(CLIMBER_REPORT_REASONS), note: ReportNoteSchema })
  .refine(saysWhatIsWrong, SAY_WHAT_IS_WRONG);

/** Also the cursor of the queue. Never more digits than a number can hold. */
export const ReportIdSchema = z
  .string()
  .regex(/^\d{1,15}$/, 'Not the id of a report')
  .transform(Number);

export const ResolveClimberReportsSchema = z
  .object({
    climberId: AccountIdSchema,
    decision: z.enum(['NOTHING_TO_DO', 'DEALT_WITH']),
    upTo: ReportIdSchema,
    note: ReportNoteSchema,
  })
  .refine(({ note }) => resolutionNoteProblem(note) === null, 'A note can have 500 characters')
  .refine(({ decision, note }) => decision !== 'DEALT_WITH' || note !== null, 'Say what you did about it');
