import { normalizeReportNote, reportNoteProblem } from '@boardsesh/directory-moderation';
import { CLIMB_VIDEO_REPORT_REASONS } from '@boardsesh/db/schema';
import { z } from 'zod';
import { MOST_REPLAYS, MOST_WATCHED_MS } from '../../../services/hosted-beta/merge-watches';
import { MAX_VIDEO_BYTES } from '../../../services/hosted-beta/worker';
import { BoardNameSchema, ClimbUuidSchema, isBoardAngleSupported } from '../../../validation/schemas';

/** The encoder keeps 60 s and takes 61, because an exact cut measures a little longer. */
const MAX_TRIM_MS = 61_000;

export const ClimbTargetSchema = z.object({ boardName: BoardNameSchema, climbUuid: ClimbUuidSchema });

/**
 * A moment in UTC, as Postgres takes it. It refuses the year 0 and an offset of 20 hours,
 * which zod lets through, and one bad time would fail the query for every climb.
 */
const Moment = z.iso
  .datetime({ offset: true })
  .transform((time) => new Date(time))
  .refine((time) => time.getUTCFullYear() >= 1 && time.getUTCFullYear() <= 9999, 'Invalid time')
  .transform((time) => time.toISOString());

/** In the order they were asked for, also one that is there twice. */
export const ClimbVideoCountsSchema = z.object({
  climbs: z
    .array(
      ClimbTargetSchema.extend({
        since: Moment.nullish().transform((since) => since ?? null),
      }),
    )
    .max(20, 'At most 20 climbs at once'),
});
export type AskedClimb = z.infer<typeof ClimbVideoCountsSchema>['climbs'][number];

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

/** Each log once, in the order they were asked for. Most logs have a uuid that no uuid check takes. */
export const LogUuidsSchema = z
  .array(z.string().min(1).max(100))
  .max(100, 'At most 100 logs at once')
  .transform((uuids) => [...new Set(uuids)]);

export const CommentUuidSchema = z.uuid('Invalid comment id');

/** Only what was given and isn't null. The rest stays as it is. */
export const VideoNotificationSettingsSchema = z
  .object({ likes: z.boolean().nullish(), comments: z.boolean().nullish(), commentPushes: z.boolean().nullish() })
  .transform(({ likes, comments, commentPushes }) => ({
    ...(likes == null ? {} : { likes }),
    ...(comments == null ? {} : { comments }),
    ...(commentPushes == null ? {} : { commentPushes }),
  }));

const PAGE_OF_FEED = 10;
const MAX_PAGE_OF_FEED = 20;

export const ClimbVideoFeedSchema = z.object({
  boardName: BoardNameSchema,
  layoutId: z.number().int(),
  angle: z.number().int().min(-90).max(90),
  first: z
    .number()
    .int()
    .nullish()
    .transform((first) => Math.min(Math.max(first ?? PAGE_OF_FEED, 1), MAX_PAGE_OF_FEED)),
  after: z
    .string()
    .nullish()
    .transform((after) => after ?? null),
});

/** With five videos each, twenty climbers are the 100 videos that `userVideos` gives at most. */
const MOST_RINGS = 20;

export const CrewVideoRingsSchema = z.object({
  first: z
    .number()
    .int()
    .nullish()
    .transform((first) => Math.min(Math.max(first ?? MOST_RINGS, 1), MOST_RINGS)),
});

// Lenient on purpose: a board nobody can read is no board, not a refused video.
const BoardUuid = z.string().max(100).nullish().catch(null);

/**
 * As lenient, except that a uuid nobody has is still a uuid: the log it names decides who
 * may watch, so it is never read as no log at all. Postgres refuses NULs.
 */
const TickUuid = z
  .string()
  .nullish()
  .transform((uuid) => uuid?.replaceAll('\0', '').slice(0, 100) || null);

