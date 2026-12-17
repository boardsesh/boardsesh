import { z } from 'zod';
import {
  BoardNameSchema,
  ClimbUuidSchema,
  ExternalUUIDSchema,
  NumericCsvSchema,
  SessionIdSchema,
} from '../../validation/schemas/primitives';

const settings = {
  style: z.enum(['card', 'minimal', 'visual']),
  branded: z.boolean(),
  gradeFormat: z.enum(['v-grade', 'font', 'both']),
};
const recap = {
  ...settings,
  timeZone: z.string().min(1).max(64),
  boardType: BoardNameSchema.optional(),
};

export const artworkInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...settings,
    kind: z.literal('climb'),
    style: settings.style.or(z.enum(['beta', 'text'])),
    id: ClimbUuidSchema,
    boardType: BoardNameSchema,
    layoutId: z.int32().nonnegative(),
    sizeId: z.int32().nonnegative(),
    setIds: NumericCsvSchema,
    angle: z.int().min(-90).max(90),
    mirrored: z.boolean().default(false),
  }),
  z.strictObject({ ...settings, kind: z.literal('playlist'), id: ExternalUUIDSchema }),
  z.strictObject({ ...settings, kind: z.literal('profile'), id: z.string().min(1).max(128) }),
  z.strictObject({ ...settings, kind: z.literal('session'), id: SessionIdSchema, crew: z.boolean().default(false) }),
  z.strictObject({ ...recap, kind: z.literal('month'), period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
  z.strictObject({ ...recap, kind: z.literal('year'), period: z.string().regex(/^\d{4}$/) }),
]);

export type ArtworkInput = z.infer<typeof artworkInputSchema>;
