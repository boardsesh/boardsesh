import { z } from 'zod';
import { normalizeLocationAudience } from '@boardsesh/privacy';
import { AURORA_BOARDS } from '@boardsesh/shared-schema';
import {
  UUIDSchema,
  BoardNameSchema,
  LatitudeSchema,
  LongitudeSchema,
  SlugSchema,
  BoardSerialSchema,
  NumericCsvSchema,
  normalizeSerial,
} from './primitives';
import { BOARD_ANGLE_VALIDATION_MESSAGE, isBoardAngleSupported } from './board-angles';

/** MoonBoard link mode (#7220). */
export const MoonboardLinkModeSchema = z.enum(['relay', 'multi']);

const OptionalBoardSerialInputSchema = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}, BoardSerialSchema.optional());

const NullableBoardSerialInputSchema = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}, BoardSerialSchema.optional().nullable());

/** Cap on `CreateBoardInput.acknowledgedWallUuids`; also the most candidates `existingWallCandidates` returns. */
export const MAX_ACKNOWLEDGED_WALL_UUIDS = 40;

const DEFAULT_BOARD_ANGLE_MAX = 70;
const QUANTUM_BOARD_ANGLE_MAX = 90;

export function boardAngleInputSchemaFor(boardType: string) {
  return z
    .number()
    .int()
    .min(-5)
    .max(boardType === 'quantum' ? QUANTUM_BOARD_ANGLE_MAX : DEFAULT_BOARD_ANGLE_MAX)
    .refine((angle) => isBoardAngleSupported(boardType, angle), BOARD_ANGLE_VALIDATION_MESSAGE);
}

/**
 * Create board input validation schema
 */
export const CreateBoardInputSchema = z
  .object({
    audience: z.enum(['public', 'unlisted', 'followers', 'invite_only', 'only_me']).optional(),
    // `followers` is narrowed to `members` on write: see normalizeLocationAudience.
    locationAudience: z
      .enum(['public', 'followers', 'members', 'only_me'])
      .transform(normalizeLocationAudience)
      .optional(),
    boardType: BoardNameSchema,
    layoutId: z.number().int().positive('Layout ID must be positive'),
    sizeId: z.number().int().positive('Size ID must be positive'),
    setIds: NumericCsvSchema,
    name: z.string().min(1, 'Board name cannot be empty').max(100, 'Board name too long'),
    description: z.string().max(500, 'Description too long').optional(),
    locationName: z.string().max(200, 'Location name too long').optional(),
    latitude: LatitudeSchema.optional(),
    longitude: LongitudeSchema.optional(),
    isPublic: z.boolean().optional(),
    isUnlisted: z.boolean().optional(),
    hideLocation: z.boolean().optional(),
    isOwned: z.boolean().optional(),
    gymUuid: UUIDSchema.optional(),
    angle: z.number().int().min(-5).max(QUANTUM_BOARD_ANGLE_MAX).optional(),
    isAngleAdjustable: z.boolean().optional(),
    hasLeds: z.boolean().optional(),
    litByWallDevice: z.boolean().optional(),
    moonboardLinkMode: MoonboardLinkModeSchema.optional().nullable(),
    serialNumber: OptionalBoardSerialInputSchema,
    // Min 1: a paired timer is stored by its advertised BLE name; an empty string
    // is meaningless (the "no timer" sentinel is null/absent, and the mobile
    // builder already coerces blank → omitted).
    timerName: z.string().min(1).max(200, 'Timer name too long').optional(),
    // Set only by a client that has shown the user the duplicate prompt and had
    // them confirm this is a different physical wall. Skips the duplicate-config
    // guard entirely — see board-duplicates.ts.
    allowDuplicateConfig: z.boolean().optional(),
    // Escape hatch for the cross-owner duplicate-serial backstop: when the caller
    // has confirmed this really is a separate physical wall that happens to reuse
    // a serial, they pass true to skip the BOARD_SERIAL_EXISTS guard.
    allowDuplicateSerial: z.boolean().optional(),
    // The existing-wall recheck (#8151). Absent (or null) means no check, so a
    // client that never sends it gets exactly the old behaviour.
    existingWallCheck: z.enum(['REJECT_IF_FOUND', 'CONFIRMED_SEPARATE']).nullish(),
    acknowledgedWallUuids: z
      .array(UUIDSchema)
      .max(MAX_ACKNOWLEDGED_WALL_UUIDS, `At most ${MAX_ACKNOWLEDGED_WALL_UUIDS} acknowledged walls`)
      .nullish(),
  })
  .refine((input) => isBoardAngleSupported(input.boardType, input.angle), {
    message: BOARD_ANGLE_VALIDATION_MESSAGE,
    path: ['angle'],
  })
  .refine(
    (input) => input.angle === undefined || boardAngleInputSchemaFor(input.boardType).safeParse(input.angle).success,
    {
      message: 'Angle is outside the supported range for this board',
      path: ['angle'],
    },
  );

