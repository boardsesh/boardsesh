import { z } from 'zod';
import { BoardNameSchema, ExternalUUIDSchema } from './primitives';

/**
 * Older than any climb a climber could have saved. The list reads the logbook
 * from the oldest save on, so a phone with a broken clock must not store 1970.
 */
const EARLIEST_SAVED_AT = Date.parse('2016-01-01T00:00:00.000Z');

/** A phone's or a list's save time. An offset is required, so it names one moment. */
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

export const ClearClimbLaterSavedBeforeSchema = SavedAtSchema;
