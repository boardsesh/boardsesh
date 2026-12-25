import { z } from 'zod';
import { BoardNameSchema, ExternalUUIDSchema } from './primitives';

/** A phone's or a list's save time. An offset is required, so it names one moment. */
const SavedAtSchema = z.iso.datetime({ offset: true });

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
