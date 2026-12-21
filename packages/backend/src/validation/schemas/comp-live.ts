import { z } from 'zod';
import { UUIDSchema } from './primitives';

/**
 * Input rules for running a comp: control moves and score events
 * (docs/product/gym-comps.md, "Running a category"). A malformed batch is
 * refused whole; an event that is well formed but does not fit the fold is
 * refused on its own, with a reason, by the resolver.
 */

/** Most events one recordCompScoreEvents call may carry: a judge's outbox after a short outage. */
export const COMP_MAX_SCORE_EVENTS_PER_BATCH = 50;

export const CompControlInputSchema = z.object({
  categoryUuid: UUIDSchema,
  expectedRevision: z.number().int().min(0),
});

export const COMP_CLIENT_EVENT_KINDS = ['top', 'fall', 'withdraw', 'void'] as const;

const OptionalUuidSchema = UUIDSchema.nullish().transform((value) => value ?? null);

export const CompScoreEventInputSchema = z.object({
  id: UUIDSchema,
  kind: z.enum(COMP_CLIENT_EVENT_KINDS),
  entrantUuid: OptionalUuidSchema,
  rungUuid: OptionalUuidSchema,
  targetEventId: OptionalUuidSchema,
});

export const RecordCompScoreEventsArgsSchema = z.object({
  categoryUuid: UUIDSchema,
  events: z
    .array(CompScoreEventInputSchema)
    .min(1, 'Send at least one event')
    .max(COMP_MAX_SCORE_EVENTS_PER_BATCH, `Send at most ${COMP_MAX_SCORE_EVENTS_PER_BATCH} events at once`),
});

export type CompScoreEventInputParsed = z.infer<typeof CompScoreEventInputSchema>;
