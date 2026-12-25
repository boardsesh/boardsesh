import { normalizeReportNote, reportNoteProblem } from '@boardsesh/directory-moderation';
import { CLIMB_VIDEO_REPORT_REASONS } from '@boardsesh/db/schema';
import { z } from 'zod';
import { MAX_VIDEO_BYTES } from '../../../services/hosted-beta/worker';
import { BoardNameSchema, ClimbUuidSchema, isBoardAngleSupported } from '../../../validation/schemas';

/** The encoder keeps 60 s and takes 61, because an exact cut measures a little longer. */
const MAX_TRIM_MS = 61_000;

export const ClimbTargetSchema = z.object({ boardName: BoardNameSchema, climbUuid: ClimbUuidSchema });

/** The file and what it shows. Combine with `isKnownAngle`. */
export const ClipSchema = ClimbTargetSchema.extend({
  angle: z.number().int().min(-90).max(90),
  isMirror: z.boolean(),
  bytes: z.number().int().positive().max(MAX_VIDEO_BYTES),
});
export const isKnownAngle = ({ boardName, angle }: z.infer<typeof ClipSchema>) =>
  isBoardAngleSupported(boardName, angle);

// The phone makes the id. The Worker only knows ids in lower case.
export const ClimbVideoIdSchema = z.uuid('Invalid video id').lowercase('Invalid video id');

/**
 * Each video once. An id that is no video id is left out like any other that nobody can
 * watch, because one bad id is no reason to refuse the rest.
 */
export const PlaybackIdsSchema = z
  .array(z.string())
  .max(10, 'At most 10 videos at once')
  .transform((ids) => [...new Set(ids)].filter((id) => ClimbVideoIdSchema.safeParse(id).success));

// Lenient on purpose: a board nobody can read is no board, not a refused video.
const BoardUuid = z.string().max(100).nullish().catch(null);

export const FittingBoardsSchema = ClimbTargetSchema.extend({
  alsoBoardUuids: z
    .array(z.string().max(100))
    .max(5)
    .nullish()
    .transform((uuids) => uuids ?? []),
});

export const ClimbVideoBoardSchema = z.object({ id: ClimbVideoIdSchema, boardUuid: BoardUuid });

const Milliseconds = z.number().int().nonnegative();

export const PostClimbVideoInputSchema = ClipSchema.extend({
  id: ClimbVideoIdSchema,
  trimStartMs: Milliseconds.nullish().transform((start) => start ?? 0),
  trimEndMs: Milliseconds.nullish().transform((end) => end ?? null),
  muted: z.boolean(),
  coverAtMs: Milliseconds.nullish().transform((cover) => cover ?? null),
  boardUuid: BoardUuid,
})
  .refine(isKnownAngle, 'This board has no such angle')
  .refine(
    ({ trimStartMs, trimEndMs }) =>
      trimEndMs === null || (trimEndMs > trimStartMs && trimEndMs - trimStartMs <= MAX_TRIM_MS),
    'The trim must end after it starts and keep at most 61 seconds',
  );

/**
 * Without NULs, which Postgres refuses. One in a note would lose the report, and the
 * failed query goes to the error log with everything in it, also who reported whom.
 */
export const ReportNoteSchema = z
  .string()
  .nullish()
  .transform((note) => normalizeReportNote(note?.replaceAll('\0', '')));
export const ReportReasonSchema = z.enum(CLIMB_VIDEO_REPORT_REASONS);

// The length of a note, and what "something else" needs, are the same as for the
// reports about boards and gyms.
export const saysWhatIsWrong = ({ reason, note }: { reason: string; note: string | null }) =>
  reportNoteProblem(reason.toLowerCase(), note) === null;
export const SAY_WHAT_IS_WRONG = 'Say what is wrong, in 10 to 500 characters';

export const ReportClimbVideoSchema = z
  .object({ id: ClimbVideoIdSchema, reason: ReportReasonSchema, note: ReportNoteSchema })
  .refine(saysWhatIsWrong, SAY_WHAT_IS_WRONG);

export const AppealClimbVideoSchema = z
  .object({ id: ClimbVideoIdSchema, note: ReportNoteSchema })
  .refine(({ note }) => reportNoteProblem('appeal', note) === null, 'A note can have 500 characters');

/** What makes it the same video when the phone asks again. The board is none of that. */
export type PostedClip = Omit<z.infer<typeof PostClimbVideoInputSchema>, 'boardUuid'>;