/**
 * existingWallCandidates input. The draft setup is all-or-nothing: without all
 * three of layoutId, sizeId and setIds there is nothing to classify against.
 */
export const ExistingWallCandidatesInputSchema = z
  .object({
    boardType: BoardNameSchema.refine((boardType) => boardType !== 'spray', {
      message: 'Spray walls have their own setup',
    }),
    gymUuid: UUIDSchema,
    layoutId: z.number().int().positive('Layout ID must be positive').nullish(),
    sizeId: z.number().int().positive('Size ID must be positive').nullish(),
    setIds: NumericCsvSchema.nullish(),
    limit: z.number().int().min(1).max(MAX_ACKNOWLEDGED_WALL_UUIDS).nullish(),
  })
  .refine(
    (input) => {
      const draftFields = [input.layoutId, input.sizeId, input.setIds].filter((field) => field != null);
      return draftFields.length === 0 || draftFields.length === 3;
    },
    { message: 'Send layoutId, sizeId and setIds together, or none of them', path: ['layoutId'] },
  );

/**
 * Update board input validation schema
 */
export const UpdateBoardInputSchema = z.object({
  boardUuid: UUIDSchema,
  name: z.string().min(1).max(100).optional(),
  slug: SlugSchema.optional(),
  description: z.string().max(500).optional().nullable(),
  locationName: z.string().max(200).optional().nullable(),
  latitude: LatitudeSchema.optional().nullable(),
  longitude: LongitudeSchema.optional().nullable(),
  isPublic: z.boolean().optional(),
  isUnlisted: z.boolean().optional(),
  hideLocation: z.boolean().optional(),
  isOwned: z.boolean().optional(),
  // The board type comes from the stored board, so the resolver performs the
  // board-aware check after lookup.
  angle: z.number().int().min(-5).max(QUANTUM_BOARD_ANGLE_MAX).optional(),
  isAngleAdjustable: z.boolean().optional(),
  hasLeds: z.boolean().optional(),
  litByWallDevice: z.boolean().optional(),
  moonboardLinkMode: MoonboardLinkModeSchema.optional().nullable(),
  layoutId: z.number().int().positive('Layout ID must be positive').optional(),
  sizeId: z.number().int().positive('Size ID must be positive').optional(),
  setIds: NumericCsvSchema.optional(),
  serialNumber: NullableBoardSerialInputSchema,
  timerName: z.string().min(1).max(200, 'Timer name too long').optional().nullable(),
  // Set only by a client that has shown the user the duplicate prompt and had
  // them confirm the edited board is a different physical wall from the sibling
  // it now matches. Skips the duplicate-config guard entirely — see
  // board-duplicates.ts.
  allowDuplicateConfig: z.boolean().optional(),
});

/**
 * Board leaderboard input validation schema
 */
export const BoardLeaderboardInputSchema = z.object({
  boardUuid: UUIDSchema,
  period: z.enum(['day', 'week', 'month', 'year', 'all']).optional().default('all'),
  limit: z.number().int().min(1).max(100).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

/**
 * My boards input validation schema
 */
export const MyBoardsInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
  includeUnfinishedSprayWalls: z.boolean().nullish(),
});