export const FittingBoardsSchema = ClimbTargetSchema.extend({
  alsoBoardUuids: z
    .array(z.string().max(100))
    .max(5)
    .nullish()
    .transform((uuids) => uuids ?? []),
  tickUuid: TickUuid,
});

const WallSizeId = z
  .number()
  .int()
  .nullish()
  .transform((sizeId) => sizeId ?? null);
/** Saying both is a mistake in the app, and there is no telling which one is meant. */
const saysOnePlace = ({ boardUuid, wallSizeId }: { boardUuid?: string | null; wallSizeId: number | null }) =>
  !boardUuid || wallSizeId === null;
const SAY_ONE_PLACE = 'Give a board or a wall size, not both';

export const ClimbVideoBoardSchema = z
  .object({ id: ClimbVideoIdSchema, boardUuid: BoardUuid, wallSizeId: WallSizeId })
  .refine(saysOnePlace, SAY_ONE_PLACE);

export const ClimbVideoLogSchema = z.object({ id: ClimbVideoIdSchema, tickUuid: TickUuid });

const Milliseconds = z.number().int().nonnegative();

export const PostClimbVideoInputSchema = ClipSchema.extend({
  id: ClimbVideoIdSchema,
  trimStartMs: Milliseconds.nullish().transform((start) => start ?? 0),
  trimEndMs: Milliseconds.nullish().transform((end) => end ?? null),
  muted: z.boolean(),
  coverAtMs: Milliseconds.nullish().transform((cover) => cover ?? null),
  boardUuid: BoardUuid,
  wallSizeId: WallSizeId,
  tickUuid: TickUuid,
})
  .refine(isKnownAngle, 'This board has no such angle')
  .refine(saysOnePlace, SAY_ONE_PLACE)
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

const HowMuch = z
  .number()
  .int()
  .nonnegative()
  .nullish()
  .transform((amount) => amount ?? null);
const DidThat = z
  .boolean()
  .nullish()
  .transform((happened) => happened ?? null);

/** The phone's clock when it sends, to tell when each look happened by ours. */
export const SentAtSchema = z.iso.datetime({ offset: true }).transform((time) => new Date(time));

/** One look at a video. The detail is null when the phone said nothing about how they watched. */
const ClimbVideoWatchSchema = z
  .object({
    id: ClimbVideoIdSchema,
    watchedAt: z.iso.datetime({ offset: true }),
    furthestMs: HowMuch,
    watchedMs: HowMuch,
    replays: HowMuch,
    slowedDown: DidThat,
    openedClimb: DidThat,
    putOnBoard: DidThat,
  })
  .transform(({ id, watchedAt, ...how }) => ({
    videoId: id,
    watchedAt: new Date(watchedAt),
    detail: Object.values(how).every((answer) => answer === null)
      ? null
      : {
          furthestMs: Math.min(how.furthestMs ?? 0, MAX_TRIM_MS),
          watchedMs: Math.min(how.watchedMs ?? 0, MOST_WATCHED_MS),
          replays: Math.min(how.replays ?? 0, MOST_REPLAYS),
          slowedDown: how.slowedDown ?? false,
          openedClimb: how.openedClimb ?? false,
          putOnBoard: how.putOnBoard ?? false,
        },
  }));

/** One that makes no sense is left out, so the rest is still saved. */
export const ClimbVideoWatchesSchema = z
  .array(z.unknown())
  .max(50, 'At most 50 at a time')
  .transform((watches) => watches.flatMap((watch) => ClimbVideoWatchSchema.safeParse(watch).data ?? []));

type PostClimbVideoInput = z.infer<typeof PostClimbVideoInputSchema>;
/** What makes it the same video when the phone asks again. The board, the wall size and the log are none of that. */
export type PostedClip = Omit<PostClimbVideoInput, 'boardUuid' | 'wallSizeId' | 'tickUuid'>;
/** What the climber can change later. */
export type PostedOn = Pick<PostClimbVideoInput, 'boardUuid' | 'wallSizeId' | 'tickUuid'>;
