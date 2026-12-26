import { z } from 'zod';
import { BoardNameSchema, ExternalUUIDSchema } from './primitives';

/** Older than any climb a climber could have saved. */
const EARLIEST_SAVED_AT = Date.parse('2016-01-01T00:00:00.000Z');

/** A phone's save time, checked as it always was and no longer stored. An offset is required, so it names one moment. */
const SavedAtSchema = z.iso
  .datetime({ offset: true })
  .refine((savedAt) => Date.parse(savedAt) >= EARLIEST_SAVED_AT, 'The save time must be 2016-01-01 or later');

export const AddClimbLaterInputSchema = z.object({
  boardType: BoardNameSchema,
  climbUuid: ExternalUUIDSchema,
  // Aurora supports negative tilt.
  angle: z.number().int().min(-90).max(90).nullish(),
  isMirror: z.boolean().nullish(),
  savedAt: SavedAtSchema.nullish(),
});

export const RemoveClimbLaterInputSchema = z.object({
  boardType: BoardNameSchema,
  climbUuid: ExternalUUIDSchema,
  savedAt: SavedAtSchema.nullish(),
});

/** `savedBefore` is `ClimbLaterClearPreview.savedBefore` as it was sent: UTC, to the microsecond. */
export const ClearClimbLaterListInputSchema = z.object({
  scope: z.enum(['ALL', 'SENT']),
  savedBefore: z.iso.datetime(),
  confirmedCount: z.number().int().min(0).nullish(),
});