/**
 * friendsBoards input validation schema
 */
export const FriendsBoardsInputSchema = z.object({
  query: z.string().trim().max(100).nullish(),
  limit: z.number().int().min(1).max(50).nullish(),
  offset: z.number().int().min(0).max(10_000).nullish(),
});

/**
 * Follow board input validation schema
 */
export const FollowBoardInputSchema = z.object({
  boardUuid: UUIDSchema,
});

/**
 * Pin/unpin board input validation schema
 */
export const PinBoardInputSchema = z.object({
  boardUuid: UUIDSchema,
});

/**
 * Record-board-opened input validation schema
 */
export const RecordBoardOpenedInputSchema = z.object({
  boardUuid: UUIDSchema,
});

/**
 * Search boards input validation schema
 */
export const SearchBoardsInputSchema = z.object({
  query: z.string().max(200).optional(),
  boardType: BoardNameSchema.optional(),
  boardTypes: z.array(BoardNameSchema).max(10).optional(),
  layoutIds: z.array(z.number().int().nonnegative()).max(50).optional(),
  sizeIds: z.array(z.number().int().nonnegative()).max(50).optional(),
  angles: z.array(z.number().int().min(-90).max(90)).max(50).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  radiusKm: z.number().min(0.1).max(500).optional().default(50),
  limit: z.number().int().min(1).max(50).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

/** The public directory always searches spray walls; catalogue selectors are ignored. */
export const PublicSprayWallsInputSchema = SearchBoardsInputSchema.omit({
  boardType: true,
  boardTypes: true,
  layoutIds: true,
  sizeIds: true,
});

/**
 * Popular board configs input validation schema
 */
export const PopularBoardConfigsInputSchema = z.object({
  boardType: BoardNameSchema.optional(),
  limit: z.number().int().min(1).max(100).optional().default(12),
  offset: z.number().int().min(0).optional().default(0),
});

export const BoardDiscoveryInputSchema = z.object({
  gymUuid: UUIDSchema.nullish().transform((gymUuid) => gymUuid ?? undefined),
  limit: z
    .number()
    .int()
    .min(1)
    .max(12)
    .nullish()
    .transform((limit) => limit ?? 8),
});

/**
 * Schema for `boardsBySerialNumbers` and `myBoardSerialConfigs` queries.
 * Caps the array length and per-element size so an attacker can't push a
 * massive IN-list into the resolver.
 */
export const SerialNumberLookupSchema = z.object({
  // Normalized so a lookup matches the canonical serials stored by the resolve
  // and record paths (see normalizeSerial).
  serialNumbers: z.array(z.string().trim().min(1).max(64).transform(normalizeSerial)).max(20),
  // The type advertised in the BLE device name. Optional: clients shipped
  // before the serial-per-board-type fix don't send it, and those callers keep
  // the old unfiltered behaviour.
  boardType: BoardNameSchema.optional(),
});

/**
 * Record-board-serial input validation schema. Mirrors the deleted REST route
 * (`packages/web/app/api/internal/board-serials/route.ts`) and adds `apiLevel`,
 * the protocol level parsed from the BLE device name's `@N` suffix. Only Aurora
 * boards advertise a serial in this format, so `boardName` is the Aurora enum.
 */
export const RecordBoardSerialInputSchema = z.object({
  serialNumber: z.string().trim().min(1).max(64).transform(normalizeSerial),
  boardName: z.enum([...AURORA_BOARDS, 'moonboard']),
  layoutId: z.number().int().nonnegative(),
  sizeId: z.number().int().nonnegative(),
  // Comma-separated positive integers only — no whitespace, no empties.
  setIds: z
    .string()
    .max(256)
    .regex(/^\d+(,\d+)*$/, 'setIds must be a comma-separated list of integers'),
  apiLevel: z.number().int().nonnegative().optional(),
  // Saved-board uuids are RFC 4122 UUIDs; validate strictly like every other
  // boardUuid in this file so a malformed value is rejected up front rather than
  // reaching the ownership query as a garbage string that can't match anyway.
  boardUuid: UUIDSchema.optional(),
});
